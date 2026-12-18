    /** @file 会话任务流程图的构图、布局与节点展示数据。 */

    const WF_FLOW_LANE_PAD = 24;

    const WF_FLOW_LANE_TOP = 54;

    const WF_FLOW_LANE_BOTTOM = 28;

    const WF_FLOW_NODE_GAP_X = 36;

    const WF_FLOW_LEVEL_GAP_Y = 64;

    const WF_FLOW_LANE_GAP_X = 84;

    const WF_FLOW_BAND_GAP = 56;

    /**
     * Build the task flow: every stored task plus the tasks and sessions it
     * waits for or queues into. Edges point from prerequisite to dependent.
     */
    function wfQueueFlowGraph(jobs, sessionsSnap, wsSnap) {
      const list = (Array.isArray(jobs) ? jobs : []).filter(Boolean);
      const byId = new Map(list.map((j) => [String(j.id), j]));
      const nodes = [];
      const nodeKeys = new Set();
      const edges = [];
      const edgeKeys = new Set();
      const addEdge = (from, to, kind) => {
        const key = from + '>' + to + ':' + kind;
        if (edgeKeys.has(key)) return;
        edgeKeys.add(key);
        edges.push({ from, to, kind });
      };
      const addSession = (target, fallbackWorkspaceId) => {
        const key = 's:' + target.id;
        const summary = sessionsSnap && sessionsSnap.byId ? sessionsSnap.byId[target.id] : null;
        const ws = wfFindWorkspaceForSession(wsSnap, target.id, summary);
        const workspaceId = (ws && ws.workspaceId) || fallbackWorkspaceId || '';
        if (!nodeKeys.has(key)) {
          nodeKeys.add(key);
          nodes.push({
            key, kind: 'session', id: target.id,
            title: target.title || wfSessionTitleOf(sessionsSnap, target.id, ''),
            workspaceId,
          });
        }
        return key;
      };
      const visitJob = (job) => {
        const key = 'j:' + String(job.id);
        if (nodeKeys.has(key)) return key;
        nodeKeys.add(key);
        nodes.push({ key, kind: 'job', id: String(job.id), job, workspaceId: String(job.workspaceId || '') });
        const wait = wfJobWaitTarget(job);
        if (wait) {
          let from = '';
          if (wait.kind === 'job') {
            const src = byId.get(wait.id);
            if (src) from = visitJob(src);
          } else {
            from = addSession(wait, job.workspaceId);
          }
          if (from) addEdge(from, key, 'wait');
        }
        const queue = wfJobQueueTarget(job);
        if (queue) {
          let from = '';
          if (queue.kind === 'job') {
            const src = byId.get(queue.id);
            if (src) from = visitJob(src);
          } else {
            from = addSession(queue, job.workspaceId);
          }
          if (from) addEdge(from, key, 'queue');
        }
        return key;
      };
      for (const job of list) visitJob(job);
      return { nodes, edges };
    }

    /**
     * Lay every task flow out on one canvas: workspaces are lanes, each connected
     * chain/tree is a vertical band inside its lane, and branches sit side by side.
     */
    function wfQueueFlowLayout(graph, options) {
      const opts = options && typeof options === 'object' ? options : {};
      const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : [];
      if (!nodes.length) return { nodes: [], edges: [], comments: [] };
      const edges = (graph && Array.isArray(graph.edges) ? graph.edges : [])
        .filter((e) => e && e.from !== e.to);
      const byKey = new Map(nodes.map((n) => [n.key, n]));
      const nexts = new Map(nodes.map((n) => [n.key, []]));
      const neighbors = new Map(nodes.map((n) => [n.key, []]));
      for (const e of edges) {
        if (!byKey.has(e.from) || !byKey.has(e.to)) continue;
        if (!nexts.get(e.from).includes(e.to)) nexts.get(e.from).push(e.to);
        if (!neighbors.get(e.from).includes(e.to)) neighbors.get(e.from).push(e.to);
        if (!neighbors.get(e.to).includes(e.from)) neighbors.get(e.to).push(e.from);
      }
      const compOf = new Map();
      let compSeq = 0;
      for (const node of nodes) {
        if (compOf.has(node.key)) continue;
        compSeq += 1;
        compOf.set(node.key, compSeq);
        const queue = [node.key];
        for (let qi = 0; qi < queue.length; qi += 1) {
          const key = queue[qi];
          for (const near of neighbors.get(key)) {
            if (compOf.has(near)) continue;
            compOf.set(near, compSeq);
            queue.push(near);
          }
        }
      }
      const groups = new Map();
      for (const node of nodes) {
        const wsId = String(node.workspaceId || '');
        if (!groups.has(wsId)) groups.set(wsId, new Map());
        const byComp = groups.get(wsId);
        const compId = compOf.get(node.key);
        if (!byComp.has(compId)) byComp.set(compId, []);
        byComp.get(compId).push(node);
      }
      const laneOrder = [];
      for (const wsId of Array.isArray(opts.workspaceOrder) ? opts.workspaceOrder : []) {
        const id = String(wsId || '');
        if (groups.has(id) && !laneOrder.includes(id)) laneOrder.push(id);
      }
      for (const wsId of groups.keys()) {
        if (!laneOrder.includes(wsId)) laneOrder.push(wsId);
      }
      const nodeSort = (a, b) => {
        const seqA = a.kind === 'job' && a.job ? (Number(a.job.seq) || 0) : Number.MAX_SAFE_INTEGER;
        const seqB = b.kind === 'job' && b.job ? (Number(b.job.seq) || 0) : Number.MAX_SAFE_INTEGER;
        return seqA - seqB || a.key.localeCompare(b.key);
      };
      const placed = [];
      const comments = [];
      let cursorX = 0;
      for (const wsId of laneOrder) {
        const byComp = groups.get(wsId) || new Map();
        const bands = [];
        for (const [compId, compNodes] of byComp) {
          const keys = new Set(compNodes.map((n) => n.key));
          const indegree = new Map(compNodes.map((n) => [n.key, 0]));
          for (const node of compNodes) {
            for (const to of nexts.get(node.key)) {
              if (keys.has(to)) indegree.set(to, indegree.get(to) + 1);
            }
          }
          const level = new Map(compNodes.map((n) => [n.key, 0]));
          const ready = compNodes.filter((n) => indegree.get(n.key) === 0).map((n) => n.key);
          const order = [];
          for (let ri = 0; ri < ready.length; ri += 1) {
            const key = ready[ri];
            order.push(key);
            for (const to of nexts.get(key)) {
              if (!keys.has(to)) continue;
              level.set(to, Math.max(level.get(to), level.get(key) + 1));
              indegree.set(to, indegree.get(to) - 1);
              if (indegree.get(to) === 0) ready.push(to);
            }
          }
          // Defensive: a cycle must still render every node.
          for (const node of compNodes) {
            if (!order.includes(node.key)) order.push(node.key);
          }
          const rows = new Map();
          for (const node of compNodes) {
            const lv = level.get(node.key) || 0;
            if (!rows.has(lv)) rows.set(lv, []);
            rows.get(lv).push(node);
          }
          let widest = 1;
          for (const row of rows.values()) widest = Math.max(widest, row.length);
          let maxLevel = 0;
          for (const lv of rows.keys()) maxLevel = Math.max(maxLevel, lv);
          const maxSeq = compNodes.reduce((mx, n) => Math.max(
            mx,
            n.kind === 'job' && n.job ? (Number(n.job.seq) || 0) : 0,
          ), 0);
          bands.push({ compId, compNodes, rows, widest, maxLevel, maxSeq });
        }
        bands.sort((a, b) => b.maxSeq - a.maxSeq || a.compId - b.compId);
        let bandX = 0;
        let maxBandHeight = 0;
        for (const band of bands) {
          const bandWidth = band.widest * NODE_W + (band.widest - 1) * WF_FLOW_NODE_GAP_X;
          const bandBottom = WF_FLOW_LANE_TOP
            + (band.maxLevel + 1) * (NODE_H + WF_FLOW_LEVEL_GAP_Y) - WF_FLOW_LEVEL_GAP_Y;
          maxBandHeight = Math.max(maxBandHeight, bandBottom);
          const levels = Array.from(band.rows.keys()).sort((a, b) => a - b);
          for (const lv of levels) {
            const row = band.rows.get(lv).slice().sort(nodeSort);
            row.forEach((node, i) => {
              placed.push({
                ...node,
                id: node.key,
                refId: node.id,
                sessionId: node.kind === 'session' ? node.id : '',
                x: cursorX + WF_FLOW_LANE_PAD + bandX + i * (NODE_W + WF_FLOW_NODE_GAP_X),
                y: WF_FLOW_LANE_TOP + lv * (NODE_H + WF_FLOW_LEVEL_GAP_Y),
                w: NODE_W, h: NODE_H, level: lv,
              });
            });
          }
          bandX += bandWidth + WF_FLOW_BAND_GAP;
        }
        const laneNodes = Array.from(byComp.values()).flat();
        const laneWidth = WF_FLOW_LANE_PAD * 2 + Math.max(0, bandX - WF_FLOW_BAND_GAP);
        let title = typeof opts.workspaceLabel === 'function' ? String(opts.workspaceLabel(wsId) || '') : '';
        if (!title) {
          const named = laneNodes.find((n) => n.kind === 'job' && n.job && n.job.workspaceTitle);
          title = named ? String(named.job.workspaceTitle) : (wsId ? String(wsId).slice(-8) : String(opts.unknownLabel || ''));
        }
        comments.push({
          id: 'lane:' + (wsId || 'unknown'),
          x: cursorX, y: 0, w: laneWidth,
          h: maxBandHeight + WF_FLOW_LANE_BOTTOM,
          title, body: '', color: 'gray', fontSize: 'sm', zoomScale: true,
        });
        cursorX += laneWidth + WF_FLOW_LANE_GAP_X;
      }
      const edgeFlow = edges
        .filter((e) => byKey.has(e.from) && byKey.has(e.to))
        .map((e) => ({
          id: 'flow:' + e.from + '>' + e.to + ':' + e.kind,
          from: e.from, to: e.to, type: 'prompt',
        }));
      return { nodes: placed, edges: edgeFlow, comments };
    }

    /** Display facts for one task-flow node; the node component only renders them. */
    function wfQueueNodeView(node, options) {
      const opts = options || {};
      const en = opts.lang === 'en';
      const sessionsSnap = opts.sessionsSnap || {};
      const isSession = Boolean(node && node.kind === 'session');
      const job = (node && node.job) || null;
      const sessionId = isSession ? String(node.sessionId || '') : '';
      const summary = isSession && sessionsSnap.byId ? sessionsSnap.byId[sessionId] : null;
      const missing = isSession && !summary;
      return {
        isSession,
        job,
        sessionId,
        summary,
        missing,
        hasActions: !isSession && Boolean(job) && job.status === 'waiting',
        statusColor: isSession ? C.dim : wfJobStatusColor(job && job.status),
        statusLabel: isSession
          ? (missing ? (en ? 'MISSING' : '已不存在') : (en ? 'SESSION' : '会话'))
          : wfJobStatusLabel(job && job.status, en),
        title: isSession
          ? (wfSessionLabel(summary) || node.title || (sessionId ? sessionId.slice(-10) : ''))
          : (en ? 'Task ' : '任务 ') + wfJobSeq(job),
        relation: isSession ? '' : wfJobRelationLabel(job, opts.jobs, sessionsSnap, en),
        prompt: isSession
          ? (missing ? (en ? 'This session no longer exists.' : '这个会话已不存在。') : sessionId)
          : wfJobPromptText(job, en),
      };
    }
