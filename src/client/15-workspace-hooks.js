    /** @file 工作区面板的数据订阅 hooks 与会话导航。 */

    // ---------- navigation intent survives the session-switch remount ----------
    /** Build the stored and broadcast shape of one panel intent. */
    function wfPanelIntentRecord(sessionId, view, workspaceId, extra) {
      const rec = { sessionId: String(sessionId), view, workspaceId: workspaceId || '', at: Date.now() };
      if (extra && typeof extra === 'object') {
        if (extra.editJobId) rec.editJobId = String(extra.editJobId);
        if (extra.seed && typeof extra.seed === 'object') rec.seed = extra.seed;
      }
      return rec;
    }

    function wfSetPanelIntent(sessionId, view, workspaceId, extra) {
      if (!sessionId || (view !== 'board' && view !== 'canvas')) return null;
      const rec = wfPanelIntentRecord(sessionId, view, workspaceId, extra);
      wfPanelIntent = rec;
      try { window.sessionStorage.setItem(WF_PANEL_INTENT_KEY, JSON.stringify(rec)); } catch (_e) { /* ignore */ }
      return rec;
    }

    function wfConsumePanelIntent(sessionId) {
      let rec = wfPanelIntent;
      wfPanelIntent = null;
      if (!rec) {
        try {
          const raw = window.sessionStorage.getItem(WF_PANEL_INTENT_KEY);
          rec = raw ? JSON.parse(raw) : null;
        } catch (_e) { rec = null; }
      }
      try { window.sessionStorage.removeItem(WF_PANEL_INTENT_KEY); } catch (_e) { /* ignore */ }
      if (!rec || String(rec.sessionId) !== String(sessionId)) return null;
      if (rec.view !== 'board' && rec.view !== 'canvas') return null;
      return {
        view: rec.view,
        workspaceId: rec.workspaceId || '',
        editJobId: rec.editJobId || '',
        seed: rec.seed && typeof rec.seed === 'object' ? rec.seed : null,
      };
    }

    const wfPanelIntentSubs = new Set();

    function wfSubscribePanelIntent(fn) {
      if (typeof fn !== 'function') return () => {};
      wfPanelIntentSubs.add(fn);
      return () => { wfPanelIntentSubs.delete(fn); };
    }

    function wfRequestPanelIntent(sessionId, view, workspaceId, extra) {
      const rec = wfSetPanelIntent(sessionId, view, workspaceId, extra);
      if (!rec) return;
      for (const fn of Array.from(wfPanelIntentSubs)) {
        try { fn(rec); } catch (_e) { /* ignore */ }
      }
    }

    /** Whether this session currently shows the plugin's Workflow tab in the expanded right sidebar. */
    function wfWorkflowPanelIsOpen(service, sessionId) {
      if (!service || !sessionId) return false;
      try {
        if (typeof service.isExpanded !== 'function' || !service.isExpanded()) return false;
        const mounted = service.mounted && typeof service.mounted.getSnapshot === 'function'
          ? service.mounted.getSnapshot()
          : sessionId;
        if (String(mounted) !== String(sessionId)) return false;
        if (typeof service.active !== 'function') return false;
        const tab = service.active();
        return Boolean(tab && tab.kind === KIND);
      } catch (_e) { return false; }
    }

    /** Hide the Workflow panel when it is already the visible tab; return whether it was closed. */
    function wfCloseWorkflowPanel(service, sessionId) {
      if (!wfWorkflowPanelIsOpen(service, sessionId)) return false;
      try {
        const tab = service.active();
        if (!tab) return false;
        if (typeof service.hide === 'function') {
          service.hide(tab.id);
          return true;
        }
        if (typeof service.toggleExpanded === 'function') {
          service.toggleExpanded();
          return true;
        }
      } catch (_e) { return false; }
      return false;
    }

    function wfOpenWorkflowForSession(sessionId) {
      if (!sessionId) return;
      let sr = null;
      try { sr = hostCtx && hostCtx.sidebarRight; } catch (_e) { sr = null; }
      if (wfCloseWorkflowPanel(sr, sessionId)) return;
      const workspaceId = wfWorkspaceIdForSession(sessionId);
      if (workspaceId) wfRequestPanelIntent(sessionId, 'board', workspaceId);
      if (!sr || typeof sr.openTab !== 'function') return;
      let tries = 0;
      const mounted = () => {
        try {
          return sr.mounted && typeof sr.mounted.getSnapshot === 'function' ? sr.mounted.getSnapshot() : sessionId;
        } catch (_e) { return sessionId; }
      };
      const open = () => {
        if (mounted() !== sessionId) return;
        try { sr.openTab(KIND); return; } catch (_e) { /* no session surface is mounted yet */ }
        tries += 1;
        if (tries < 20) setTimeout(open, 120);
      };
      open();
    }

    /** Once the right sidebar reports the new session, bring the Workflow tab forward. */
    function wfFocusWorkflowTabWhenMounted(sessionId) {
      let sr = null;
      try { sr = hostCtx && hostCtx.sidebarRight; } catch (_e) { sr = null; }
      if (!sr || typeof sr.openTab !== 'function') return;
      let off = null;
      let timer = null;
      let attempts = 0;
      let finished = false;
      const cleanup = () => {
        if (finished) return;
        finished = true;
        if (typeof off === 'function') { try { off(); } catch (_e) { /* ignore */ } }
        if (timer) clearInterval(timer);
      };
      const check = () => {
        if (finished) return;
        let mounted;
        try {
          mounted = sr.mounted && typeof sr.mounted.getSnapshot === 'function' ? sr.mounted.getSnapshot() : undefined;
        } catch (_e) { mounted = undefined; }
        if (mounted === sessionId) {
          cleanup();
          // The new session's sidebar surface can adopt a tick after it mounts.
          let tries = 0;
          const tryOpen = () => {
            if (tries >= 12) return;
            tries += 1;
            try { sr.openTab(KIND); return; } catch (_e) { /* no session surface is mounted yet */ }
            setTimeout(tryOpen, 150);
          };
          setTimeout(tryOpen, 120);
          return;
        }
        attempts += 1;
        if (attempts > 70) cleanup();
      };
      try {
        if (sr.mounted && typeof sr.mounted.subscribe === 'function') off = sr.mounted.subscribe(check);
      } catch (_e) { off = null; }
      check();
      if (!finished) timer = setInterval(check, 100);
    }

    function wfOpenSessionWithView(sessionId, view, workspaceId, extra) {
      if (!sessionId) return;
      wfRequestPanelIntent(sessionId, view, workspaceId, extra);
      const ui = wfGetUiWorkspace();
      if (ui && typeof ui.openSession === 'function') {
        try { ui.openSession(sessionId); } catch (_e) { /* caller can still use the workspace pages */ }
        wfFocusWorkflowTabWhenMounted(sessionId);
      }
    }

    function wfOpenSessionChat(sessionId) {
      if (!sessionId) return;
      const ui = wfGetUiWorkspace();
      if (ui && typeof ui.openSession === 'function') {
        try { ui.openSession(sessionId); } catch (_e) { /* ignore */ }
      }
    }

    // ---------- live snapshots ----------
    const WF_EMPTY_WS = { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'loading', phase: 'pending', error: null };

    const WF_EMPTY_SESSIONS = { ids: [], byId: {}, phase: 'loading' };

    /** Build a live-snapshot hook for one optional list service. */
    function wfMakeListSnapshotHook(getService, fallback, marksUnavailable) {
      return function useListSnapshot() {
        const [snap, setSnap] = useState(() => wfListSnapshot(getService()) || fallback);
        useEffect(() => {
          let off = null;
          let retry = null;
          let alive = true;
          const attach = () => {
            if (!alive) return;
            const svc = getService();
            const src = svc && svc.list;
            if (!src || typeof src.getSnapshot !== 'function') {
              if (marksUnavailable) {
                try { setSnap({ ...fallback, state: 'error' }); } catch (_e) { /* ignore */ }
              }
              retry = setTimeout(attach, 1200);
              return;
            }
            const sync = () => {
              if (!alive) return;
              try { setSnap(src.getSnapshot() || fallback); } catch (_e) { /* keep last */ }
            };
            sync();
            try { off = src.subscribe(sync); } catch (_e) { /* unavailable */ }
          };
          attach();
          return () => {
            alive = false;
            if (retry) clearTimeout(retry);
            if (typeof off === 'function') { try { off(); } catch (_e) { /* ignore */ } }
          };
        }, []);
        return snap || fallback;
      };
    }

    const useWfWorkspaces = wfMakeListSnapshotHook(wfGetWorkspacesSvc, WF_EMPTY_WS, true);

    const useWfSessionsList = wfMakeListSnapshotHook(wfGetSessionsSvc, WF_EMPTY_SESSIONS, false);

    function useWfJobs() {
      const [jobs, setJobs] = useState(() => wfJobs.slice());
      useEffect(() => {
        const sync = () => setJobs(wfJobs.slice());
        wfJobSubs.add(sync);
        wfReconcileJobsFromStorage();
        sync();
        wfStartJobSyncPoll();
        return () => { wfJobSubs.delete(sync); wfStopJobSyncPollIfIdle(); };
      }, []);
      return jobs;
    }

    function useWfJobTombstones() {
      const [tombstones, setTombstones] = useState(() => wfJobTombstones.slice());
      useEffect(() => {
        const sync = () => setTombstones(wfJobTombstones.slice());
        wfJobTombstoneSubs.add(sync);
        wfReconcileJobTombstonesFromStorage();
        sync();
        wfStartJobSyncPoll();
        return () => { wfJobTombstoneSubs.delete(sync); wfStopJobSyncPollIfIdle(); };
      }, []);
      return tombstones;
    }

    function useWfNotice() {
      const [notice, setNotice] = useState(() => wfNotice);
      useEffect(() => {
        const sync = () => setNotice(wfNotice);
        wfNoticeSubs.add(sync);
        sync();
        return () => { wfNoticeSubs.delete(sync); };
      }, []);
      return notice;
    }

    function useWfPanelLang() {
      const [lang, setLang] = useState(() => loadLang());
      useEffect(() => {
        const sync = () => setLang(loadLang());
        const w = typeof window !== 'undefined' ? window : null;
        let off = null;
        if (w && typeof w.addEventListener === 'function') {
          w.addEventListener(LANG_CHANGE_EVENT, sync);
          w.addEventListener('storage', sync);
        }
        try {
          const loc = wfGetService('locale');
          if (loc && typeof loc.subscribe === 'function') off = loc.subscribe(sync);
        } catch (_e) { /* optional */ }
        sync();
        return () => {
          if (w && typeof w.removeEventListener === 'function') {
            w.removeEventListener(LANG_CHANGE_EVENT, sync);
            w.removeEventListener('storage', sync);
          }
          if (typeof off === 'function') { try { off(); } catch (_e) { /* ignore */ } }
        };
      }, []);
      return lang === 'en' ? 'en' : 'zh';
    }
