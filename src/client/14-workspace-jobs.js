    /** @file 会话任务的本地存储、依赖判定与调度器。 */

    // ---------- reactive job store + notice store ----------
    function wfNormalizeJob(raw) {
      if (!raw || typeof raw !== 'object' || !raw.id) return null;
      const prompt = typeof raw.prompt === 'string' ? raw.prompt.trim() : '';
      const attachments = (Array.isArray(raw.attachments) ? raw.attachments : [])
        .map(wfNormalizeAttachmentMeta).filter(Boolean);
      if (!prompt && !attachments.length) return null;
      const sessionMode = raw.sessionMode === 'inherit' ? 'inherit' : 'new';
      let relation = raw.relation;
      if (sessionMode === 'inherit') relation = 'inherit';
      else if (relation !== 'afterJob' && relation !== 'afterSession') relation = 'now';
      const status = ['waiting', 'launching', 'launched', 'failed', 'cancelled'].includes(raw.status) ? raw.status : 'failed';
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
        afterSessionId: String(raw.afterSessionId || ''),
        afterSessionTitle: String(raw.afterSessionTitle || ''),
        sessionId: String(raw.sessionId || ''),
        sessionTitle: String(raw.sessionTitle || ''),
        seq: Number(raw.seq) || 0,
        lang: raw.lang === 'en' ? 'en' : 'zh',
        status,
        error: String(raw.error || ''),
        createdAt: Number(raw.createdAt) || 0,
        startedAt: Number(raw.startedAt) || 0,
        launchedAt: Number(raw.launchedAt) || 0,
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

    let wfJobs = wfReadJobs();

    const wfJobSubs = new Set();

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

    function wfPatchJob(id, patch) {
      let changed = false;
      wfJobs = wfJobs.map((j) => {
        if (!j || j.id !== id) return j;
        changed = true;
        return { ...j, ...patch };
      });
      if (changed) wfEmitJobs();
      return wfFindJob(id);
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
        for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
      }
    }

    function wfTrimJobs() {
      const MAX_FINISHED = 80;
      const active = wfJobs.filter((j) => j && (j.status === 'waiting' || j.status === 'launching'));
      const finished = wfJobs.filter((j) => j && j.status !== 'waiting' && j.status !== 'launching');
      if (finished.length <= MAX_FINISHED) return;
      const referenced = new Set();
      for (const j of active) {
        if (j.inheritJobId) referenced.add(j.inheritJobId);
        if (j.afterJobId) referenced.add(j.afterJobId);
      }
      const keep = new Set();
      for (let i = finished.length - 1; i >= 0; i -= 1) {
        const j = finished[i];
        if (keep.size < MAX_FINISHED || referenced.has(j.id)) keep.add(j.id);
      }
      wfJobs = wfJobs.filter((j) => j && (j.status === 'waiting' || j.status === 'launching' || keep.has(j.id)));
    }

    // ---------- scheduler: session jobs, dependencies, cross-tab safety ----------
    let wfRunnerStarted = false;

    let wfTickTimer = null;

    const wfJobAttempting = new Set();

    const wfJobIdleSince = new Map();

    function wfJobRunningState(sessionId) {
      const sessions = wfGetSessionsSvc();
      let snap = null;
      try {
        snap = sessions && sessions.list && typeof sessions.list.getSnapshot === 'function' ? sessions.list.getSnapshot() : null;
      } catch (_e) { snap = null; }
      const row = snap && snap.byId ? snap.byId[sessionId] : null;
      if (!row) return null;
      return Boolean(row.running);
    }

    // Upgrade pre-release afterJob records to afterSession when the source has a session.
    function wfMigrateLegacyAfterJobJobs() {
      let changed = false;
      wfJobs = wfJobs.map((job) => {
        if (!job || job.sessionMode !== 'new' || job.relation !== 'afterJob') return job;
        const src = wfFindJob(job.afterJobId);
        if (!src || !src.sessionId) return job;
        changed = true;
        return {
          ...job,
          relation: 'afterSession',
          afterSessionId: src.sessionId,
          afterSessionTitle: src.sessionTitle || '',
          afterJobId: '',
        };
      });
      if (changed) wfEmitJobs();
      return changed;
    }

    /** Dependency state for a waiting job: ready / idle / waiting / failure. */
    function wfJobDependencyState(job) {
      if (!job) return { waiting: true };
      if (job.sessionMode === 'inherit') {
        if (!job.inheritJobId) {
          if (!job.inheritSessionId) return { failure: '没有选择要排队的会话' };
          return { ready: true };
        }
        const src = wfFindJob(job.inheritJobId);
        if (!src) return { failure: '要接续的任务已不存在' };
        if (src.status === 'failed' || src.status === 'cancelled') return { failure: '前置任务没有启动' };
        if (src.status === 'launched' && src.sessionId) return { ready: true };
        return { waiting: true };
      }
      if (job.relation === 'now') return { ready: true };
      // Legacy pre-release relation; retained so old waiting records can still finish.
      if (job.relation === 'afterJob') {
        const src = wfFindJob(job.afterJobId);
        if (!src) return { failure: '前置任务已不存在' };
        if (src.status === 'failed' || src.status === 'cancelled') return { failure: '前置任务没有启动' };
        if (src.status !== 'launched' || !src.sessionId) return { waiting: true };
        if (src.launchedAt && Date.now() - src.launchedAt < 600) return { waiting: true };
        const running = wfJobRunningState(src.sessionId);
        if (running === null) return { waiting: true };
        if (running) { wfJobIdleSince.delete(job.id); return { waiting: true }; }
        return { idle: true };
      }
      if (job.relation === 'afterSession') {
        const running = wfJobRunningState(job.afterSessionId);
        if (running === null) return { waiting: true };
        if (running) { wfJobIdleSince.delete(job.id); return { waiting: true }; }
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
      wfMigrateLegacyAfterJobJobs();
      if (!wfJobs.some((j) => j && j.status === 'waiting')) return;
      wfScanWaitingJobs();
      if (wfJobs.some((j) => j && j.status === 'waiting')) wfKickScheduler(700);
    }

    function wfKickScheduler(delay) {
      if (!wfRunnerStarted) return;
      if (wfTickTimer) clearTimeout(wfTickTimer);
      wfTickTimer = setTimeout(() => {
        wfTickTimer = null;
        wfSchedulerTick();
      }, typeof delay === 'number' ? delay : 50);
    }

    function wfReadStoredJob(id) {
      try {
        return wfReadJobs().find((j) => j && j.id === id) || null;
      } catch (_e) { return null; }
    }

    async function wfWithJobLock(id, fn) {
      try {
        if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
          return await navigator.locks.request('dsh-wfc-job:' + id, { ifAvailable: true }, async (lock) => {
            if (!lock) return false;
            return await fn();
          });
        }
      } catch (_e) { /* fall through to the in-process guard */ }
      return await fn();
    }

    async function wfExecuteJob(id) {
      if (wfJobAttempting.has(id)) return;
      wfJobAttempting.add(id);
      try {
        await wfWithJobLock(id, async () => {
          const stored = wfReadStoredJob(id);
          if (stored && (stored.status === 'launched' || stored.status === 'failed' || stored.status === 'cancelled')) {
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
            if (!src || !src.sessionId || src.status !== 'launched') throw new Error('要接续的任务还没有可用的会话');
            targetId = src.sessionId;
          }
          if (!targetId) throw new Error('没能创建或找到目标会话');
          const ref = sessions.retain(targetId, { source: 'workflow-canvas', connection: false });
          try {
            const binding = await ref.ready;
            const face = binding && binding.session;
            if (!face || typeof face.prompt !== 'function') throw new Error('目标会话不可用');
            const parts = await wfPromptPartsForJob(job, targetId);
            if (!parts.length) throw new Error('任务内容为空');
            const res = await face.prompt(parts, 'queue');
            if (res && res.ok === false) throw new Error((res.error && res.error.message) || '提示发送失败');
            wfPatchJob(id, { status: 'launched', sessionId: targetId, launchedAt: Date.now(), error: '' });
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
          if (!ev || ev.key !== WF_JOBS_KEY) return;
          wfJobs = wfReadJobs();
          for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
          for (const id of Array.from(wfJobIdleSince.keys())) {
            const j = wfFindJob(id);
            if (!j || j.status !== 'waiting') wfJobIdleSince.delete(id);
          }
          if (wfJobs.some((j) => j && j.status === 'waiting')) wfKickScheduler(50);
        });
      } catch (_e) { /* storage events unavailable */ }
      wfKickScheduler(50);
    }

    async function wfCreateJob(input) {
      const workspaceId = String(input.workspaceId || '');
      const sessionMode = input.sessionMode === 'inherit' ? 'inherit' : 'new';
      let relation = 'now';
      if (sessionMode === 'inherit') relation = 'inherit';
      else if (input.relation === 'afterJob') relation = 'afterJob';
      else if (input.relation === 'afterSession') relation = 'afterSession';
      const draftAttachments = Array.isArray(input.attachments) ? input.attachments : [];
      const attachmentMeta = [];
      const persisted = [];
      try {
        for (const draft of draftAttachments) {
          const file = draft && draft.file;
          if (!file) continue;
          const id = draft.id ? String(draft.id) : wfNewAttachmentId();
          const mediaType = String(draft.mediaType || file.type || '');
          const kind = draft.kind === 'image' && wfIsImageType(mediaType) ? 'image' : 'file';
          const name = String(draft.name || file.name || (kind === 'image' ? 'image.png' : 'file'));
          const size = Number(draft.size != null ? draft.size : file.size) || 0;
          wfAttachmentMemory.set(id, file);
          await wfPutAttachmentBlob({ id, name, mediaType, size, file });
          persisted.push(id);
          attachmentMeta.push({ id, kind, name, mediaType, size });
        }
      } catch (err) {
        await wfDeleteAttachmentBlobs(persisted).catch(() => {});
        throw new Error((input.lang === 'en' ? 'Could not save attachments: ' : '附件保存失败：') + wfErrText(err));
      }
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
        inheritSessionId: sessionMode === 'inherit' ? String(input.inheritSessionId || '') : '',
        inheritJobId: sessionMode === 'inherit' ? String(input.inheritJobId || '') : '',
        afterJobId: sessionMode === 'new' && relation === 'afterJob' ? String(input.afterJobId || '') : '',
        afterSessionId: sessionMode === 'new' && relation === 'afterSession' ? String(input.afterSessionId || '') : '',
        afterSessionTitle: sessionMode === 'new' && relation === 'afterSession' ? String(input.afterSessionTitle || '') : '',
        sourceSessionId: String(input.sourceSessionId || ''),
        lang: input.lang === 'en' ? 'en' : 'zh',
        status: 'waiting',
        createdAt: Date.now(),
      });
      if (!job) {
        await wfDeleteAttachmentBlobs(persisted).catch(() => {});
        throw new Error(input.lang === 'en' ? 'Task needs text or an attachment.' : '任务内容或附件不能为空');
      }
      job.seq = seq;
      wfJobs = [...wfJobs, job];
      wfTrimJobs();
      wfEmitJobs();
      if (!wfRunnerStarted) wfInitJobRunner();
      wfKickScheduler(30);
      return job;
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

    function wfRemoveJob(id) {
      const job = wfFindJob(id);
      if (!job) return;
      if (job.status === 'waiting' || job.status === 'launching') return;
      if (wfJobIsReferenced(id)) {
        wfNotify(job.lang === 'en' ? 'Another active task still depends on this one.' : '还有任务依赖它，不能移除。');
        return;
      }
      wfCleanupJobAttachments(job);
      wfJobs = wfJobs.filter((j) => j && j.id !== id);
      wfEmitJobs();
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
      for (const j of wfJobs) {
        if (j && drop.has(j.id)) wfCleanupJobAttachments(j);
      }
      wfJobs = wfJobs.filter((j) => !drop.has(j.id));
      wfEmitJobs();
      return drop.size;
    }
