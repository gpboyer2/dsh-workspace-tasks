    /** @file 工作区会话任务的公共工具函数。 */

    const WF_PANEL_INTENT_KEY = STORAGE_PREFIX + 'panel-intent-v2';

    const WF_JOBS_KEY = STORAGE_PREFIX + 'session-jobs';

    const WF_JOB_TOMBSTONES_KEY = STORAGE_PREFIX + 'session-job-tombstones';

    const WF_JOB_IDLE_SETTLE_MS = 650;

    let wfPanelIntent = null;

    let wfRadioInstanceSeq = 0;

    /** Unique radio-group name prefix per mounted composer instance. */
    function wfRadioGroupPrefix() {
      wfRadioInstanceSeq += 1;
      return 'wf-radio-' + wfRadioInstanceSeq + '-' + Date.now().toString(36);
    }

    function wfErrText(err) {
      return String((err && err.message) || err || 'unknown error');
    }

    /** Picker value shared by the wait-target and queue-target selectors. */
    function wfLinkTargetValue(kind, id) {
      if (!id) return '';
      if (kind === 'job') return 'job:' + String(id);
      if (kind === 'session') return 'session:' + String(id);
      return '';
    }

    /** Split a picker value into its kind and id; unknown values yield empty fields. */
    function wfParseLinkTarget(value) {
      const text = String(value || '');
      const cut = text.indexOf(':');
      if (cut <= 0) return { kind: '', id: '' };
      const kind = text.slice(0, cut);
      if (kind !== 'session' && kind !== 'job') return { kind: '', id: '' };
      return { kind, id: text.slice(cut + 1) };
    }

    /** Normalize a wait relation; afterJob only survives when the caller keeps legacy records. */
    function wfJobRelationValue(relation, options) {
      if (options && options.legacyAfterJob && relation === 'afterJob') return 'afterJob';
      return relation === 'afterTask' || relation === 'afterSession' ? relation : 'now';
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

    /** Resolve an optional Remote namespace with the hostCtx.remote fallback. */
    function wfGetRemoteNamespace(name) {
      const svc = wfGetService('remote.' + name);
      if (svc) return svc;
      try {
        return (hostCtx && hostCtx.remote && hostCtx.remote[name]) || null;
      } catch (_e) { return null; }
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

    /** Whether an item with the given archive state belongs to the requested range. */
    function wfArchiveFilterMatches(filter, archived) {
      if (filter === 'active') return !archived;
      if (filter === 'archived') return Boolean(archived);
      return true;
    }

    /** Counts for the shared active / all / archived tabs. */
    function wfArchiveCounts(items, isArchived) {
      const list = Array.isArray(items) ? items : [];
      let archived = 0;
      for (const item of list) if (isArchived(item)) archived += 1;
      return { active: list.length - archived, all: list.length, archived };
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
        if (!wfArchiveFilterMatches(filter, isArchived)) continue;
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

    function wfFindWorkspaceById(workspacesSnap, workspaceId) {
      const items = (workspacesSnap && Array.isArray(workspacesSnap.items)) ? workspacesSnap.items : [];
      return items.find((w) => w && w.workspaceId === workspaceId) || null;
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

    /** Title for a task board's anchor session, with the id tail as the last fallback. */
    function wfAnchorSessionTitle(sessionsSnap, sessionId, fallbackTitle) {
      if (!sessionId) return '';
      const summary = sessionsSnap && sessionsSnap.byId ? sessionsSnap.byId[sessionId] : null;
      return wfSessionLabel(summary) || String(fallbackTitle || '') || String(sessionId).slice(-8);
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

    /** A task's archive state follows the session it runs in, or will queue in. */
    function wfJobIsArchived(job, archivedIds) {
      if (!job) return false;
      const ids = archivedIds instanceof Set
        ? archivedIds
        : new Set(Array.isArray(archivedIds) ? archivedIds : []);
      const sessionId = String(job.sessionId || job.inheritSessionId || '');
      return Boolean(sessionId && ids.has(sessionId));
    }

    /** Tombstone snapshot: keep the task as it was so a deleted card can still be recalled. */
    function wfJobTombstoneOf(job, deletedAt) {
      if (!job) return null;
      return { ...job, deletedAt: Number(deletedAt) || 0 };
    }

    /** Find one task by id in an explicit list, or in the live task store by default. */
    function wfFindJob(id, list) {
      const arr = Array.isArray(list) ? list : wfJobs;
      return arr.find((j) => j && j.id === id) || null;
    }

    /** Live tasks plus tombstones for shared lookup: labels and flow links see the same owners. */
    function wfJobsWithTombstones(jobs, tombstones) {
      const byId = new Map();
      for (const job of Array.isArray(tombstones) ? tombstones : []) {
        if (job && job.id) byId.set(String(job.id), job);
      }
      for (const job of Array.isArray(jobs) ? jobs : []) {
        if (job && job.id) byId.set(String(job.id), job);
      }
      return Array.from(byId.values());
    }

    function wfJobSeq(job) {
      return job && job.seq ? ('#' + job.seq) : '#?';
    }

    /** Numeric task sequence without a label; the one place task order is read from. */
    function wfJobSeqNumber(job) {
      return Number(job && job.seq) || 0;
    }

    /** Stable ascending task order by sequence. */
    function wfSortJobsBySeq(list) {
      return (Array.isArray(list) ? list : []).slice()
        .sort((a, b) => wfJobSeqNumber(a) - wfJobSeqNumber(b));
    }

    /** Task-list order: newest sequence first. */
    function wfSortJobsNewestFirst(list) {
      return (Array.isArray(list) ? list : []).slice()
        .sort((a, b) => wfJobSeqNumber(b) - wfJobSeqNumber(a));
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

    /** Uppercase status label shared by task cards and the queued-tasks panel. */
    function wfJobStatusLabel(status, en) {
      const labels = {
        waiting: en ? 'WAITING' : '等待中',
        launching: en ? 'STARTING' : '启动中',
        launched: en ? 'STARTED' : '已启动',
        done: en ? 'DONE' : '已完成',
        failed: en ? 'FAILED' : '失败',
        cancelled: en ? 'CANCELLED' : '已取消',
      };
      return labels[status] || String(status || '');
    }

    /** Class for the quiet green breathing treatment on "started" status labels. */
    function wfJobStatusClassName(status) {
      return status === 'launched' ? 'dsh-wc-status-started' : undefined;
    }

    /** Color for one task status, shared by task cards and flow nodes. */
    function wfJobStatusColor(status) {
      const colors = {
        waiting: C.accent,
        launching: C.accent,
        launched: '#3fb950',
        done: '#2da44e',
        failed: '#e5534b',
        cancelled: C.dim,
      };
      return colors[status] || C.dim;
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
        inheritTarget: wfLinkTargetValue('session', anchorSessionId),
        relation: anchorSessionId ? 'afterSession' : 'now',
        afterSessionId: anchorSessionId || '',
        afterTaskId: '',
        runMode: anchorSessionId ? 'serial' : 'parallel',
      };
    }

    /** Initial composer fields for editing a waiting task or applying a chain seed. */
    function wfJobComposerInitialState(editJob, seed, anchorSessionId) {
      const defaults = wfJobComposerDefaults(anchorSessionId);
      if (editJob && editJob.id) {
        const mode = editJob.sessionMode === 'inherit' ? 'inherit' : 'new';
        let relation = editJob.relation;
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
            ? (editJob.inheritSessionId
              ? wfLinkTargetValue('session', editJob.inheritSessionId)
              : wfLinkTargetValue('job', editJob.inheritJobId))
            : defaults.inheritTarget,
          relation,
          afterSessionId: editJob.afterSessionId || '',
          afterTaskId,
          runMode: mode === 'inherit' || relation !== 'now' ? 'serial' : 'parallel',
        };
      }
      if (seed) {
        const mode = seed.sessionMode === 'inherit' ? 'inherit' : 'new';
        const relation = wfJobRelationValue(seed.relation);
        return {
          sessionMode: mode,
          inheritTarget: seed.inheritTarget || defaults.inheritTarget,
          relation,
          afterSessionId: seed.afterSessionId || '',
          afterTaskId: seed.afterTaskId || '',
          runMode: mode === 'inherit' || relation !== 'now' ? 'serial' : 'parallel',
        };
      }
      return defaults;
    }

    /** Normalize composer session-mode and serial-link fields for a stored task. */
    function wfJobRelationInput(input, options) {
      const data = input && typeof input === 'object' ? input : {};
      const opts = options || {};
      const sessionMode = data.sessionMode === 'inherit' ? 'inherit' : 'new';
      const relation = wfJobRelationValue(data.relation, opts);
      return {
        sessionMode,
        relation,
        inheritSessionId: sessionMode === 'inherit' ? String(data.inheritSessionId || '') : '',
        inheritJobId: sessionMode === 'inherit' ? String(data.inheritJobId || '') : '',
        afterJobId: relation === 'afterJob' ? String(data.afterJobId || '') : '',
        afterTaskId: relation === 'afterTask' ? String(data.afterTaskId || '') : '',
        afterSessionId: relation === 'afterSession' ? String(data.afterSessionId || '') : '',
        afterSessionTitle: relation === 'afterSession' ? String(data.afterSessionTitle || '') : '',
      };
    }

    /**
     * Build the task input from composer fields. Parallel always starts in a new session;
     * serial waits for the chosen target, then either starts fresh or queues in its destination.
     */
    function wfJobComposerInput(fields) {
      const f = fields && typeof fields === 'object' ? fields : {};
      const sessionMode = f.runMode !== 'parallel' && f.sessionMode === 'inherit' ? 'inherit' : 'new';
      const relation = f.runMode === 'parallel' ? 'now' : wfJobRelationValue(f.relation);
      const target = sessionMode === 'inherit' ? wfParseLinkTarget(f.inheritTarget) : { kind: '', id: '' };
      const link = wfJobRelationInput({
        sessionMode,
        relation,
        inheritSessionId: target.kind === 'session' ? target.id : '',
        inheritJobId: target.kind === 'job' ? target.id : '',
        afterTaskId: relation === 'afterTask' ? f.afterTaskId : '',
        afterSessionId: relation === 'afterSession' ? f.afterSessionId : '',
        afterSessionTitle: relation === 'afterSession' ? f.afterSessionTitle : '',
      });
      return {
        workspaceId: f.workspaceId,
        workspaceTitle: String(f.workspaceTitle || ''),
        prompt: f.prompt,
        attachments: Array.isArray(f.attachments) ? f.attachments : [],
        ...link,
        model: sessionMode === 'new' ? wfNormalizeModelSelection(f.model) : null,
        lang: f.lang === 'en' ? 'en' : 'zh',
        sourceSessionId: String(f.sourceSessionId || ''),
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
          inheritTarget: wfLinkTargetValue('job', job.id),
          relation: 'afterTask',
          afterSessionId: '',
          afterTaskId: job.id,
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
        const owner = wfJobSessionOwner(job.inheritSessionId, jobs, job.id);
        if (owner) {
          return (en ? 'Queue in task ' : '原会话（任务 ') + wfJobSeq(owner) + (en ? "'s session" : ' 的会话）');
        }
        return (en ? 'Queue in session “' : '原会话「') + wfSessionTitleOf(sessionsSnap, job.inheritSessionId, '') + (en ? '”' : '」');
      }
      return en ? 'New session' : '新会话';
    }

    /** Earliest task that created or ran in a session, ignoring the asking task itself. */
    function wfJobSessionOwner(sessionId, jobs, excludeId) {
      const sid = String(sessionId || '');
      if (!sid) return null;
      let owner = null;
      for (const job of Array.isArray(jobs) ? jobs : []) {
        if (!job || String(job.sessionId || '') !== sid) continue;
        if (excludeId && job.id === excludeId) continue;
        if (!owner || wfJobSeqNumber(job) < wfJobSeqNumber(owner)) owner = job;
      }
      return owner;
    }

    function wfJobRelationLabel(job, jobs, sessionsSnap, en) {
      if (!job) return '';
      if (job.sessionMode === 'inherit') {
        const waitTask = job.relation === 'afterTask' ? wfFindJob(job.afterTaskId, jobs) : null;
        const waitOwner = job.relation === 'afterSession'
          ? wfJobSessionOwner(job.afterSessionId, jobs, job.id) : null;
        const waitTitle = job.relation === 'afterSession' && job.afterSessionId
          ? wfSessionTitleOf(sessionsSnap, job.afterSessionId, job.afterSessionTitle) : '';
        // A serial queue-in task now waits for its own target before joining the destination session.
        if (waitTask || waitOwner || waitTitle) {
          const waitText = waitTask
            ? (en ? 'wait for task ' : '等任务 ') + wfJobSeq(waitTask) + (en ? ' to finish' : ' 结束后')
            : (waitOwner
              ? (en ? 'wait for task ' : '等任务 ') + wfJobSeq(waitOwner) + (en ? ' to finish' : ' 结束后')
              : (en ? 'wait for session “' : '等会话「') + waitTitle + (en ? '” to finish' : '」结束'));
          const queueOwner = !job.inheritJobId
            ? wfJobSessionOwner(job.inheritSessionId, jobs, job.id) : null;
          const queueText = job.inheritJobId
            ? (en ? 'queue in task ' : '在任务 ') + wfJobSeq(wfFindJob(job.inheritJobId, jobs)) + (en ? '’s session' : ' 的会话中排队')
            : (queueOwner
              ? (en ? 'queue in task ' : '在任务 ') + wfJobSeq(queueOwner) + (en ? '’s session' : ' 的会话中排队')
              : (en ? 'queue in session “' : '在会话「') + wfSessionTitleOf(sessionsSnap, job.inheritSessionId, '') + (en ? '”' : '」排队'));
          return (en ? 'Serial · ' : '串行 · ') + waitText + ' → ' + queueText;
        }
        // Legacy inherit records had no wait target; keep their original label.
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
        const owner = wfJobSessionOwner(job.afterSessionId, jobs, job.id);
        if (owner) {
          return (en ? 'Serial · wait for task ' : '串行 · 等任务 ') + wfJobSeq(owner) + (en ? ' to finish' : ' 结束后');
        }
        return (en ? 'Serial · wait for session “' : '串行 · 等会话「') + wfSessionTitleOf(sessionsSnap, job.afterSessionId, job.afterSessionTitle) + (en ? '”' : '」') + (en ? ' to finish' : '结束');
      }
      return en ? 'Parallel · start now' : '并行 · 立即开始';
    }

    /** The task or session a queued task waits for, or null. */
    function wfJobWaitTarget(job) {
      if (!job) return null;
      if (job.relation === 'afterTask' && job.afterTaskId) {
        return { kind: 'job', id: String(job.afterTaskId) };
      }
      if (job.relation === 'afterJob' && job.afterJobId) {
        return { kind: 'job', id: String(job.afterJobId) };
      }
      if (job.relation === 'afterSession' && job.afterSessionId) {
        return { kind: 'session', id: String(job.afterSessionId), title: job.afterSessionTitle || '' };
      }
      return null;
    }

    /** The session a queue-in task joins, expressed as a task or session target. */
    function wfJobQueueTarget(job) {
      if (!job || job.sessionMode !== 'inherit') return null;
      if (job.inheritJobId) return { kind: 'job', id: String(job.inheritJobId) };
      if (job.inheritSessionId) return { kind: 'session', id: String(job.inheritSessionId) };
      return null;
    }

    /** Existing session to open for a task: its own links first, then a workspace session. */
    function wfJobAnchorSession(job, jobs, sessionsSnap, wsSnap) {
      if (!job) return '';
      const inheritJob = job.inheritJobId ? wfFindJob(job.inheritJobId, jobs) : null;
      const waitJob = job.afterTaskId
        ? wfFindJob(job.afterTaskId, jobs)
        : (job.afterJobId ? wfFindJob(job.afterJobId, jobs) : null);
      const usable = (id) => {
        if (!id) return false;
        if (sessionsSnap && sessionsSnap.phase === 'ready' && sessionsSnap.byId && !sessionsSnap.byId[id]) return false;
        return true;
      };
      const direct = [
        job.sessionId, job.sourceSessionId, job.inheritSessionId,
        inheritJob && inheritJob.sessionId, waitJob && waitJob.sessionId,
      ].find(usable);
      if (direct) return direct;
      const ws = wfFindWorkspaceById(wsSnap, job.workspaceId);
      const archived = new Set(Array.isArray(wsSnap && wsSnap.archivedSessionIds) ? wsSnap.archivedSessionIds : []);
      for (const id of (ws && Array.isArray(ws.sessionIds) ? ws.sessionIds : [])) {
        const summary = sessionsSnap && sessionsSnap.byId ? sessionsSnap.byId[id] : null;
        if (!summary || archived.has(id) || !wfIsUserFacingSession(summary)) continue;
        return id;
      }
      return '';
    }

    /** Live session interface for one session id; undefined while unavailable. */
    function wfSessionFace(sessionId) {
      try {
        const sessions = wfGetSessionsSvc();
        if (!sessions || typeof sessions.binding !== 'function' || !sessionId) return undefined;
        const binding = sessions.binding(sessionId);
        return binding && binding.session;
      } catch (_e) {
        return undefined;
      }
    }

    /** POST to an internal workflow-canvas route and normalize the JSON result. */
    function wfPostCanvasAction(action, body) {
      try {
        const url = new URL('api/workflow-canvas/' + action, document.baseURI).href;
        return fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }).then((res) => res.json().then(
          (data) => (res.ok && data && data.ok === true ? data : { ok: false, text: data && data.text ? String(data.text) : '' }),
          () => ({ ok: false, text: '' }),
        )).catch(() => ({ ok: false, text: '' }));
      } catch (_e) {
        return Promise.resolve({ ok: false, text: '' });
      }
    }
