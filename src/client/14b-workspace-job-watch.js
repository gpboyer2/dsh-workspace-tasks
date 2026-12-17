    /** @file 会话任务回合结束的监听与状态结算。 */

    const wfJobRunIdleSince = new Map();

    const wfJobWatches = new Map();

    // 已启动任务的两档结算超时。
    const WF_JOB_LAUNCHED_FALLBACK_MS = 20000;
    const WF_JOB_LAUNCHED_OBSERVED_TIMEOUT_MS = 5 * 60 * 1000;

    /** DSH's durable turn/end reason → the task's visible terminal state. */
    function wfJobTurnOutcome(reason, lang) {
      const en = lang === 'en';
      const kind = reason && typeof reason === 'object' ? String(reason.kind || '') : '';
      if (kind === 'completed') return { status: 'done', error: '' };
      if (kind === 'aborted') return { status: 'cancelled', error: '' };
      if (kind === 'error') {
        const failure = reason.error || {};
        const detail = String(failure.message || failure.code || '').trim();
        return { status: 'failed', error: detail || (en ? 'This turn failed in its session.' : '这一轮在会话中执行失败。') };
      }
      if (kind === 'blocked') {
        return { status: 'failed', error: en ? 'This turn was blocked and did not continue.' : '这一轮被阻塞，没有继续执行。' };
      }
      if (kind === 'max-tokens') {
        return { status: 'failed', error: en ? 'Output reached the token limit before this turn finished.' : '输出达到上限，这一轮未完整结束。' };
      }
      if (kind === 'interrupted') {
        return { status: 'failed', error: en ? 'The session was interrupted before this turn finished.' : '会话被中断，这一轮未完整结束。' };
      }
      if (kind === 'forked') {
        return { status: 'failed', error: en ? 'This turn ended early at a fork boundary.' : '这一轮在分叉边界提前结束。' };
      }
      return { status: 'failed', error: en ? 'The session ended this turn for an unknown reason.' : '这一轮结束原因未知。' };
    }

    function wfJobEventWindow(source) {
      const events = [];
      try {
        const snap = source && typeof source.getSnapshot === 'function' ? source.getSnapshot() : null;
        const entries = snap && Array.isArray(snap.entries) ? snap.entries : [];
        for (const entry of entries) {
          if (entry && entry.type === 'event' && entry.event) events.push(entry.event);
        }
      } catch (_e) { /* keep what the window had */ }
      return events;
    }

    /** Locate this task's admitted user message and the turn that claimed it. */
    function wfJobPromptTurn(events, requestId) {
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i];
        const source = ev && ev.type === 'user/message' && ev.data ? ev.data.source : null;
        if (!source || source.kind !== 'user' || source.rpcId !== requestId) continue;
        let turn = 0;
        for (let j = i - 1; j >= 0; j -= 1) {
          if (events[j] && events[j].type === 'turn/start') {
            turn = Number(events[j].data && events[j].data.turn) || 0;
            break;
          }
        }
        return { seq: Number(ev.seq) || 0, turn };
      }
      return null;
    }

    /** Find the turn/end that closes this task's prompt, using persisted seq/turn when present. */
    function wfJobTurnEnd(events, promptSeq, turnNumber) {
      if (!promptSeq) return null;
      return events.find((ev) => ev && ev.type === 'turn/end'
        && Number(ev.seq) > promptSeq
        && (!turnNumber || Number(ev.data && ev.data.turn) === turnNumber)) || null;
    }

    function wfReleaseJobWatch(id) {
      const watch = wfJobWatches.get(id);
      if (!watch) return;
      watch.released = true;
      wfJobWatches.delete(id);
      if (watch.poll) { clearInterval(watch.poll); watch.poll = null; }
      if (typeof watch.off === 'function') { try { watch.off(); } catch (_e) { /* listener */ } }
      const ref = watch.ref;
      watch.ref = null;
      if (ref && typeof ref.release === 'function') { try { ref.release(); } catch (_e) { /* ignore */ } }
    }

    /** 匹配回合结束并通过同一个锁结算任务。 */
    async function wfCheckJobWatch(watch, source) {
      if (!watch || watch.released) return false;
      const events = wfJobEventWindow(source);
      let promptSeq = watch.promptSeq;
      let turnNumber = watch.turnNumber;
      if (!promptSeq) {
        const found = wfJobPromptTurn(events, watch.requestId);
        if (found && found.seq) {
          promptSeq = found.seq;
          turnNumber = found.turn || turnNumber;
          watch.promptSeq = promptSeq;
          watch.turnNumber = turnNumber;
          const current = wfFindJob(watch.jobId);
          if (current && current.status === 'launched' && current.requestId === watch.requestId) {
            // Bookkeeping only; the terminal patch below still goes through the lock.
            wfPatchJob(watch.jobId, { promptSeq, turnNumber });
          }
        }
      }
      const end = wfJobTurnEnd(events, promptSeq, turnNumber);
      if (!end) return false;
      const current = wfFindJob(watch.jobId);
      if (!current || current.status !== 'launched' || current.requestId !== watch.requestId) {
        wfReleaseJobWatch(watch.jobId);
        return false;
      }
      const outcome = wfJobTurnOutcome(end.data && end.data.reason, current.lang);
      const ok = await wfSettleJob(watch.jobId, watch.requestId, {
        status: outcome.status, error: outcome.error, endedAt: Date.now(), promptSeq, turnNumber,
      });
      if (ok) wfReleaseJobWatch(watch.jobId);
      return ok;
    }

    /** Keep one event-window watcher per launched task that has a request id. */
    function wfStartJobWatch(job) {
      if (!job || job.status !== 'launched' || !job.sessionId || !job.requestId) return false;
      const existing = wfJobWatches.get(job.id);
      if (existing && existing.sessionId === job.sessionId && existing.requestId === job.requestId) return true;
      wfReleaseJobWatch(job.id);
      const sessions = wfGetSessionsSvc();
      if (!sessions || typeof sessions.retain !== 'function') return false;
      let ref;
      try {
        ref = sessions.retain(job.sessionId, { source: 'workflow-canvas', connection: true });
      } catch (_e) { return false; }
      if (!ref) return false;
      const watch = {
        jobId: job.id, sessionId: job.sessionId, requestId: job.requestId,
        // 复用持久化序号匹配已滚出窗口的提示。
        promptSeq: Number(job.promptSeq) || 0, turnNumber: Number(job.turnNumber) || 0,
        released: false, ref, off: null, poll: null,
      };
      wfJobWatches.set(job.id, watch);
      Promise.resolve(ref.ready).then((binding) => {
        if (watch.released) return;
        const source = binding && binding.eventSource;
        if (!source || typeof source.getSnapshot !== 'function' || typeof source.subscribe !== 'function') {
          wfReleaseJobWatch(job.id);
          wfKickScheduler(2000, true);
          return;
        }
        watch.off = source.subscribe(() => { void wfCheckJobWatch(watch, source); });
        void wfCheckJobWatch(watch, source);
        // 定时复查事件窗口。
        watch.poll = setInterval(() => {
          if (watch.released) { clearInterval(watch.poll); return; }
          void wfCheckJobWatch(watch, source);
        }, 1500);
      }).catch(() => {
        wfReleaseJobWatch(job.id);
        wfKickScheduler(2000, true);
      });
      return true;
    }

    /** Release watchers of settled tasks and attach new ones. */
    function wfSyncJobWatches() {
      for (const [id, watch] of Array.from(wfJobWatches.entries())) {
        const job = wfFindJob(id);
        if (!job || job.status !== 'launched' || job.sessionId !== watch.sessionId || job.requestId !== watch.requestId) {
          wfReleaseJobWatch(id);
        }
      }
      for (const job of wfJobs.slice()) {
        if (job && job.status === 'launched' && job.requestId && job.sessionId && !wfJobWatches.has(job.id)) {
          wfStartJobWatch(job);
        }
      }
      return wfJobWatches.size > 0;
    }

    /** Settle through the lock only if the job is still in this exact launched attempt. */
    function wfSettleLaunchedFallback(job, patch) {
      void wfSettleJob(job.id, job.requestId, patch);
    }

    /** 扫描已启动任务，在会话空闲或消失时兜底结算。 */
    function wfScanLaunchedJobs() {
      let pending = false;
      for (const job of wfJobs.slice()) {
        if (!job || job.status !== 'launched' || !job.sessionId) continue;
        if (job.requestId && !wfJobWatches.has(job.id)) {
          if (!wfStartJobWatch(job)) {
            // No watch available: keep probing so the fallback can still settle it.
            wfKickScheduler(2000, true);
          }
        }
        const state = wfSessionCatalogState(job.sessionId);
        const elapsed = job.launchedAt ? Date.now() - job.launchedAt : 0;
        const watch = wfJobWatches.get(job.id);
        const observed = Boolean(watch && watch.promptSeq);
        const timeout = observed ? WF_JOB_LAUNCHED_OBSERVED_TIMEOUT_MS : WF_JOB_LAUNCHED_FALLBACK_MS;
        if (!state.known) {
          if (!state.ready) { pending = true; continue; }
          if (elapsed < timeout) {
            wfKickScheduler(Math.max(500, timeout - elapsed), true);
            pending = true;
            continue;
          }
          wfJobRunIdleSince.delete(job.id);
          wfSettleLaunchedFallback(job, {
            status: 'failed',
            error: job.lang === 'en' ? 'The target session no longer exists.' : '目标会话不存在或已删除。',
            endedAt: Date.now(),
          });
          continue;
        }
        if (state.running) { wfJobRunIdleSince.delete(job.id); continue; }
        // 会话空闲达到稳定窗口后再结算。
        const since = wfJobRunIdleSince.get(job.id) || 0;
        if (!since) {
          wfJobRunIdleSince.set(job.id, Date.now());
          pending = true;
          continue;
        }
        if (Date.now() - since < WF_JOB_IDLE_SETTLE_MS) { pending = true; continue; }
        if (elapsed < timeout) {
          wfKickScheduler(Math.max(1000, timeout - elapsed), true);
          pending = true;
          continue;
        }
        wfJobRunIdleSince.delete(job.id);
        wfSettleLaunchedFallback(job, { status: 'done', error: '', endedAt: Date.now() });
      }
      return pending;
    }
