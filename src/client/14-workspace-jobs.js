    /** @file 会话任务的本地存储、依赖判定与调度器。 */

    // ---------- reactive job store + notice store ----------
    function wfNormalizeJob(raw, options) {
      if (!raw || typeof raw !== 'object' || !raw.id) return null;
      const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
      const attachments = (Array.isArray(raw.attachments) ? raw.attachments : [])
        .map(wfNormalizeAttachmentMeta).filter(Boolean);
      if (!prompt && !attachments.length && !(options && options.allowEmpty)) return null;
      const sessionMode = raw.sessionMode === 'inherit' ? 'inherit' : 'new';
      const relation = wfJobRelationValue(raw.relation, { legacyAfterJob: true });
      const status = ['waiting', 'launching', 'launched', 'done', 'failed', 'cancelled'].includes(raw.status) ? raw.status : 'failed';
      return {
        ...raw,
        id: String(raw.id),
        workspaceId: String(raw.workspaceId || ''),
        workspaceTitle: String(raw.workspaceTitle || ''),
        prompt,
        attachments,
        sessionMode,
        relation,
        inheritSessionId: String(raw.inheritSessionId || ''),
        inheritJobId: String(raw.inheritJobId || ''),
        afterJobId: String(raw.afterJobId || ''),
        afterTaskId: String(raw.afterTaskId || ''),
        afterSessionId: String(raw.afterSessionId || ''),
        afterSessionTitle: String(raw.afterSessionTitle || ''),
        sessionId: String(raw.sessionId || ''),
        sessionTitle: String(raw.sessionTitle || ''),
        seq: Number(raw.seq) || 0,
        lang: raw.lang === 'en' ? 'en' : 'zh',
        model: wfNormalizeModelSelection(raw.model),
        status,
        error: String(raw.error || ''),
        createdAt: Number(raw.createdAt) || 0,
        startedAt: Number(raw.startedAt) || 0,
        launchedAt: Number(raw.launchedAt) || 0,
        endedAt: Number(raw.endedAt) || 0,
        requestId: String(raw.requestId || ''),
        promptSeq: Number(raw.promptSeq) || 0,
        turnNumber: Number(raw.turnNumber) || 0,
      };
    }

    function wfReadJobs() {
      try {
        const raw = window.localStorage.getItem(WF_JOBS_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return [];
        return arr.map(wfNormalizeJob).filter(Boolean);
      } catch (_e) { return []; }
    }

    /** Removed-task tombstones: kept only while their chain still has an active task. */
    function wfReadJobTombstones() {
      try {
        const raw = window.localStorage.getItem(WF_JOB_TOMBSTONES_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return [];
        return arr.map((item) => {
          const job = wfNormalizeJob(item, { allowEmpty: true });
          const deletedAt = Number(item && item.deletedAt) || 0;
          return job && deletedAt ? { ...job, deletedAt } : null;
        }).filter(Boolean);
      } catch (_e) { return []; }
    }

    let wfJobs = wfReadJobs();

    let wfJobTombstones = wfReadJobTombstones();

    const wfJobSubs = new Set();

    const wfJobTombstoneSubs = new Set();

    const wfNoticeSubs = new Set();

    let wfNotice = null;

    let wfNoticeTimer = null;

    function wfPersistJobs() {
      try { window.localStorage.setItem(WF_JOBS_KEY, JSON.stringify(wfJobs)); } catch (_e) { /* storage unavailable */ }
    }

    function wfEmitJobs() {
      wfPersistJobs();
      for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
    }

    function wfPersistJobTombstones() {
      try { window.localStorage.setItem(WF_JOB_TOMBSTONES_KEY, JSON.stringify(wfJobTombstones)); } catch (_e) { /* storage unavailable */ }
    }

    function wfEmitJobTombstones() {
      wfPersistJobTombstones();
      for (const fn of Array.from(wfJobTombstoneSubs)) { try { fn(); } catch (_e) { /* listener */ } }
    }

    /** Drop tombstones whose whole chain no longer contains a live task. */
    function wfPruneJobTombstones() {
      if (!wfJobTombstones.length) return 0;
      const flow = wfQueueFlowGraph(wfJobs, { byId: {} }, { items: [], archivedSessionIds: [] }, wfJobTombstones);
      const keep = new Set(flow.nodes.filter((n) => n.deleted).map((n) => n.id));
      const next = wfJobTombstones.filter((t) => keep.has(t.id));
      const dropped = wfJobTombstones.length - next.length;
      if (!dropped) return 0;
      wfJobTombstones = next;
      wfPersistJobTombstones();
      return dropped;
    }

    function wfNotify(text) {
      wfNotice = { id: Date.now() + Math.random(), text: String(text || '') };
      if (wfNoticeTimer) clearTimeout(wfNoticeTimer);
      wfNoticeTimer = setTimeout(() => {
        wfNotice = null;
        wfNoticeTimer = null;
        for (const fn of Array.from(wfNoticeSubs)) { try { fn(); } catch (_e) { /* listener */ } }
      }, 3500);
      for (const fn of Array.from(wfNoticeSubs)) { try { fn(); } catch (_e) { /* listener */ } }
    }

    function wfFindJob(id, list) {
      const arr = Array.isArray(list) ? list : wfJobs;
      return arr.find((j) => j && j.id === id) || null;
    }

    /** True when `jobId` transitively waits for `targetId` (used to block dependency loops). */
    function wfJobDependsOn(jobId, targetId, list) {
      const seen = new Set();
      const stack = [String(jobId || '')];
      while (stack.length) {
        const id = stack.pop();
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (id === targetId) return true;
        const job = wfFindJob(id, list);
        if (!job) continue;
        if (job.inheritJobId) stack.push(job.inheritJobId);
        if (job.afterTaskId) stack.push(job.afterTaskId);
        if (job.afterJobId) stack.push(job.afterJobId);
      }
      return false;
    }

    /** 合并单个任务的补丁到最新存储。 */
    function wfPatchJob(id, patch) {
      const stored = wfReadJobs();
      let changed = false;
      let patched = null;
      const next = stored.map((j) => {
        if (!j || j.id !== id) return j;
        changed = true;
        patched = wfNormalizeJob({ ...j, ...patch });
        return patched;
      });
      if (!changed) return null;
      wfJobs = next;
      if (patched && patched.status !== 'launched') {
        wfReleaseJobWatch(id);
        wfJobRunIdleSince.delete(id);
      }
      wfEmitJobs();
      return patched;
    }

    function wfReplaceLocalJob(stored) {
      if (!stored) return;
      let changed = false;
      wfJobs = wfJobs.map((j) => {
        if (!j || j.id !== stored.id) return j;
        changed = true;
        return stored;
      });
      if (changed) {
        const next = wfFindJob(stored.id);
        if (!next || next.status !== 'launched') wfReleaseJobWatch(stored.id);
        for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
      }
    }

    function wfTrimJobs() {
      const MAX_FINISHED = 80;
      // `launched` means admitted but still running; trimming it would drop the record a
      // live watch needs in order to settle, leaving the task stuck and its chain starved.
      const isActive = (j) => j && (j.status === 'waiting' || j.status === 'launching' || j.status === 'launched');
      const active = wfJobs.filter(isActive);
      const finished = wfJobs.filter((j) => j && !isActive(j));
      if (finished.length <= MAX_FINISHED) return;
      const referenced = new Set();
      for (const j of active) {
        if (j.inheritJobId) referenced.add(j.inheritJobId);
        if (j.afterJobId) referenced.add(j.afterJobId);
        if (j.afterTaskId) referenced.add(j.afterTaskId);
      }
      const keep = new Set();
      for (let i = finished.length - 1; i >= 0; i -= 1) {
        const j = finished[i];
        if (keep.size < MAX_FINISHED || referenced.has(j.id)) keep.add(j.id);
      }
      wfJobs = wfJobs.filter((j) => isActive(j) || keep.has(j.id));
      if (wfPruneJobTombstones()) wfEmitJobTombstones();
    }

    // ---------- scheduler: session jobs, dependencies, cross-tab safety ----------
    let wfRunnerStarted = false;

    let wfTickTimer = null;

    const wfJobAttempting = new Set();

    const wfJobIdleSince = new Map();

    /** Wait state for one session; a ready catalog without that row ends the wait. */
    function wfJobSessionWaitState(sessionId, readSessionState) {
      const state = (readSessionState || wfSessionCatalogState)(sessionId);
      if (!state || !state.ready) return { waiting: true };
      if (!state.known) return { idle: true, gone: true };
      if (state.running) return { waiting: true };
      return { idle: true };
    }

    /** A source task whose session can take a queued successor. */
    function wfJobSessionUsableForInherit(src) {
      if (!src || !src.sessionId) return false;
      // 只接受已启动且未失败的任务会话。
      return src.status === 'launched' || src.status === 'done';
    }

    /** Reject a task link that points to itself, a cycle, or an unavailable source. */
    function wfJobLinkError(kind, targetId, selfId, workspaceId, lang) {
      const en = lang === 'en';
      const id = String(targetId || '');
      if (!id) return '';
      if (selfId && id === selfId) {
        if (kind === 'inherit') return en ? 'A task cannot wait for or continue itself.' : '任务不能等待或接续自己。';
        return en ? 'A task cannot wait for itself.' : '任务不能等待自己。';
      }
      if (selfId && wfJobDependsOn(id, selfId)) return en ? 'This would create a circular wait.' : '不能形成循环等待。';
      const src = wfFindJob(id);
      if (!src || src.workspaceId !== workspaceId || src.status === 'failed' || src.status === 'cancelled') {
        if (kind === 'inherit') return en ? 'That task is no longer available.' : '要接续的任务已不可用。';
        return en ? 'That task is no longer available.' : '要等待的任务已不可用。';
      }
      return '';
    }

    /** 把旧 afterJob 记录升级为 afterTask。 */
    function wfMigrateLegacyAfterJobJobs() {
      let changed = false;
      for (const job of wfJobs.slice()) {
        if (!job || job.sessionMode !== 'new' || job.relation !== 'afterJob') continue;
        const src = wfFindJob(job.afterJobId);
        if (!src || !src.sessionId) continue;
        changed = true;
        wfPatchJob(job.id, {
          relation: 'afterTask',
          afterTaskId: job.afterJobId,
          afterJobId: '',
        });
      }
      return changed;
    }

    /** Wait for a source task's session to settle; shared by afterTask and legacy afterJob. */
    function wfJobWaitForSourceSession(job, sourceId, readSessionState) {
      const src = wfFindJob(sourceId);
      if (!src) return { failure: '前置任务已不存在' };
      if (!src.sessionId) {
        if (src.status === 'failed' || src.status === 'cancelled') return { failure: '前置任务没有启动' };
        if (src.status === 'waiting' || src.status === 'launching') return { waiting: true };
        return { failure: '前置任务没有可用的会话' };
      }
      if (src.status === 'waiting' || src.status === 'launching' || src.status === 'launched') return { waiting: true };
      if ((src.status === 'failed' || src.status === 'cancelled') && !src.promptSeq) return { failure: '前置任务没有启动' };
      if (src.launchedAt && Date.now() - src.launchedAt < 600) return { waiting: true };
      const wait = wfJobSessionWaitState(src.sessionId, readSessionState);
      if (wait.waiting) { wfJobIdleSince.delete(job.id); return { waiting: true }; }
      return { idle: true };
    }

    /** Dependency state for a waiting job: ready / idle / waiting / failure. */
    function wfJobDependencyState(job, readSessionState) {
      if (!job) return { waiting: true };
      if (job.sessionMode === 'inherit') {
        // A serial queue-in task has two independent links: a wait target and a destination session.
        let waitState = { ready: true };
        if (job.relation === 'afterTask' || job.relation === 'afterJob') {
          waitState = wfJobWaitForSourceSession(job, job.relation === 'afterTask' ? job.afterTaskId : job.afterJobId, readSessionState);
        } else if (job.relation === 'afterSession') {
          if (!job.afterSessionId) return { failure: '没有选择要等待的会话' };
          waitState = wfJobSessionWaitState(job.afterSessionId, readSessionState);
          if (waitState.waiting) wfJobIdleSince.delete(job.id);
        }
        if (waitState.failure) return waitState;
        // The destination only has to exist: a running session is fine, the prompt queues there.
        if (job.inheritJobId) {
          const src = wfFindJob(job.inheritJobId);
          if (!src) return { failure: '要接续的任务已不存在' };
          if (!wfJobSessionUsableForInherit(src)) {
            if (src.status === 'failed' || src.status === 'cancelled') return { failure: '要接续的任务没有启动' };
            return { waiting: true };
          }
        } else if (!job.inheritSessionId) {
          return { failure: '没有选择要排队的会话' };
        }
        if (waitState.waiting) return { waiting: true };
        return waitState.idle ? { idle: true } : { ready: true };
      }
      if (job.relation === 'now') return { ready: true };
      // Legacy pre-release relation; retained so old waiting records can still finish.
      if (job.relation === 'afterJob') {
        return wfJobWaitForSourceSession(job, job.afterJobId, readSessionState);
      }
      if (job.relation === 'afterTask') {
        return wfJobWaitForSourceSession(job, job.afterTaskId, readSessionState);
      }
      if (job.relation === 'afterSession') {
        if (!job.afterSessionId) return { failure: '没有选择要等待的会话' };
        const wait = wfJobSessionWaitState(job.afterSessionId, readSessionState);
        if (wait.waiting) { wfJobIdleSince.delete(job.id); return { waiting: true }; }
        return { idle: true };
      }
      return { waiting: true };
    }

    function wfFailJob(id, reason) {
      const job = wfFindJob(id);
      if (!job || job.status !== 'waiting') return;
      wfJobIdleSince.delete(id);
      wfPatchJob(id, { status: 'failed', error: String(reason || '') });
      wfCleanupJobAttachments(job);
      wfNotify((job.lang === 'en' ? 'Task ' : '任务 ') + wfJobSeq(job) + (job.lang === 'en' ? ' failed: ' : ' 没有执行：') + String(reason || ''));
      wfKickScheduler(20);
    }

    function wfScanWaitingJobs() {
      for (const job of wfJobs.slice()) {
        if (!job || job.status !== 'waiting') continue;
        if (wfJobAttempting.has(job.id)) continue;
        const state = wfJobDependencyState(job);
        if (state.failure) { wfFailJob(job.id, state.failure); continue; }
        if (state.ready) { wfExecuteJob(job.id); continue; }
        if (state.idle) {
          const now = Date.now();
          const since = wfJobIdleSince.get(job.id);
          if (!since) { wfJobIdleSince.set(job.id, now); continue; }
          if (now - since < WF_JOB_IDLE_SETTLE_MS) continue;
          wfJobIdleSince.delete(job.id);
          wfExecuteJob(job.id);
        }
      }
    }

    function wfSchedulerTick() {
      if (!wfRunnerStarted) return;
      wfTickDueAt = 0;
      wfMigrateLegacyAfterJobJobs();
      wfSyncJobWatches();
      let pending = false;
      if (wfJobs.some((j) => j && j.status === 'waiting')) {
        wfScanWaitingJobs();
        if (wfJobs.some((j) => j && j.status === 'waiting')) pending = true;
      }
      if (wfScanLaunchedJobs()) pending = true;
      if (pending) wfKickScheduler(700);
    }

    let wfTickDueAt = 0;
    let wfTickHoldUntil = 0;

    /** 安排调度器在 delay 毫秒内运行，backoff 设置最早间隔。 */
    function wfKickScheduler(delay, backoff) {
      if (!wfRunnerStarted) return;
      const d = typeof delay === 'number' && delay >= 0 ? delay : 50;
      const now = Date.now();
      const urgent = d <= 100;
      if (backoff) {
        wfTickHoldUntil = Math.max(wfTickHoldUntil, now + d);
      }
      const hold = wfTickHoldUntil > now ? wfTickHoldUntil : 0;
      const effective = urgent ? now + d : Math.max(now + d, hold);
      if (!backoff && wfTickTimer && wfTickDueAt && wfTickDueAt <= effective) return;
      if (wfTickTimer) clearTimeout(wfTickTimer);
      wfTickDueAt = effective;
      wfTickTimer = setTimeout(() => {
        wfTickTimer = null;
        wfTickDueAt = 0;
        wfSchedulerTick();
      }, Math.max(0, effective - now));
    }

    function wfReadStoredJob(id) {
      try {
        return wfReadJobs().find((j) => j && j.id === id) || null;
      } catch (_e) { return null; }
    }

    const wfJobChains = new Map();

    async function wfWithWebLock(id, fn) {
      try {
        if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
          // 使用可等待的 Web Lock 串行执行。
          return await navigator.locks.request('dsh-wfc-job:' + id, async () => await fn());
        }
      } catch (_e) { /* fall through to the in-process-only guard */ }
      return await fn();
    }

    /** Serialize every critical section for a job, in this tab first, then across tabs. */
    async function wfWithJobLock(id, fn) {
      const prev = wfJobChains.get(id) || Promise.resolve();
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      wfJobChains.set(id, gate);
      await prev;
      try {
        return await wfWithWebLock(id, fn);
      } finally {
        release();
        if (wfJobChains.get(id) === gate) wfJobChains.delete(id);
      }
    }

    /** Settle a launched job only while storage still shows that exact launched attempt. */
    async function wfSettleJob(id, requestId, patch) {
      return wfWithJobLock(id, async () => {
        const stored = wfReadStoredJob(id);
        if (!stored || stored.status !== 'launched') return false;
        if (requestId && String(stored.requestId || '') !== String(requestId || '')) return false;
        const next = wfPatchJob(id, patch);
        // 结算后唤醒调度器推进依赖。
        if (next && next.status !== 'launched') wfKickScheduler(20);
        return true;
      });
    }

    async function wfExecuteJob(id) {
      if (wfJobAttempting.has(id)) return;
      wfJobAttempting.add(id);
      try {
        await wfWithJobLock(id, async () => {
          const stored = wfReadStoredJob(id);
          if (stored && ['launched', 'done', 'failed', 'cancelled'].includes(stored.status)) {
            wfReplaceLocalJob(stored);
            return;
          }
          let job = wfFindJob(id);
          if (!job || job.status !== 'waiting') return;
          const state = wfJobDependencyState(job);
          if (state.failure) { wfFailJob(id, state.failure); return; }
          if (!state.ready && !state.idle) return;
          wfPatchJob(id, { status: 'launching', startedAt: Date.now(), error: '' });
          job = wfFindJob(id);
          const sessions = wfGetSessionsSvc();
          if (!sessions || typeof sessions.create !== 'function' || typeof sessions.retain !== 'function') {
            throw new Error('会话服务不可用');
          }
          let targetId = '';
          if (job.sessionMode === 'new') {
            targetId = await sessions.create({ workspaceId: job.workspaceId });
          } else if (job.inheritSessionId) {
            targetId = job.inheritSessionId;
          } else {
            const src = wfFindJob(job.inheritJobId);
            if (!wfJobSessionUsableForInherit(src)) {
              throw new Error('要接续的任务还没有可用的会话');
            }
            targetId = src.sessionId;
          }
          if (!targetId) throw new Error('没能创建或找到目标会话');
          const requestId = wfNewRequestId();
          // Record the session as soon as it exists so a launching card can already open it.
          wfPatchJob(id, { sessionId: targetId, requestId });
          if (job.sessionMode === 'new') {
            void wfRefreshWorkspaceView(job.workspaceId)
              .then(() => wfRevealTaskSession(targetId))
              .catch(() => { /* best effort: the session is already openable from the task card */ });
          }
          const ref = sessions.retain(targetId, { source: 'workflow-canvas', connection: false });
          try {
            const binding = await ref.ready;
            const face = binding && binding.session;
            if (!face || typeof face.prompt !== 'function') throw new Error('目标会话不可用');
            if (job.model) await wfApplyTaskModel(job.model, targetId);
            const parts = await wfPromptPartsForJob(job, targetId);
            if (!parts.length) throw new Error('任务内容为空');
            const res = await face.prompt(parts, 'queue', undefined, requestId);
            if (res && res.ok === false) throw new Error((res.error && res.error.message) || '提示发送失败');
            wfPatchJob(id, { status: 'launched', sessionId: targetId, requestId, launchedAt: Date.now(), error: '' });
            const launchedJob = wfFindJob(id);
            if (launchedJob) wfStartJobWatch(launchedJob);
            wfCleanupJobAttachments(job);
            wfNotify((job.lang === 'en' ? 'Task ' : '任务 ') + wfJobSeq(job) + (job.lang === 'en'
              ? (job.sessionMode === 'inherit' ? ' queued in its session.' : ' started in a new session.')
              : (job.sessionMode === 'inherit' ? ' 已排入目标会话。' : ' 已在新会话启动。')));
            wfKickScheduler(20);
          } finally {
            try { ref.release(); } catch (_e) { /* ignore */ }
          }
        });
      } catch (err) {
        const job = wfFindJob(id);
        if (job && (job.status === 'launching' || job.status === 'waiting')) {
          wfPatchJob(id, { status: 'failed', error: wfErrText(err) });
          wfCleanupJobAttachments(job);
          wfNotify((job.lang === 'en' ? 'Task ' : '任务 ') + wfJobSeq(job) + (job.lang === 'en' ? ' failed: ' : ' 失败：') + wfErrText(err));
        }
      } finally {
        wfJobAttempting.delete(id);
      }
    }

    function wfInitJobRunner() {
      if (wfRunnerStarted) return;
      wfRunnerStarted = true;
      wfMigrateLegacyAfterJobJobs();
      let changed = false;
      wfJobs = wfJobs.map((j) => {
        if (j && j.status === 'launching' && (!j.startedAt || Date.now() - j.startedAt > 60000)) {
          changed = true;
          return { ...j, status: 'failed', error: '启动中断，请重新提交该任务' };
        }
        return j;
      });
      if (changed) wfEmitJobs();
      for (const job of wfJobs) {
        if (job && job.status !== 'waiting' && job.status !== 'launching') wfCleanupJobAttachments(job);
      }
      try {
        window.addEventListener('storage', (ev) => {
          if (!ev) return;
          if (ev.key === WF_JOB_TOMBSTONES_KEY) {
            wfJobTombstones = wfReadJobTombstones();
            for (const fn of Array.from(wfJobTombstoneSubs)) { try { fn(); } catch (_e) { /* listener */ } }
            return;
          }
          if (ev.key !== WF_JOBS_KEY) return;
          wfJobs = wfReadJobs();
          for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
          try { wfSyncJobWatches(); } catch (_e) { /* optional */ }
          for (const id of Array.from(wfJobIdleSince.keys())) {
            const j = wfFindJob(id);
            if (!j || j.status !== 'waiting') wfJobIdleSince.delete(id);
          }
          if (wfJobs.some((j) => j && (j.status === 'waiting' || j.status === 'launched'))) wfKickScheduler(50);
        });
      } catch (_e) { /* storage events unavailable */ }
      wfKickScheduler(50);
    }

    async function wfCreateJob(input) {
      const workspaceId = String(input.workspaceId || '');
      const link = wfJobRelationInput(input, { legacyAfterJob: true });
      const sessionMode = link.sessionMode;
      const relation = link.relation;
      const draftAttachments = Array.isArray(input.attachments) ? input.attachments : [];
      let persisted;
      try {
        persisted = await wfPersistAttachmentDrafts(draftAttachments, { skipMissing: true });
      } catch (err) {
        throw new Error((input.lang === 'en' ? 'Could not save attachments: ' : '附件保存失败：') + wfErrText(err));
      }
      const attachmentMeta = persisted.meta;
      const persistedIds = persisted.addedIds;
      const seq = wfJobs
        .filter((j) => j && j.workspaceId === workspaceId)
        .reduce((max, j) => Math.max(max, Number(j.seq) || 0), 0) + 1;
      const job = wfNormalizeJob({
        id: 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        workspaceId,
        workspaceTitle: String(input.workspaceTitle || ''),
        prompt: String(input.prompt || '').trim(),
        attachments: attachmentMeta,
        sessionMode,
        relation,
        inheritSessionId: link.inheritSessionId,
        inheritJobId: link.inheritJobId,
        afterJobId: link.afterJobId,
        afterTaskId: link.afterTaskId,
        afterSessionId: link.afterSessionId,
        afterSessionTitle: link.afterSessionTitle,
        sourceSessionId: String(input.sourceSessionId || ''),
        model: wfNormalizeModelSelection(input.model),
        lang: input.lang === 'en' ? 'en' : 'zh',
        status: 'waiting',
        createdAt: Date.now(),
      });
      if (!job) {
        await wfDeleteAttachmentBlobs(persistedIds).catch(() => {});
        throw new Error(input.lang === 'en' ? 'Task needs text or an attachment.' : '任务内容或附件不能为空');
      }
      if (relation === 'afterTask') {
        const invalid = !job.afterTaskId
          || wfJobLinkError('afterTask', job.afterTaskId, '', workspaceId, input.lang);
        if (invalid) {
          await wfDeleteAttachmentBlobs(persistedIds).catch(() => {});
          throw new Error(input.lang === 'en' ? 'Pick an available task to wait for.' : '请选择仍然可等待的任务。');
        }
      }
      if (relation === 'afterSession' && !job.afterSessionId) {
        await wfDeleteAttachmentBlobs(persistedIds).catch(() => {});
        throw new Error(input.lang === 'en' ? 'Pick a session to wait for.' : '请选择要等待的会话。');
      }
      if (sessionMode === 'inherit') {
        if (!job.inheritSessionId && !job.inheritJobId) {
          await wfDeleteAttachmentBlobs(persistedIds).catch(() => {});
          throw new Error(input.lang === 'en' ? 'Pick the session to queue in.' : '请选择要在哪个会话中排队。');
        }
        if (job.inheritJobId && wfJobLinkError('inherit', job.inheritJobId, '', workspaceId, input.lang)) {
          await wfDeleteAttachmentBlobs(persistedIds).catch(() => {});
          throw new Error(input.lang === 'en' ? 'Pick an available session to queue in.' : '请选择仍然可排队的会话或任务。');
        }
      }
      job.seq = seq;
      wfJobs = [...wfJobs, job];
      wfTrimJobs();
      wfEmitJobs();
      if (!wfRunnerStarted) wfInitJobRunner();
      wfKickScheduler(30);
      return job;
    }

    /** Edit a waiting job in place, keeping its sequence and attachment bytes. */
    async function wfUpdateWaitingJob(id, input) {
      const data = input && typeof input === 'object' ? input : {};
      const result = await wfWithJobLock(id, async () => {
        const current = wfReadStoredJob(id) || wfFindJob(id);
        const lang = data.lang === 'en' || (current && current.lang === 'en') ? 'en' : 'zh';
        const say = (zh, enText) => (lang === 'en' ? enText : zh);
        if (!current) throw new Error(say('任务已不存在。', 'This task no longer exists.'));
        if (current.status !== 'waiting') throw new Error(say('这个任务已经不在等待中，不能编辑。', 'This task is no longer waiting and cannot be edited.'));
        const link = wfJobRelationInput(data);
        const sessionMode = link.sessionMode;
        const relation = link.relation;
        const inheritSessionId = link.inheritSessionId;
        const inheritJobId = link.inheritJobId;
        const afterTaskId = link.afterTaskId;
        const afterSessionId = link.afterSessionId;
        if (relation === 'afterSession' && !afterSessionId) throw new Error(say('请选择要等待的会话。', 'Pick the session to wait for.'));
        if (relation === 'afterTask' && !afterTaskId) throw new Error(say('请选择要等待的任务。', 'Pick the task to wait for.'));
        if (sessionMode === 'inherit' && !inheritSessionId && !inheritJobId) throw new Error(say('请选择要在哪个会话中排队。', 'Pick the session to queue in.'));
        const inheritError = wfJobLinkError('inherit', inheritJobId, id, current.workspaceId, lang);
        if (inheritError) throw new Error(inheritError);
        const afterTaskError = wfJobLinkError('afterTask', afterTaskId, id, current.workspaceId, lang);
        if (afterTaskError) throw new Error(afterTaskError);
        const prompt = String(data.prompt || '').trim();
        const drafts = (Array.isArray(data.attachments) ? data.attachments : []).filter(Boolean);
        if (!prompt && !drafts.length) throw new Error(say('任务内容或附件不能为空。', 'Task needs text or an attachment.'));
        const oldMeta = Array.isArray(current.attachments) ? current.attachments : [];
        const oldIds = new Set(oldMeta.map((a) => a && a.id).filter(Boolean));
        let persisted;
        try {
          persisted = await wfPersistAttachmentDrafts(drafts, {
            existingIds: Array.from(oldIds),
            missingMessage: (name) => say('附件已丢失：' + name, 'Attachment data is missing: ' + name),
          });
        } catch (err) {
          throw new Error(say('附件保存失败：', 'Could not save attachments: ') + wfErrText(err));
        }
        const nextMeta = persisted.meta;
        const keepIds = new Set(nextMeta.map((a) => a.id));
        const removedIds = oldMeta.map((a) => a && a.id).filter((attId) => attId && !keepIds.has(attId));
        const patch = {
          prompt,
          attachments: nextMeta,
          sessionMode,
          relation,
          inheritSessionId,
          inheritJobId,
          afterJobId: link.afterJobId,
          afterTaskId,
          afterSessionId,
          afterSessionTitle: link.afterSessionTitle,
          model: sessionMode === 'new' ? wfNormalizeModelSelection(data.model) : null,
          error: '',
        };
        if (removedIds.length) await wfDeleteAttachmentBlobs(removedIds).catch(() => {});
        wfJobIdleSince.delete(id);
        wfPatchJob(id, patch);
        wfKickScheduler(20);
        return true;
      });
      if (result === false) {
        throw new Error(data.lang === 'en' ? 'This task is starting and cannot be edited right now.' : '这个任务正在启动，暂时不能编辑。');
      }
      return wfFindJob(id);
    }

    function wfCancelJob(id) {
      const job = wfFindJob(id);
      if (!job || job.status !== 'waiting') return;
      wfJobIdleSince.delete(id);
      wfPatchJob(id, { status: 'cancelled', error: '' });
      wfCleanupJobAttachments(job);
      wfNotify((job.lang === 'en' ? 'Task ' : '任务 ') + wfJobSeq(job) + (job.lang === 'en' ? ' cancelled.' : ' 已取消。'));
      wfKickScheduler(20);
    }

    /** Drop the wait target and start a waiting task on its next scheduler pass. */
    async function wfStartWaitingJobNow(id) {
      return wfWithJobLock(id, async () => {
        const job = wfReadStoredJob(id) || wfFindJob(id);
        if (!job || job.status !== 'waiting') return false;
        const en = job.lang === 'en';
        if (job.sessionMode === 'inherit') {
          if (job.inheritJobId) {
            const dest = wfFindJob(job.inheritJobId);
            if (!dest || !wfJobSessionUsableForInherit(dest) || !dest.sessionId) {
              wfNotify(en ? 'The destination session is not ready yet.' : '要排入的会话还没准备好。');
              return false;
            }
          } else if (!job.inheritSessionId) {
            wfNotify(en ? 'Pick a session to queue in first.' : '请先选择要排入的会话。');
            return false;
          }
        }
        wfPatchJob(id, {
          relation: 'now', afterTaskId: '', afterJobId: '',
          afterSessionId: '', afterSessionTitle: '', error: '',
        });
        wfJobIdleSince.delete(id);
        wfKickScheduler(20);
        wfNotify(en ? 'Task ' + wfJobSeq(job) + ' will start now.' : '任务 ' + wfJobSeq(job) + ' 将立即开始。');
        return true;
      });
    }

    /** Release removed tasks' resources and remember them as tombstones until their chain is gone. */
    function wfRetireJobs(removed) {
      if (!removed.length) return;
      const ids = new Set(removed.map((job) => job.id));
      for (const job of removed) {
        wfCleanupJobAttachments(job);
        wfReleaseJobWatch(job.id);
        wfJobRunIdleSince.delete(job.id);
      }
      const deletedAt = Date.now();
      wfJobTombstones = [
        ...wfJobTombstones.filter((t) => t && !ids.has(t.id)),
        ...removed.map((job) => wfJobTombstoneOf(job, deletedAt)),
      ];
    }

    function wfRemoveJob(id) {
      const job = wfFindJob(id);
      if (!job) return;
      if (job.status === 'waiting' || job.status === 'launching') return;
      if (wfJobIsReferenced(id)) {
        wfNotify(job.lang === 'en' ? 'Another active task still depends on this one.' : '还有任务依赖它，不能移除。');
        return;
      }
      wfRetireJobs([job]);
      wfJobs = wfJobs.filter((j) => j && j.id !== id);
      wfPruneJobTombstones();
      wfEmitJobs();
      wfEmitJobTombstones();
    }

    function wfClearFinishedJobs(workspaceId) {
      const drop = new Set();
      for (const j of wfJobs) {
        if (!j || j.workspaceId !== workspaceId) continue;
        if (j.status === 'waiting' || j.status === 'launching') continue;
        if (wfJobIsReferenced(j.id)) continue;
        drop.add(j.id);
      }
      if (!drop.size) return 0;
      wfRetireJobs(wfJobs.filter((j) => j && drop.has(j.id)));
      wfJobs = wfJobs.filter((j) => !drop.has(j.id));
      wfPruneJobTombstones();
      wfEmitJobTombstones();
      wfEmitJobs();
      return drop.size;
    }
