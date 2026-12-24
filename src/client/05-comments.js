    // === SECTION: comments-selection — host ctx, refs/comments normalization, menu clamp, selection clone ===
    let hostCtx = null;
    let cachedModels = [];

    // Keep aligned with lib/graph.js: normalizeRefs.
    function normalizeRefsUI(rawRefs) {
      if (!Array.isArray(rawRefs) || !rawRefs.length) return [];
      const out = [];
      const seen = new Set();
      for (const r of rawRefs) {
        if (out.length >= 16) break;
        let s = '';
        if (typeof r === 'string') s = r.trim();
        else if (r && typeof r === 'object') {
          s = String(r.text !== undefined ? r.text : (r.path !== undefined ? r.path : '')).trim();
        }
        if (!s || seen.has(s)) continue;
        seen.add(s);
        out.push(s);
      }
      return out;
    }

    function commentPalette(colorId) {
      return COMMENT_COLORS.find((c) => c.id === colorId) || COMMENT_COLORS[0];
    }

    /** Whether a comment frame is a content-sized workspace lane. */
    function isLaneComment(raw) {
      if (!raw || typeof raw !== 'object') return false;
      return raw.lane === true
        || (typeof raw.id === 'string' && raw.id.startsWith('lane:'));
    }

    /** Stable comment-frame id for one workspace lane. */
    function laneCommentId(workspaceId) {
      return 'lane:' + (workspaceId || 'unknown');
    }

    /** Size limits and defaults for a note or workspace lane comment frame. */
    function commentFrameSizeRules(isLane) {
      const minW = isLane ? COMMENT_LANE_MIN_W : COMMENT_MIN_W;
      const minH = isLane ? COMMENT_LANE_MIN_H : COMMENT_MIN_H;
      return {
        minW,
        minH,
        maxW: isLane ? Number.MAX_SAFE_INTEGER : COMMENT_MAX_W,
        maxH: isLane ? Number.MAX_SAFE_INTEGER : COMMENT_MAX_H,
        defaultW: Math.max(COMMENT_DEFAULT_W, minW),
        defaultH: Math.max(COMMENT_DEFAULT_H, minH),
      };
    }

    /** Clamp one comment-frame dimension; non-finite input falls back. */
    function clampCommentDimension(value, fallback, min, max) {
      return typeof value === 'number' && Number.isFinite(value)
        ? Math.max(min, Math.min(max, Math.round(value)))
        : fallback;
    }

    function normalizeCommentsUI(rawComments) {
      if (!Array.isArray(rawComments) || !rawComments.length) return [];
      const out = [];
      const seen = new Set();
      for (let i = 0; i < rawComments.length && out.length < 80; i += 1) {
        const c = rawComments[i];
        if (!c || typeof c !== 'object') continue;
        const id = typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 80) : ('cm-' + i);
        if (seen.has(id)) continue;
        seen.add(id);
        const lane = isLaneComment({ id, lane: c.lane });
        const rules = commentFrameSizeRules(lane);
        const x = typeof c.x === 'number' && Number.isFinite(c.x) ? Math.round(c.x) : 0;
        const y = typeof c.y === 'number' && Number.isFinite(c.y) ? Math.round(c.y) : 0;
        const w = clampCommentDimension(c.w, rules.defaultW, rules.minW, rules.maxW);
        const h = clampCommentDimension(c.h, rules.defaultH, rules.minH, rules.maxH);
        const color = COMMENT_COLORS.some((p) => p.id === c.color) ? c.color : 'blue';
        const fontSize = Object.prototype.hasOwnProperty.call(COMMENT_FONT_SIZES, c.fontSize) ? c.fontSize : 'md';
        out.push({
          id,
          x,
          y,
          w,
          h,
          title: typeof c.title === 'string' ? c.title.slice(0, 120) : '',
          body: typeof c.body === 'string' ? c.body.slice(0, 4000) : '',
          color,
          fontSize,
          zoomScale: c.zoomScale !== false,
          ...(lane ? { lane: true } : {}),
        });
      }
      return out;
    }

    /** Real-time geometric membership: nodes whose centers currently lie inside a comment box. */
    function nodesInsideComment(comment, nodes) {
      if (!comment || !Array.isArray(nodes) || !nodes.length) return [];
      const x1 = comment.x;
      const y1 = comment.y;
      const x2 = comment.x + comment.w;
      const y2 = comment.y + comment.h;
      return nodes.filter((n) => {
        if (!n || typeof n.x !== 'number' || typeof n.y !== 'number') return false;
        const cx = n.x + NODE_W / 2;
        const cy = n.y + nodeHeight(n) / 2;
        return cx >= x1 && cx <= x2 && cy >= y1 && cy <= y2;
      });
    }

    /** Compute a padded comment frame around a list of nodes. */
    function boundsForNodes(nodes, pad) {
      const list = Array.isArray(nodes) ? nodes.filter((n) => n && typeof n.x === 'number' && typeof n.y === 'number') : [];
      if (!list.length) return null;
      const padX = (pad && typeof pad.x === 'number') ? pad.x : 24;
      const padTop = (pad && typeof pad.top === 'number') ? pad.top : (COMMENT_HEADER_H + 20);
      const padBottom = (pad && typeof pad.bottom === 'number') ? pad.bottom : 24;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const n of list) {
        if (n.x < minX) minX = n.x;
        if (n.y < minY) minY = n.y;
        if (n.x + NODE_W > maxX) maxX = n.x + NODE_W;
        const ny2 = n.y + nodeHeight(n);
        if (ny2 > maxY) maxY = ny2;
      }
      return {
        x: Math.round(minX - padX),
        y: Math.round(minY - padTop),
        w: Math.max(COMMENT_MIN_W, Math.round(maxX - minX + padX * 2)),
        h: Math.max(COMMENT_MIN_H, Math.round(maxY - minY + padTop + padBottom)),
      };
    }

    /**
     * After `autoLayout` or `toggleDirection`, refit every group comment around the new positions
     * of the nodes that were geometrically inside it right before layout. Standalone notes stay put.
     */
    function refitCommentsAfterLayout(comments, prevNodes, nextNodes) {
      if (!Array.isArray(comments) || !comments.length) return [];
      const nextById = new Map((Array.isArray(nextNodes) ? nextNodes : []).map((n) => [n.id, n]));
      return comments.map((c) => {
        const inside = nodesInsideComment(c, prevNodes);
        if (!inside.length) return { ...c };
        const relocated = inside.map((n) => nextById.get(n.id)).filter(Boolean);
        const box = boundsForNodes(relocated);
        return box ? { ...c, ...box } : { ...c };
      });
    }

    /** Inverse header scale when zoomed out (`view.k < 1`) so comment titles stay readable in overview. */
    function commentHeaderScale(viewK, zoomScale) {
      if (zoomScale === false) return 1;
      const k = typeof viewK === 'number' && Number.isFinite(viewK) && viewK > 0 ? viewK : 1;
      if (k >= 1) return 1;
      return 1 / Math.max(0.38, k);
    }

    /** Compute `{ x, y, w, h }` when resizing a comment box from any edge or corner (`w`/`e`/`s`/`n`/`nw`/`ne`/`sw`/`se`). */
    function resizeCommentBox(orig, dir, dx, dy) {
      const d = String(dir || 'se');
      const rules = commentFrameSizeRules(isLaneComment(orig));
      let x = orig.x;
      let y = orig.y;
      let w = orig.w;
      let h = orig.h;
      if (d.includes('e')) {
        w = clampCommentDimension(orig.w + dx, orig.w, rules.minW, rules.maxW);
      } else if (d.includes('w')) {
        const right = orig.x + orig.w;
        w = clampCommentDimension(orig.w - dx, orig.w, rules.minW, rules.maxW);
        x = right - w;
      }
      if (d.includes('s')) {
        h = clampCommentDimension(orig.h + dy, orig.h, rules.minH, rules.maxH);
      } else if (d.includes('n')) {
        const bottom = orig.y + orig.h;
        h = clampCommentDimension(orig.h - dy, orig.h, rules.minH, rules.maxH);
        y = bottom - h;
      }
      return { x, y, w, h };
    }

    /**
     * Resolve incoming comments from `canvas_generate` (`!merge`) or `canvas_patch` (`merge`)
     * against the final laid-out/merged `finalNodes`, turning semantic `nodeIds` into exact boxes.
     */
    function mergeCommentsForDoc(existingComments, incomingComments, removeIds, finalNodes, merge, forceRefitByNodeIds) {
      const nodeById = new Map((Array.isArray(finalNodes) ? finalNodes : []).map((n) => [n.id, n]));
      let minX = 60;
      let minY = 80;
      if (Array.isArray(finalNodes) && finalNodes.length) {
        minX = Infinity;
        minY = Infinity;
        for (const n of finalNodes) {
          if (!n || typeof n.x !== 'number' || typeof n.y !== 'number') continue;
          if (n.x < minX) minX = n.x;
          if (n.y < minY) minY = n.y;
        }
        if (!Number.isFinite(minX)) { minX = 60; minY = 80; }
      }
      const noteBaseX = Math.round(minX);
      const noteBaseY = Math.round(minY - COMMENT_DEFAULT_H - 36);
      let noteIdx = 0;

      const sanitizeOne = (raw, prev, idx, usedIds) => {
        let id = typeof raw.id === 'string' && raw.id.trim()
          ? raw.id.trim().slice(0, 80)
          : (prev && prev.id ? prev.id : '');
        if (!id) {
          let seq = idx + 1;
          while (usedIds && usedIds.has('cm-' + seq)) seq += 1;
          id = 'cm-' + seq;
        }
        const lane = isLaneComment(raw) || isLaneComment(prev) || isLaneComment({ id });
        const rules = commentFrameSizeRules(lane);
        const matched = Array.isArray(raw.nodeIds) && raw.nodeIds.length
          ? raw.nodeIds.map((nid) => nodeById.get(nid)).filter(Boolean)
          : [];
        const prevMatchesSameSet = (() => {
          if (!prev || !matched.length) return false;
          const prevInside = nodesInsideComment(prev, finalNodes).map((n) => n.id);
          if (prevInside.length !== matched.length) return false;
          const prevSet = new Set(prevInside);
          return matched.every((n) => prevSet.has(n.id));
        })();
        let box = null;
        if (matched.length && (forceRefitByNodeIds || !prev || (!prevMatchesSameSet && typeof raw.x !== 'number' && typeof raw.y !== 'number'))) {
          box = boundsForNodes(matched);
        }
        let x;
        let y;
        let w;
        let h;
        if (box) {
          x = box.x;
          y = box.y;
          w = box.w;
          h = box.h;
        } else if (prev) {
          x = typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.round(raw.x) : prev.x;
          y = typeof raw.y === 'number' && Number.isFinite(raw.y) ? Math.round(raw.y) : prev.y;
          w = clampCommentDimension(raw.w, prev.w, rules.minW, rules.maxW);
          h = clampCommentDimension(raw.h, prev.h, rules.minH, rules.maxH);
        } else if (typeof raw.x === 'number' && Number.isFinite(raw.x) && typeof raw.y === 'number' && Number.isFinite(raw.y)) {
          x = Math.round(raw.x);
          y = Math.round(raw.y);
          w = clampCommentDimension(raw.w, rules.defaultW, rules.minW, rules.maxW);
          h = clampCommentDimension(raw.h, rules.defaultH, rules.minH, rules.maxH);
        } else {
          x = noteBaseX + noteIdx * (COMMENT_DEFAULT_W + 24);
          y = noteBaseY;
          w = rules.defaultW;
          h = rules.defaultH;
          noteIdx += 1;
        }
        const defaultColor = 'blue';
        const color = COMMENT_COLORS.some((p) => p.id === raw.color)
          ? raw.color
          : ((prev && prev.color) || defaultColor);
        const fontSize = Object.prototype.hasOwnProperty.call(COMMENT_FONT_SIZES, raw.fontSize)
          ? raw.fontSize
          : ((prev && prev.fontSize) || 'md');
        const zoomScale = typeof raw.zoomScale === 'boolean'
          ? raw.zoomScale
          : (prev ? prev.zoomScale !== false : true);
        return {
          id,
          x,
          y,
          w,
          h,
          title: typeof raw.title === 'string' ? raw.title.slice(0, 120) : ((prev && prev.title) || ''),
          body: typeof raw.body === 'string' ? raw.body.slice(0, 4000) : ((prev && prev.body) || ''),
          color,
          fontSize,
          zoomScale,
          ...(lane ? { lane: true } : {}),
        };
      };

      const incList = Array.isArray(incomingComments) ? incomingComments.filter((c) => c && typeof c === 'object') : [];
      if (!merge) {
        const out = [];
        const seen = new Set();
        for (let i = 0; i < incList.length && out.length < 80; i += 1) {
          const item = sanitizeOne(incList[i], null, i, seen);
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          out.push(item);
        }
        return out;
      }
      const rmSet = new Set((Array.isArray(removeIds) ? removeIds : []).filter((x) => typeof x === 'string').map((x) => x.trim().slice(0, 80)));
      const cur = (Array.isArray(existingComments) ? existingComments : [])
        .filter((c) => c && !rmSet.has(c.id))
        .map((c) => ({ ...c }));
      const idxById = new Map(cur.map((c, idx) => [c.id, idx]));
      for (let i = 0; i < incList.length; i += 1) {
        const raw = incList[i];
        const rid = typeof raw.id === 'string' ? raw.id.trim().slice(0, 80) : '';
        if (rid && rmSet.has(rid)) continue;
        if (rid && idxById.has(rid)) {
          const idx = idxById.get(rid);
          cur[idx] = sanitizeOne(raw, cur[idx], i, idxById);
        } else if (cur.length < 80) {
          const item = sanitizeOne(raw, null, i, idxById);
          idxById.set(item.id, cur.length);
          cur.push(item);
        }
      }
      return cur;
    }

    /**
     * Clamp a floating context menu inside the canvas wrap, flipping left/up when near the
     * right or bottom edge so menu items never clip off narrow sidebars.
     */
    function clampMenuPos(cx, cy, wrapW, wrapH, menuW, menuH) {
      const pad = 8;
      const sx = (cx + menuW > wrapW - pad)
        ? Math.max(pad, cx - menuW)
        : Math.max(pad, Math.min(wrapW - menuW - pad, cx));
      const sy = (cy + menuH > wrapH - pad)
        ? Math.max(pad, cy - menuH)
        : Math.max(pad, Math.min(wrapH - menuH - pad, cy));
      return { sx, sy };
    }

    /**
     * Clone all selected non-entry nodes and every internal edge connecting two cloned nodes,
     * preserving edge type and condition branch while isolating mutable array fields.
     */
    function cloneSelection(nodes, edges, selectedIds, stampOverride) {
      const selSet = new Set((selectedIds || []).filter((id) => id !== 'lead'));
      const sources = (nodes || []).filter((n) => n && selSet.has(n.id));
      if (!sources.length) return { clones: [], clonedEdges: [] };
      const stamp = stampOverride || Date.now().toString(36);
      const idMap = new Map();
      const clones = sources.map((src, idx) => {
        const { runs: _runs, ...rest } = src;
        const newId = 'n' + stamp + '_' + idx + Math.random().toString(36).slice(2, 4);
        idMap.set(src.id, newId);
        const clone = {
          ...rest,
          id: newId,
          x: (src.x || 0) + 28,
          y: (src.y || 0) + 28,
        };
        if (Array.isArray(src.refs)) clone.refs = src.refs.slice();
        if (Array.isArray(src.branches)) clone.branches = src.branches.map((b) => ({ ...b }));
        return clone;
      });
      const clonedEdges = [];
      let edgeIdx = 0;
      for (const e of edges || []) {
        if (!e || !idMap.has(e.from) || !idMap.has(e.to)) continue;
        const nextEdge = {
          ...e,
          id: 'e' + stamp + '_' + (edgeIdx++) + Math.random().toString(36).slice(2, 4),
          from: idMap.get(e.from),
          to: idMap.get(e.to),
        };
        clonedEdges.push(nextEdge);
      }
      return { clones, clonedEdges };
    }

    /** Compute the next node selection when clicking `id` (Shift/Ctrl toggles membership). */
    function nextSelectionOnNodeClick(selectedIds, id, additive) {
      const cur = Array.isArray(selectedIds) ? selectedIds : [];
      if (additive) {
        if (cur.includes(id)) return { next: cur.filter((x) => x !== id), toggledOff: true };
        return { next: cur.concat([id]), toggledOff: false };
      }
      return { next: cur.includes(id) ? cur : [id], toggledOff: false };
    }
