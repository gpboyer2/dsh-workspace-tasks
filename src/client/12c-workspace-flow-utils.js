    /** @file 会话任务流程图的构图、布局与节点展示数据。 */

    const WF_FLOW_LANE_PAD = 24;

    const WF_FLOW_LANE_TOP = 54;

    const WF_FLOW_LANE_BOTTOM = 28;

    const WF_FLOW_NODE_GAP_X = 36;

    const WF_FLOW_LEVEL_GAP_Y = 64;

    const WF_FLOW_LANE_GAP_X = 84;

    const WF_FLOW_BAND_GAP = 56;

    /** Build the task flow from live tasks and tombstones, dropping chains with no live task. */
    function wfQueueFlowGraph(jobs, sessionsSnap, wsSnap, tombstones) {
      const live = (Array.isArray(jobs) ? jobs : []).filter(Boolean);
      const liveIds = new Set(live.map((j) => String(j.id)));
      const known = wfJobsWithTombstones(live, tombstones);
      const dead = known.filter((j) => !liveIds.has(String(j.id)));
      const byId = new Map(known.map((job) => [String(job.id), job]));
      const nodes = [];
      const nodeKeys = new Set();
      const edges = [];
      const edgeKeys = new Set();
      const addEdge = (from, to, kind) => {
        // One link pair means one line, even when wait and queue point at the same target.
        const key = from + '>' + to;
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
      // A wait or queue target that names a task's session forks from that task, not a session node.
      const resolveLink = (target, job) => {
        if (!target) return '';
        if (target.kind === 'job') {
          const src = byId.get(target.id);
          return src ? visitJob(src) : '';
        }
        const owner = wfJobSessionOwner(target.id, known, String(job.id));
        return owner ? visitJob(owner) : addSession(target, job.workspaceId);
      };
      const visitJob = (job) => {
        const id = String(job.id);
        const key = 'j:' + id;
        if (nodeKeys.has(key)) return key;
        nodeKeys.add(key);
        nodes.push({
          key, kind: 'job', id, job, workspaceId: String(job.workspaceId || ''),
          deleted: !liveIds.has(id),
        });
        const wait = wfJobWaitTarget(job);
        if (wait) {
          const from = resolveLink(wait, job);
          if (from) addEdge(from, key, 'wait');
        }
        const queue = wfJobQueueTarget(job);
        if (queue) {
          const from = resolveLink(queue, job);
          if (from) addEdge(from, key, 'queue');
        }
        return key;
      };
      for (const job of live) visitJob(job);
      for (const job of dead) visitJob(job);
      // Drop components that no longer contain a live task.
      const byKey = new Map(nodes.map((n) => [n.key, n]));
      const { neighbors } = wfFlowAdjacency(nodes, edges);
      const { comps } = wfFlowComponents(nodes, neighbors);
      const keep = new Set();
      for (const comp of comps) {
        const alive = comp.some((key) => {
          const node = byKey.get(key);
          return node && node.kind === 'job' && !node.deleted;
        });
        if (alive) for (const key of comp) keep.add(key);
      }
      return {
        nodes: nodes.filter((n) => keep.has(n.key)),
        edges: edges.filter((e) => keep.has(e.from) && keep.has(e.to)),
      };
    }

    /** Directed and undirected adjacency for a flow graph; duplicate and dangling links are dropped. */
    function wfFlowAdjacency(nodes, edges) {
      const byKey = new Map(nodes.map((n) => [n.key, n]));
      const nexts = new Map(nodes.map((n) => [n.key, []]));
      const neighbors = new Map(nodes.map((n) => [n.key, []]));
      const link = (map, key, value) => {
        const list = map.get(key);
        if (list && !list.includes(value)) list.push(value);
      };
      for (const edge of edges) {
        if (!edge || edge.from === edge.to) continue;
        if (!byKey.has(edge.from) || !byKey.has(edge.to)) continue;
        link(nexts, edge.from, edge.to);
        link(neighbors, edge.from, edge.to);
        link(neighbors, edge.to, edge.from);
      }
      return { byKey, nexts, neighbors };
    }

    /** Connected components of the undirected flow graph, in node order. */
    function wfFlowComponents(nodes, neighbors) {
      const compOf = new Map();
      const comps = [];
      for (const node of nodes) {
        if (compOf.has(node.key)) continue;
        const comp = [];
        const queue = [node.key];
        compOf.set(node.key, comps.length);
        for (let qi = 0; qi < queue.length; qi += 1) {
          const key = queue[qi];
          comp.push(key);
          for (const other of neighbors.get(key) || []) {
            if (!neighbors.has(other) || compOf.has(other)) continue;
            compOf.set(other, comps.length);
            queue.push(other);
          }
        }
        comps.push(comp);
      }
      return { compOf, comps };
    }

    /** Longest-path dependency rows inside one flow component; cycles still render on row 0. */
    function wfFlowLevelRows(compNodes, nexts) {
      const keys = new Set(compNodes.map((n) => n.key));
      const indegree = new Map(compNodes.map((n) => [n.key, 0]));
      for (const node of compNodes) {
        for (const to of nexts.get(node.key) || []) {
          if (keys.has(to)) indegree.set(to, indegree.get(to) + 1);
        }
      }
      const level = new Map(compNodes.map((n) => [n.key, 0]));
      const ready = compNodes.filter((n) => indegree.get(n.key) === 0).map((n) => n.key);
      const order = [];
      for (let ri = 0; ri < ready.length; ri += 1) {
        const key = ready[ri];
        order.push(key);
        for (const to of nexts.get(key) || []) {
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
      const levels = Array.from(rows.keys()).sort((a, b) => a - b);
      return { levels, rows };
    }

    /** Task-flow row order: linked tasks by sequence, then by key; session branches last. */
    function wfFlowNodeCompare(a, b) {
      const seqA = a.kind === 'job' && a.job ? wfJobSeqNumber(a.job) : Number.MAX_SAFE_INTEGER;
      const seqB = b.kind === 'job' && b.job ? wfJobSeqNumber(b.job) : Number.MAX_SAFE_INTEGER;
      return seqA - seqB || a.key.localeCompare(b.key);
    }

    /** Order each dependency row by its linked nodes' positions in the other rows. */
    function wfFlowAlignRows(rows, levels, neighbors, sortNodes) {
      const compare = typeof sortNodes === 'function' ? sortNodes : (a, b) => a.key.localeCompare(b.key);
      const rowOf = new Map();
      for (const lv of levels) for (const node of rows.get(lv) || []) rowOf.set(node.key, lv);
      const span = new Map();
      const spread = () => {
        for (const lv of levels) {
          const row = rows.get(lv) || [];
          row.forEach((node, i) => span.set(node.key, row.length > 1 ? i / (row.length - 1) : 0));
        }
      };
      const settle = (lv) => {
        const row = rows.get(lv) || [];
        const center = new Map(row.map((node) => {
          let sum = 0;
          let count = 0;
          for (const other of neighbors.get(node.key) || []) {
            if (!rowOf.has(other) || rowOf.get(other) === lv) continue;
            sum += span.get(other) || 0;
            count += 1;
          }
          return [node.key, count ? sum / count : (span.get(node.key) || 0)];
        }));
        row.sort((a, b) => center.get(a.key) - center.get(b.key) || compare(a, b));
        spread();
      };
      for (const lv of levels) (rows.get(lv) || []).sort(compare);
      spread();
      for (let pass = 0; pass < 4; pass += 1) {
        const order = pass % 2 === 0 ? levels : levels.slice().reverse();
        for (const lv of order) settle(lv);
      }
      return rows;
    }

    /** Lay the task flow out in lanes; each chain reads bottom-up, chains side by side. */
    function wfQueueFlowLayout(graph, options) {
      const opts = options && typeof options === 'object' ? options : {};
      const nodes = graph && Array.isArray(graph.nodes) ? graph.nodes : [];
      if (!nodes.length) return { nodes: [], edges: [], comments: [] };
      const edges = (graph && Array.isArray(graph.edges) ? graph.edges : [])
        .filter((e) => e && e.from !== e.to);
      const { byKey, nexts, neighbors } = wfFlowAdjacency(nodes, edges);
      const { compOf } = wfFlowComponents(nodes, neighbors);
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
      const placed = [];
      const comments = [];
      let cursorX = 0;
      for (const wsId of laneOrder) {
        const byComp = groups.get(wsId) || new Map();
        const bands = [];
        for (const [compId, compNodes] of byComp) {
          const { levels, rows } = wfFlowLevelRows(compNodes, nexts);
          let widest = 1;
          for (const row of rows.values()) widest = Math.max(widest, row.length);
          const maxLevel = levels.length ? levels[levels.length - 1] : 0;
          const maxSeq = compNodes.reduce((mx, n) => Math.max(
            mx,
            n.kind === 'job' && n.job ? wfJobSeqNumber(n.job) : 0,
          ), 0);
          bands.push({ compId, compNodes, levels, rows, widest, maxLevel, maxSeq });
        }
        // Newest chain on the left; every chain starts at the same top level.
        bands.sort((a, b) => b.maxSeq - a.maxSeq || a.compId - b.compId);
        let bandX = 0;
        let maxBandHeight = 0;
        for (const band of bands) {
          const bandWidth = band.widest * NODE_W + (band.widest - 1) * WF_FLOW_NODE_GAP_X;
          const bandHeight = (band.maxLevel + 1) * (NODE_H + WF_FLOW_LEVEL_GAP_Y) - WF_FLOW_LEVEL_GAP_Y;
          maxBandHeight = Math.max(maxBandHeight, bandHeight);
          // Align each row to its linked nodes so a cross-branch wait link never crosses.
          wfFlowAlignRows(band.rows, band.levels, neighbors, wfFlowNodeCompare);
          for (const lv of band.levels) {
            const row = band.rows.get(lv);
            // The flow reads newest-first: the highest dependency level sits on top.
            const rowY = WF_FLOW_LANE_TOP + (band.maxLevel - lv) * (NODE_H + WF_FLOW_LEVEL_GAP_Y);
            row.forEach((node, i) => {
              placed.push({
                ...node,
                id: node.key,
                refId: node.id,
                sessionId: node.kind === 'session' ? node.id : '',
                x: cursorX + WF_FLOW_LANE_PAD + bandX + i * (NODE_W + WF_FLOW_NODE_GAP_X),
                y: rowY,
                w: NODE_W, h: NODE_H, level: lv,
              });
            });
          }
          bandX += bandWidth + WF_FLOW_BAND_GAP;
        }
        const laneNodes = Array.from(byComp.values()).flat();
        const laneWidth = Math.max(COMMENT_LANE_MIN_W, WF_FLOW_LANE_PAD * 2 + Math.max(0, bandX - WF_FLOW_BAND_GAP));
        const laneHeight = Math.max(COMMENT_LANE_MIN_H, WF_FLOW_LANE_TOP + maxBandHeight + WF_FLOW_LANE_BOTTOM);
        let title = typeof opts.workspaceLabel === 'function' ? String(opts.workspaceLabel(wsId) || '') : '';
        if (!title) {
          const named = laneNodes.find((n) => n.kind === 'job' && n.job && n.job.workspaceTitle);
          title = named ? String(named.job.workspaceTitle) : (wsId ? String(wsId).slice(-8) : String(opts.unknownLabel || ''));
        }
        comments.push({
          id: laneCommentId(wsId),
          x: cursorX, y: 0, w: laneWidth, h: laneHeight,
          title, body: '', color: 'gray', fontSize: 'sm', zoomScale: true,
          lane: true,
        });
        cursorX += laneWidth + WF_FLOW_LANE_GAP_X;
      }
      const placedByKey = new Map(placed.map((n) => [n.key, n]));
      const edgeFlow = edges
        .filter((e) => byKey.has(e.from) && byKey.has(e.to))
        .map((e) => {
          const fromNode = placedByKey.get(e.from);
          const toNode = placedByKey.get(e.to);
          return {
            id: 'flow:' + e.from + '>' + e.to + ':' + e.kind,
            from: e.from, to: e.to, type: 'prompt',
            ...(fromNode && toNode && toNode.y < fromNode.y ? { up: true } : {}),
          };
        });
      return { nodes: placed, edges: edgeFlow, comments };
    }

    /** Archive-filtered, ordered task flow for the queue panel: selection, graph and layout in one place. */
    function wfQueueFlowFor(jobs, sessionsSnap, wsSnap, tombstones, options) {
      const opts = options || {};
      const filter = opts.filter || 'active';
      const archivedIds = new Set(Array.isArray(wsSnap && wsSnap.archivedSessionIds) ? wsSnap.archivedSessionIds : []);
      const matches = (record) => wfArchiveFilterMatches(filter, wfJobIsArchived(record, archivedIds));
      const live = (Array.isArray(jobs) ? jobs : []).filter(matches);
      const dead = (Array.isArray(tombstones) ? tombstones : []).filter(matches);
      return wfQueueFlowLayout(wfQueueFlowGraph(wfSortJobsNewestFirst(live), sessionsSnap, wsSnap, dead), {
        workspaceOrder: (wsSnap && Array.isArray(wsSnap.items) ? wsSnap.items : []).map((w) => w && w.workspaceId),
        workspaceLabel: typeof opts.workspaceLabel === 'function'
          ? opts.workspaceLabel
          : (id) => {
            const ws = wfFindWorkspaceById(wsSnap, id);
            return ws ? wfWorkspaceLabel(ws) : '';
          },
        unknownLabel: opts.lang === 'en' ? 'Unassigned' : '未归属',
      });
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
      const deleted = Boolean(!isSession && job && (node.deleted || job.deletedAt));
      return {
        isSession,
        job,
        sessionId,
        summary,
        missing,
        deleted,
        masked: deleted || missing,
        hasActions: !isSession && Boolean(job) && job.status === 'waiting' && !deleted,
        statusColor: deleted ? C.dim : (isSession ? C.dim : wfJobStatusColor(job && job.status)),
        statusLabel: deleted
          ? (en ? 'DELETED' : '已删除')
          : (isSession
            ? (missing ? (en ? 'MISSING' : '已不存在') : (en ? 'SESSION' : '会话'))
            : wfJobStatusLabel(job && job.status, en)),
        title: isSession
          ? (wfSessionLabel(summary) || node.title || (sessionId ? sessionId.slice(-10) : ''))
          : (en ? 'Task ' : '任务 ') + wfJobSeq(job),
        relation: isSession ? '' : wfJobRelationLabel(job, opts.jobs, sessionsSnap, en),
        prompt: isSession
          ? (missing ? (en ? 'This session no longer exists.' : '这个会话已不存在。') : sessionId)
          : wfJobPromptText(job, en),
      };
    }
