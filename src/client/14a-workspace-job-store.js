    /** @file 会话任务存储：任务列表与墓碑的读取、持久化、原始值对账与订阅轮询。 */

    /** Parse one stored task list; null means the stored text is not a task list. */
    function wfParseJobs(raw) {
      if (!raw) return [];
      try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return null;
        return arr.map(wfNormalizeJob).filter(Boolean);
      } catch (_e) { return null; }
    }

    function wfReadJobs() {
      try { return wfParseJobs(window.localStorage.getItem(WF_JOBS_KEY)) || []; } catch (_e) { return []; }
    }

    function wfStoredJobsRaw() {
      try { return window.localStorage.getItem(WF_JOBS_KEY) || ''; } catch (_e) { return null; }
    }

    function wfReadStoredJob(id) {
      try {
        return wfReadJobs().find((j) => j && j.id === id) || null;
      } catch (_e) { return null; }
    }

    function wfPersistJobs() {
      const raw = JSON.stringify(wfJobs);
      try {
        window.localStorage.setItem(WF_JOBS_KEY, raw);
        wfJobsRaw = raw;
      } catch (_e) { /* storage unavailable */ }
    }

    function wfEmitJobs() {
      wfPersistJobs();
      for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
    }

    /** Parse one stored tombstone list; null means the stored text is not a list. */
    function wfParseJobTombstones(raw) {
      if (!raw) return [];
      try {
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return null;
        return arr.map((item) => {
          const job = wfNormalizeJob(item, { allowEmpty: true });
          const deletedAt = Number(item && item.deletedAt) || 0;
          return job && deletedAt ? { ...job, deletedAt } : null;
        }).filter(Boolean);
      } catch (_e) { return null; }
    }

    /** Removed-task tombstones: kept only while their chain still has an active task. */
    function wfReadJobTombstones() {
      try { return wfParseJobTombstones(window.localStorage.getItem(WF_JOB_TOMBSTONES_KEY)) || []; } catch (_e) { return []; }
    }

    function wfStoredJobTombstonesRaw() {
      try { return window.localStorage.getItem(WF_JOB_TOMBSTONES_KEY) || ''; } catch (_e) { return null; }
    }

    function wfPersistJobTombstones() {
      const raw = JSON.stringify(wfJobTombstones);
      try {
        window.localStorage.setItem(WF_JOB_TOMBSTONES_KEY, raw);
        wfJobTombstonesRaw = raw;
      } catch (_e) { /* storage unavailable */ }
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

    /** Adopt a task list rewritten in storage without an event reaching this document. */
    function wfReconcileJobsFromStorage() {
      const raw = wfStoredJobsRaw();
      if (raw === null || raw === wfJobsRaw) return false;
      const parsed = wfParseJobs(raw);
      if (!parsed) return false;
      wfJobsRaw = raw;
      wfJobs = parsed;
      for (const fn of Array.from(wfJobSubs)) { try { fn(); } catch (_e) { /* listener */ } }
      try { wfSyncJobWatches(); } catch (_e) { /* optional */ }
      for (const id of Array.from(wfJobIdleSince.keys())) {
        const j = wfFindJob(id);
        if (!j || j.status !== 'waiting') wfJobIdleSince.delete(id);
      }
      if (wfJobs.some((j) => j && (j.status === 'waiting' || j.status === 'launched'))) wfKickScheduler(50);
      return true;
    }

    /** Adopt tombstone rewrites that arrived without a storage event. */
    function wfReconcileJobTombstonesFromStorage() {
      const raw = wfStoredJobTombstonesRaw();
      if (raw === null || raw === wfJobTombstonesRaw) return false;
      const parsed = wfParseJobTombstones(raw);
      if (!parsed) return false;
      wfJobTombstonesRaw = raw;
      wfJobTombstones = parsed;
      for (const fn of Array.from(wfJobTombstoneSubs)) { try { fn(); } catch (_e) { /* listener */ } }
      return true;
    }

    const WF_JOB_SYNC_POLL_MS = 1200;

    let wfJobSyncPoll = null;

    function wfReconcileJobsTick() {
      try {
        wfReconcileJobsFromStorage();
        wfReconcileJobTombstonesFromStorage();
      } catch (_e) { /* ignore */ }
    }

    /** Start the shared fallback poll while a task UI is subscribed. */
    function wfStartJobSyncPoll() {
      if (!wfJobSyncPoll) wfJobSyncPoll = setInterval(wfReconcileJobsTick, WF_JOB_SYNC_POLL_MS);
    }

    function wfStopJobSyncPollIfIdle() {
      if (!wfJobSyncPoll || wfJobSubs.size || wfJobTombstoneSubs.size) return;
      clearInterval(wfJobSyncPoll);
      wfJobSyncPoll = null;
    }
