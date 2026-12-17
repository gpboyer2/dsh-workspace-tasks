    /** @file 工作区会话任务的公共工具函数。 */

    const WF_PANEL_INTENT_KEY = STORAGE_PREFIX + 'panel-intent-v2';

    const WF_JOBS_KEY = STORAGE_PREFIX + 'session-jobs';

    const WF_JOB_IDLE_SETTLE_MS = 650;

    let wfPanelIntent = null;

    function wfErrText(err) {
      return String((err && err.message) || err || 'unknown error');
    }

    /** 判断 keydown 是否处于输入法组合状态。 */
    function wfIsComposingEvent(ev) {
      if (!ev) return false;
      const native = ev.nativeEvent || ev;
      return Boolean((native && native.isComposing) || ev.isComposing
        || ev.keyCode === 229 || (native && native.keyCode === 229));
    }

    function wfGetService(name) {
      try {
        if (hostCtx && typeof hostCtx.get === 'function') {
          const svc = hostCtx.get(name);
          if (svc) return svc;
        }
      } catch (_e) { /* optional service */ }
      return null;
    }

    function wfGetSessionsSvc() {
      try {
        if (hostCtx && hostCtx.sessions) return hostCtx.sessions;
      } catch (_e) { /* ignore */ }
      return wfGetService('sessions');
    }

    function wfGetUiWorkspace() {
      return wfGetService('uiWorkspace');
    }

    function wfGetWorkspacesSvc() {
      return wfGetService('workspaces');
    }

    /** Live snapshot of an optional list service, or null when it is unavailable. */
    function wfListSnapshot(service) {
      try {
        return service && service.list && typeof service.list.getSnapshot === 'function'
          ? service.list.getSnapshot() || null
          : null;
      } catch (_e) { return null; }
    }

    function wfSessionsSnapshot() {
      return wfListSnapshot(wfGetSessionsSvc());
    }

    function wfWorkspacesSnapshot() {
      return wfListSnapshot(wfGetWorkspacesSvc());
    }

    /** Catalog facts for one session: service readiness, presence, and running flag. */
    function wfSessionCatalogState(sessionId) {
      const snap = wfSessionsSnapshot();
      const row = snap && snap.byId ? snap.byId[sessionId] : null;
      return { ready: Boolean(snap && snap.phase === 'ready'), known: Boolean(row), running: Boolean(row && row.running) };
    }

    function wfNewRequestId() {
      try {
        if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
      } catch (_e) { /* fall through */ }
      return 'wfc-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
    }

    /** Merge the current Host workspace view into the Client snapshot. */
    async function wfRefreshWorkspaceView(workspaceId, service) {
      if (!workspaceId) return;
      const svc = service || wfGetWorkspacesSvc();
      if (!svc || typeof svc.create !== 'function') return;
      let path = '';
      try {
        const snap = wfListSnapshot(svc);
        const ws = snap && Array.isArray(snap.items) ? snap.items.find((w) => w && w.workspaceId === workspaceId) : null;
        path = ws && ws.path ? String(ws.path) : '';
      } catch (_e) { path = ''; }
      if (!path) return;
      try { await svc.create({ path }); } catch (_e) { /* best effort */ }
    }

    const wfPendingUnpins = new Map();

    /**
     * A failed unpin leaves the Host pin set, which shows up as a stale pinned session.
     * Keep retrying in the background so a transient failure never becomes permanent.
     */
    function wfBackgroundUnpin(sessionId, ui) {
      if (!sessionId || !ui || typeof ui.unpinSession !== 'function') return;
      if (typeof setTimeout !== 'function') return;
      if (wfPendingUnpins.has(sessionId)) return;
      const state = { attempts: 0 };
      wfPendingUnpins.set(sessionId, state);
      const step = async () => {
        if (!wfPendingUnpins.has(sessionId)) return;
        state.attempts += 1;
        try {
          await ui.unpinSession(sessionId);
          wfPendingUnpins.delete(sessionId);
        } catch (_e) {
          if (state.attempts >= 10) { wfPendingUnpins.delete(sessionId); return; }
          setTimeout(step, Math.min(4000, 400 * state.attempts));
        }
      };
      setTimeout(step, 500);
    }

    /** Move a task-created session to the front of the sidebar's saved manual order. */
    async function wfRevealTaskSession(sessionId, service) {
      if (!sessionId) return false;
      const ui = service || wfGetUiWorkspace();
      if (!ui || typeof ui.pinSession !== 'function' || typeof ui.unpinSession !== 'function') return false;
      try {
        await ui.pinSession(sessionId);
      } catch (_e) { return false; }
      try {
        await ui.unpinSession(sessionId);
        return true;
      } catch (_e) {
        try {
          await ui.unpinSession(sessionId);
          return true;
        } catch (_e2) {
          // 后台重试取消固定。
          wfBackgroundUnpin(sessionId, ui);
          return true;
        }
      }
    }

    function wfGetFileUploadSvc() {
      const svc = wfGetService('fileUpload');
      return svc && typeof svc.upload === 'function' ? svc : null;
    }

    function wfIsImageType(type) {
      return WF_IMAGE_TYPES.indexOf(String(type || '').toLowerCase()) >= 0;
    }

    function wfAttachmentKind(file) {
      return wfIsImageType(file && file.type) ? 'image' : 'file';
    }

    function wfFormatBytes(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + ' KB';
      return (n / 1024 / 1024).toFixed(1) + ' MB';
    }

    // ---------- workspace/session data helpers ----------
    function wfIsUserFacingSession(summary) {
      if (!summary) return false;
      if (summary.origin === 'subagent' || summary.origin === 'side') return false;
      if (summary.blank === true) return false;
      return true;
    }

    /** Sessions of one workspace in the requested archive range, newest first. */
    function wfWorkspaceSessions(workspace, sessionsSnap, filter, archivedIds) {
      const archivedSet = new Set(Array.isArray(archivedIds) ? archivedIds : []);
      const byId = (sessionsSnap && sessionsSnap.byId) || {};
      const ids = (workspace && Array.isArray(workspace.sessionIds)) ? workspace.sessionIds : [];
      const out = [];
      for (const id of ids) {
        const summary = byId[id];
        if (!wfIsUserFacingSession(summary)) continue;
        const isArchived = archivedSet.has(id);
        if (filter === 'active' && isArchived) continue;
        if (filter === 'archived' && !isArchived) continue;
        out.push({ ...summary, id: summary.id || id, archived: isArchived });
      }
      out.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
      return out;
    }

    function wfFindWorkspaceForSession(workspacesSnap, sessionId, sessionSummary) {
      const items = (workspacesSnap && Array.isArray(workspacesSnap.items)) ? workspacesSnap.items : [];
      let found = items.find((w) => w && Array.isArray(w.sessionIds) && w.sessionIds.includes(sessionId));
      if (!found && sessionSummary && sessionSummary.cwd) {
        found = items.find((w) => w && String(w.path || '') === String(sessionSummary.cwd || ''));
      }
      return found || null;
    }

    function wfWorkspaceIdForSession(sessionId) {
      if (!sessionId) return '';
      const sessionsSnap = wfSessionsSnapshot();
      const summary = sessionsSnap && sessionsSnap.byId ? sessionsSnap.byId[sessionId] : null;
      const ws = wfFindWorkspaceForSession(wfWorkspacesSnapshot(), sessionId, summary);
      return ws && ws.workspaceId ? String(ws.workspaceId) : '';
    }

    function wfBaseName(path) {
      const bits = String(path || '').replace(/[\\/]+$/, '').split(/[\\/]/);
      return bits[bits.length - 1] || '';
    }

    function wfWorkspaceLabel(ws) {
      if (!ws) return '';
      return String(ws.title || wfBaseName(ws.path) || ws.workspaceId || '');
    }

    function wfSessionLabel(summary) {
      if (!summary) return '';
      return String(summary.displayTitle || summary.title || summary.cwd || summary.id || '');
    }

    function wfSessionTitleOf(sessionsSnap, id, fallback) {
      const s = sessionsSnap && sessionsSnap.byId ? sessionsSnap.byId[id] : null;
      return wfSessionLabel(s) || fallback || (id ? String(id).slice(-10) : '');
    }

    function wfFormatWhen(ms) {
      const n = Number(ms);
      if (!Number.isFinite(n) || n <= 0) return '';
      try {
        const d = new Date(n);
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        return `${mm}/${dd} ${hh}:${mi}`;
      } catch (_e) { return ''; }
    }

    function wfJobIsReferenced(id, list) {
      const arr = Array.isArray(list) ? list : wfJobs;
      return arr.some((j) => j && j.id !== id
        && (j.inheritJobId === id || j.afterJobId === id || j.afterTaskId === id)
        && (j.status === 'waiting' || j.status === 'launching'));
    }

    function wfJobSeq(job) {
      return job && job.seq ? ('#' + job.seq) : '#?';
    }

    /** Stable ascending task order by sequence. */
    function wfSortJobsBySeq(list) {
      return (Array.isArray(list) ? list : []).slice()
        .sort((a, b) => (Number(a && a.seq) || 0) - (Number(b && b.seq) || 0));
    }

    /** Task-list order: newest sequence first. */
    function wfSortJobsNewestFirst(list) {
      return (Array.isArray(list) ? list : []).slice()
        .sort((a, b) => (Number(b && b.seq) || 0) - (Number(a && a.seq) || 0));
    }

    /** Tasks waiting to start or starting right now, newest sequence first. */
    function wfQueuedJobs(jobs) {
      const list = Array.isArray(jobs) ? jobs : [];
      return wfSortJobsNewestFirst(list.filter((j) => j && (j.status === 'waiting' || j.status === 'launching')));
    }

    /** Compact badge text for a small count. */
    function wfCountBadgeText(count) {
      return count > 99 ? '99+' : String(count);
    }

    function wfJobPromptShort(text, max) {
      const s = String(text || '').replace(/\s+/g, ' ').trim();
      const n = Number(max) || 28;
      return s.length > n ? s.slice(0, n) + '…' : s;
    }

    /** Task prompt preview, falling back to an attachment-only label. */
    function wfJobPromptText(job, en) {
      const prompt = job && job.prompt ? String(job.prompt) : '';
      if (prompt) return prompt;
      const attachments = job && Array.isArray(job.attachments) ? job.attachments : [];
      return attachments.length ? (en ? 'Attachments only' : '仅附件') : '';
    }

    function wfFilterChoices(options, query) {
      const list = Array.isArray(options) ? options : [];
      const needle = String(query || '').trim().toLowerCase();
      if (!needle) return list;
      return list.filter((opt) => {
        if (!opt) return false;
        const haystack = [opt.label, opt.id, opt.search].filter(Boolean).join(' ').toLowerCase();
        return haystack.indexOf(needle) >= 0;
      });
    }

    function wfJobComposerDefaults(anchorSessionId) {
      return {
        sessionMode: 'new',
        inheritTarget: anchorSessionId ? 'session:' + anchorSessionId : '',
        relation: anchorSessionId ? 'afterSession' : 'now',
        afterSessionId: anchorSessionId || '',
        afterTaskId: '',
      };
    }

    /** Initial composer fields for editing a waiting task or applying a chain seed. */
    function wfJobComposerInitialState(editJob, seed, anchorSessionId) {
      const defaults = wfJobComposerDefaults(anchorSessionId);
      if (editJob && editJob.id) {
        const mode = editJob.sessionMode === 'inherit' ? 'inherit' : 'new';
        let relation = mode === 'inherit' ? 'now' : editJob.relation;
        let afterTaskId = editJob.afterTaskId || '';
        if (relation === 'afterJob') {
          relation = 'afterTask';
          afterTaskId = editJob.afterJobId || '';
        } else if (relation !== 'afterSession' && relation !== 'afterTask') {
          relation = 'now';
        }
        return {
          sessionMode: mode,
          inheritTarget: mode === 'inherit'
            ? (editJob.inheritSessionId ? 'session:' + editJob.inheritSessionId : (editJob.inheritJobId ? 'job:' + editJob.inheritJobId : ''))
            : defaults.inheritTarget,
          relation,
          afterSessionId: editJob.afterSessionId || '',
          afterTaskId,
        };
      }
      if (seed) {
        return {
          sessionMode: seed.sessionMode === 'inherit' ? 'inherit' : 'new',
          inheritTarget: seed.inheritTarget || defaults.inheritTarget,
          relation: seed.relation === 'afterTask' || seed.relation === 'afterSession' ? seed.relation : 'now',
          afterSessionId: seed.afterSessionId || '',
          afterTaskId: seed.afterTaskId || '',
        };
      }
      return defaults;
    }

    /** Normalize composer session-mode and serial-link fields for a stored task. */
    function wfJobRelationInput(input, options) {
      const data = input && typeof input === 'object' ? input : {};
      const opts = options || {};
      const sessionMode = data.sessionMode === 'inherit' ? 'inherit' : 'new';
      let relation = 'now';
      if (sessionMode === 'inherit') relation = 'inherit';
      else if (opts.legacyAfterJob && data.relation === 'afterJob') relation = 'afterJob';
      else if (data.relation === 'afterTask') relation = 'afterTask';
      else if (data.relation === 'afterSession') relation = 'afterSession';
      const isNew = sessionMode === 'new';
      return {
        sessionMode,
        relation,
        inheritSessionId: sessionMode === 'inherit' ? String(data.inheritSessionId || '') : '',
        inheritJobId: sessionMode === 'inherit' ? String(data.inheritJobId || '') : '',
        afterJobId: isNew && relation === 'afterJob' ? String(data.afterJobId || '') : '',
        afterTaskId: isNew && relation === 'afterTask' ? String(data.afterTaskId || '') : '',
        afterSessionId: isNew && relation === 'afterSession' ? String(data.afterSessionId || '') : '',
        afterSessionTitle: isNew && relation === 'afterSession' ? String(data.afterSessionTitle || '') : '',
      };
    }

    /** Prefill a new-task draft that continues after, or queues into, the named task. */
    function wfJobChainSeed(job, kind, workspaceId, nonce) {
      if (!job || !job.id) return null;
      const wid = workspaceId || job.workspaceId || '';
      if (kind === 'inherit') {
        return {
          workspaceId: wid,
          nonce: nonce || Date.now(),
          sessionMode: 'inherit',
          inheritTarget: 'job:' + job.id,
          relation: 'now',
          afterSessionId: '',
          afterTaskId: '',
        };
      }
      return {
        workspaceId: wid,
        nonce: nonce || Date.now(),
        sessionMode: 'new',
        inheritTarget: '',
        relation: 'afterTask',
        afterSessionId: '',
        afterTaskId: job.id,
      };
    }

    function wfJobSessionLabel(job, jobs, sessionsSnap, en) {
      if (!job) return '';
      if (job.sessionMode === 'inherit') {
        if (job.inheritJobId) {
          const src = wfFindJob(job.inheritJobId, jobs);
          return (en ? 'Queue in task ' : '原会话（任务 ') + (src ? wfJobSeq(src) : '#?') + (en ? "'s session" : ' 的会话）');
        }
        return (en ? 'Queue in session “' : '原会话「') + wfSessionTitleOf(sessionsSnap, job.inheritSessionId, '') + (en ? '”' : '」');
      }
      return en ? 'New session' : '新会话';
    }

    function wfJobRelationLabel(job, jobs, sessionsSnap, en) {
      if (!job) return '';
      if (job.sessionMode === 'inherit') {
        if (job.inheritJobId) {
          const src = wfFindJob(job.inheritJobId, jobs);
          return (en ? 'Serial · after task ' : '串行 · 接在任务 ') + (src ? wfJobSeq(src) : '#?') + (en ? '' : ' 后');
        }
        return en ? 'Serial · queued in that session' : '串行 · 在该会话中排队';
      }
      // Legacy pre-release relation; retained so old records still render and run.
      if (job.relation === 'afterJob') {
        const src = wfFindJob(job.afterJobId, jobs);
        return (en ? 'Serial · wait for task ' : '串行 · 等任务 ') + (src ? wfJobSeq(src) : '#?') + (en ? ' to finish' : ' 结束');
      }
      if (job.relation === 'afterTask') {
        const src = wfFindJob(job.afterTaskId, jobs);
        return (en ? 'Serial · wait for task ' : '串行 · 等任务 ') + (src ? wfJobSeq(src) : '#?') + (en ? ' to finish' : ' 结束后');
      }
      if (job.relation === 'afterSession') {
        return (en ? 'Serial · wait for session “' : '串行 · 等会话「') + wfSessionTitleOf(sessionsSnap, job.afterSessionId, job.afterSessionTitle) + (en ? '”' : '」') + (en ? ' to finish' : '结束');
      }
      return en ? 'Parallel · start now' : '并行 · 立即开始';
    }
