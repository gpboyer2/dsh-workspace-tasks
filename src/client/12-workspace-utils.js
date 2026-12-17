    /** @file 工作区会话任务的公共工具函数。 */

    const WF_PANEL_INTENT_KEY = STORAGE_PREFIX + 'panel-intent-v2';

    const WF_JOBS_KEY = STORAGE_PREFIX + 'session-jobs';

    const WF_JOB_IDLE_SETTLE_MS = 650;

    let wfPanelIntent = null;

    function wfErrText(err) {
      return String((err && err.message) || err || 'unknown error');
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
        && (j.inheritJobId === id || j.afterJobId === id)
        && (j.status === 'waiting' || j.status === 'launching'));
    }

    function wfJobSeq(job) {
      return job && job.seq ? ('#' + job.seq) : '#?';
    }

    function wfJobPromptShort(text, max) {
      const s = String(text || '').replace(/\s+/g, ' ').trim();
      const n = Number(max) || 28;
      return s.length > n ? s.slice(0, n) + '…' : s;
    }

    function wfJobComposerDefaults(anchorSessionId) {
      return {
        sessionMode: 'new',
        inheritTarget: anchorSessionId ? 'session:' + anchorSessionId : '',
        relation: anchorSessionId ? 'afterSession' : 'now',
        afterSessionId: anchorSessionId || '',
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
      if (job.relation === 'afterSession') {
        return (en ? 'Serial · wait for session “' : '串行 · 等会话「') + wfSessionTitleOf(sessionsSnap, job.afterSessionId, job.afterSessionTitle) + (en ? '”' : '」') + (en ? ' to finish' : '结束');
      }
      return en ? 'Parallel · start now' : '并行 · 立即开始';
    }
