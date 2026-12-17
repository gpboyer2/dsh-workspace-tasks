    /** @file 工作区面板的数据订阅 hooks 与会话导航。 */

    // ---------- navigation intent survives the session-switch remount ----------
    function wfSetPanelIntent(sessionId, view, workspaceId) {
      if (!sessionId || (view !== 'board' && view !== 'canvas')) return;
      const rec = { sessionId: String(sessionId), view, workspaceId: workspaceId || '', at: Date.now() };
      wfPanelIntent = rec;
      try { window.sessionStorage.setItem(WF_PANEL_INTENT_KEY, JSON.stringify(rec)); } catch (_e) { /* ignore */ }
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
      return { view: rec.view, workspaceId: rec.workspaceId || '' };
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

    function wfOpenSessionWithView(sessionId, view, workspaceId) {
      if (!sessionId) return;
      wfSetPanelIntent(sessionId, view, workspaceId);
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

    function useWfWorkspaces() {
      const [snap, setSnap] = useState(() => {
        const svc = wfGetWorkspacesSvc();
        try {
          if (svc && svc.list && typeof svc.list.getSnapshot === 'function') return svc.list.getSnapshot() || WF_EMPTY_WS;
        } catch (_e) { /* ignore */ }
        return WF_EMPTY_WS;
      });
      useEffect(() => {
        let off = null;
        let retry = null;
        let alive = true;
        const attach = () => {
          if (!alive) return;
          const svc = wfGetWorkspacesSvc();
          const src = svc && svc.list;
          if (!src || typeof src.getSnapshot !== 'function') {
            try { setSnap({ ...WF_EMPTY_WS, state: 'error' }); } catch (_e) { /* ignore */ }
            retry = setTimeout(attach, 1200);
            return;
          }
          const sync = () => {
            if (!alive) return;
            try { setSnap(src.getSnapshot() || WF_EMPTY_WS); } catch (_e) { /* keep last */ }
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
      return snap || WF_EMPTY_WS;
    }

    function useWfSessionsList() {
      const [snap, setSnap] = useState(() => {
        const svc = wfGetSessionsSvc();
        try {
          if (svc && svc.list && typeof svc.list.getSnapshot === 'function') return svc.list.getSnapshot() || WF_EMPTY_SESSIONS;
        } catch (_e) { /* ignore */ }
        return WF_EMPTY_SESSIONS;
      });
      useEffect(() => {
        let off = null;
        let retry = null;
        let alive = true;
        const attach = () => {
          if (!alive) return;
          const svc = wfGetSessionsSvc();
          const src = svc && svc.list;
          if (!src || typeof src.getSnapshot !== 'function') {
            retry = setTimeout(attach, 1200);
            return;
          }
          const sync = () => {
            if (!alive) return;
            try { setSnap(src.getSnapshot() || WF_EMPTY_SESSIONS); } catch (_e) { /* keep last */ }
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
      return snap || WF_EMPTY_SESSIONS;
    }

    function useWfJobs() {
      const [jobs, setJobs] = useState(() => wfJobs.slice());
      useEffect(() => {
        const sync = () => setJobs(wfJobs.slice());
        wfJobSubs.add(sync);
        sync();
        return () => { wfJobSubs.delete(sync); };
      }, []);
      return jobs;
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
