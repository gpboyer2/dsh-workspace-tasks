    // === SECTION: workspace-queue-nav — left sidebar queued entry with a live count ===

    /** Glyph for the left sidebar queue panel: a short list with a running dot. */
    function WfQueueIcon({ size, active }) {
      const s = Number(size) || 16;
      return h('svg', {
        width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
        h('path', { d: 'M4 6.5h13M4 12h9M4 17.5h6' }),
        h('circle', { cx: 18.5, cy: 16.5, r: 2.6, fill: active ? 'currentColor' : 'none' }),
      );
    }

    /** Live count in the sidebar row's trailing slot; hidden when nothing is queued. */
    function WfQueueCount({ wide }) {
      const jobs = useWfJobs();
      const count = wfQueuedJobs(jobs).length;
      if (!count) return null;
      const text = wfCountBadgeText(count);
      return h('span', {
        title: pick('排队中的任务数', 'Queued tasks'),
        style: wide
          ? { color: 'var(--dsw-alias-label-tertiary)', fontSize: '12px', fontVariantNumeric: 'tabular-nums' }
          : {
            display: 'inline-block', minWidth: '14px', padding: '0 3px', borderRadius: '999px',
            background: 'var(--dsw-alias-state-business-primary)', color: 'var(--dsw-alias-label-primary-foreground)',
            fontSize: '10px', lineHeight: '14px', textAlign: 'center', fontVariantNumeric: 'tabular-nums',
          },
      }, text);
    }

    /** Sidebar-foot button beside the schedules entry; shows the live count and opens the queue panel. */
    function WfQueueFooterAction({ wide }) {
      const jobs = useWfJobs();
      const count = wfQueuedJobs(jobs).length;
      const en = useWfPanelLang() === 'en';
      useEffect(() => { ensureStyles(); }, []);
      const rootRef = useRef(null);
      // 给宿主页脚容器标记共用列表 class。
      useEffect(() => {
        const root = rootRef.current;
        if (!root || root.parentElement === null || typeof getComputedStyle !== 'function') return undefined;
        let host = root.parentElement;
        for (let i = 0; host && i < 6; i += 1, host = host.parentElement) {
          const cs = getComputedStyle(host);
          if (cs.display === 'contents') continue;
          break;
        }
        if (!host || !host.classList) return undefined;
        host.classList.add('dsh-wc-footer-list');
        return () => { try { host.classList.remove('dsh-wc-footer-list'); } catch (_e) { /* ignore */ } };
      }, [wide]);
      const open = () => {
        let layout = null;
        try { layout = hostCtx && hostCtx.get ? hostCtx.get('layout') : null; } catch (_e) { layout = null; }
        if (layout && typeof layout.selectPanel === 'function') layout.selectPanel(WF_QUEUE_PANEL_ID);
      };
      const label = en ? 'Queued' : '排队中';
      const title = count
        ? (en ? 'Queued tasks (' + count + ')' : '排队任务（' + count + '）')
        : (en ? 'Queued tasks' : '排队任务');
      const hasCount = count > 0;
      const countText = wfCountBadgeText(count);
      // Collapsed rail: the same 36px icon button the host uses for its rail entries.
      if (wide === false) {
        return h('div', {
          ref: rootRef, className: 'dsh-wc-queue-footer-rail',
          style: { display: 'flex', justifyContent: 'center', alignItems: 'center', position: 'relative', width: '100%', height: 50 },
        },
          h('button', {
            type: 'button', className: 'dsh-wc-queue-entry', onClick: open, title, 'aria-label': title,
            style: {
              position: 'relative', width: 36, height: 36, boxSizing: 'border-box', padding: 0,
              border: 'none', borderRadius: 10, background: 'transparent',
              color: 'var(--dsw-alias-label-primary)', cursor: 'pointer',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            },
          },
            h(WfQueueIcon, { size: 16 }),
            hasCount ? h('span', {
              style: {
                position: 'absolute', top: 1, right: 1, minWidth: 14, height: 14,
                padding: '0 3px', boxSizing: 'border-box', borderRadius: 999,
                background: '#3b82f6', color: '#fff', fontSize: 9, fontWeight: 700,
                lineHeight: '14px', textAlign: 'center',
              },
            }, countText) : null,
          ),
        );
      }
      return h('div', {
        ref: rootRef,
        className: 'dsh-wc-queue-footer-wide',
        // 本插件入口的紧凑行样式。
        style: {
          flex: '0 0 100%', minWidth: 0, display: 'flex', alignItems: 'center',
          height: 32, marginTop: -8, position: 'relative',
        },
      },
        h('button', {
          type: 'button', className: 'dsh-wc-queue-entry', onClick: open, title, 'aria-label': title,
          style: {
            width: 'calc(100% + 4px)', margin: '0 -2px', minWidth: 0, height: 32,
            boxSizing: 'border-box', color: 'var(--dsw-alias-label-primary)', cursor: 'pointer',
            background: 'transparent', border: 'none', borderRadius: 12,
            display: 'inline-flex', alignItems: 'center', gap: 8,
            padding: '0 10px 0 8px', fontFamily: 'inherit', fontSize: 14, overflow: 'hidden',
          },
        },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', flex: 'none' } },
            h(WfQueueIcon, { size: 16 })),
          h('span', { style: { textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, overflow: 'hidden' } }, label),
          hasCount ? h('span', {
            style: {
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              minWidth: 16, height: 16, padding: '0 4px', borderRadius: 999,
              background: '#3b82f6', color: '#fff', fontSize: 10, fontWeight: 700,
              fontVariantNumeric: 'tabular-nums', flex: 'none', marginLeft: 'auto',
            },
          }, countText) : null,
        ),
      );
    }

    /** One task/session node drawn inside the shared workflow canvas. */
    function WfQueueCanvasNode({ node, lang, jobs, sessionsSnap, workspaceLabel, onOpenJob, onOpenSession, onChainJob }) {
      const view = wfQueueNodeView(node, { lang, jobs, sessionsSnap });
      const { isSession, job, sessionId, missing, masked, deleted, statusColor, hasActions, title, statusLabel, relation, prompt } = view;
      const stop = (ev) => { if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation(); };
      const open = () => {
        if (isSession) onOpenSession(node);
        else onOpenJob(job);
      };
      return h('div', {
        'data-wf-flow-node': node.key, className: 'dsh-wc-flow-node', title: prompt,
        style: {
          ...S.node,
          left: node.x + WORLD_PAD, top: node.y + WORLD_PAD,
          cursor: deleted ? 'default' : 'pointer', userSelect: 'none',
          border: masked ? '1px dashed ' + C.dim : '1px solid ' + C.border,
          opacity: masked ? 0.78 : 1,
        },
        onMouseDown: stop,
        onClick: (ev) => { stop(ev); if (!deleted) open(); },
        onMouseEnter: (e) => { if (!deleted) e.currentTarget.style.borderColor = C.accent; },
        onMouseLeave: (e) => { e.currentTarget.style.borderColor = masked ? C.dim : C.border; },
      },
        h('div', { style: S.nodeChromeClip },
          h('div', { style: { ...S.topBar, background: statusColor } }),
          h('div', { style: S.nodeHeader }),
        ),
        h('div', { style: S.bandDivider }),
        h('div', { style: { ...S.titleReadonly, right: '10px' } }, title),
        h('div', {
          style: {
            position: 'absolute', left: 10, right: 10, top: 38, zIndex: 2,
            display: 'flex', alignItems: 'center', gap: '6px',
          },
        },
          h('span', {
            className: isSession || deleted ? undefined : wfJobStatusClassName(job.status),
            style: { fontSize: '10px', fontWeight: 600, color: statusColor, whiteSpace: 'nowrap' },
          }, statusLabel),
          workspaceLabel
            ? h('span', { style: { fontSize: '9px', color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginLeft: 'auto' } }, workspaceLabel)
            : null,
        ),
        h('div', {
          style: {
            position: 'absolute', left: 10, right: 10, top: 58, height: hasActions ? '100px' : '108px', zIndex: 2,
            fontSize: '11px', lineHeight: '16px', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            overflow: 'hidden', color: missing ? C.dim : C.text,
          },
        }, prompt),
        h('div', {
          style: {
            position: 'absolute', left: 10, right: 10, top: hasActions ? 164 : 180, zIndex: 2, fontSize: '9px',
            lineHeight: '14px', color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
          },
        }, isSession ? sessionId : relation),
        !hasActions && job && job.error
          ? h('div', {
            style: {
              position: 'absolute', left: 10, right: 10, top: 198, zIndex: 2, fontSize: '9px',
              lineHeight: '12px', color: '#e5534b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, job.error)
          : null,
        hasActions
          ? h('div', {
            style: {
              position: 'absolute', left: 9, right: 9, bottom: 6, zIndex: 3,
              display: 'flex', flexWrap: 'wrap', gap: '4px',
            },
            onMouseDown: stop,
            onClick: stop,
          }, h(WfJobChainActions, { job, lang, onChain: onChainJob, stopPropagation: true }))
          : null,
        masked
          ? h('div', {
            className: 'dsh-wc-flow-mask',
            style: {
              position: 'absolute', inset: 0, zIndex: 4, pointerEvents: 'none', borderRadius: '10px',
              background: deleted
                ? 'repeating-linear-gradient(135deg, rgba(128,128,128,0.10) 0 6px, rgba(128,128,128,0.26) 6px 12px)'
                : 'repeating-linear-gradient(135deg, rgba(128,128,128,0.05) 0 6px, rgba(128,128,128,0.15) 6px 12px)',
            },
          })
          : null,
      );
    }

    /** Central panel showing queued tasks on the same canvas used by the workflow graph. */
    function WfQueuePanel() {
      const en = useWfPanelLang() === 'en';
      useEffect(() => { ensureStyles(); }, []);
      const jobs = useWfJobs();
      const tombstones = useWfJobTombstones();
      const sessionsSnap = useWfSessionsList();
      const wsSnap = useWfWorkspaces();
      const [filter, setFilter] = useState('active');
      const queued = wfQueuedJobs(jobs);
      const archivedIds = new Set(Array.isArray(wsSnap.archivedSessionIds) ? wsSnap.archivedSessionIds : []);
      const jobCounts = wfArchiveCounts(jobs, (job) => wfJobIsArchived(job, archivedIds));
      const matchFilter = (job) => wfArchiveFilterMatches(filter, wfJobIsArchived(job, archivedIds));
      const workspaceLabel = (id) => {
        const ws = wfFindWorkspaceById(wsSnap, id);
        return ws ? wfWorkspaceLabel(ws) : '';
      };
      const flow = wfQueueFlowLayout(wfQueueFlowGraph(
        wfSortJobsNewestFirst(jobs.filter(matchFilter)),
        sessionsSnap, wsSnap, tombstones.filter(matchFilter),
      ), {
        workspaceOrder: (wsSnap.items || []).map((w) => w && w.workspaceId),
        workspaceLabel,
        unknownLabel: en ? 'Unassigned' : '未归属',
      });
      const labelJobs = wfJobsWithTombstones(jobs, tombstones);
      const version = JSON.stringify(flow);
      const openTask = (job) => {
        const target = wfJobAnchorSession(job, jobs, sessionsSnap, wsSnap);
        if (target) {
          wfOpenSessionWithView(target, 'board', job.workspaceId, job.status === 'waiting' ? { editJobId: job.id } : undefined);
          return;
        }
        wfNotify(en ? 'This task has no session yet.' : '这个任务还没有可打开的会话。');
      };
      const chainJob = (job, kind) => {
        const seed = wfJobChainSeed(job, kind, job.workspaceId, Date.now());
        if (!seed) return;
        const target = wfJobAnchorSession(job, jobs, sessionsSnap, wsSnap);
        if (!target) {
          wfNotify(en ? 'This task has no session to open yet.' : '这个任务还没有可定位的会话。');
          return;
        }
        wfOpenSessionWithView(target, 'board', job.workspaceId, { seed });
      };
      const openSession = (node) => {
        const sessionId = String(node.sessionId || '');
        const summary = sessionsSnap.byId ? sessionsSnap.byId[sessionId] : null;
        if (!summary) {
          wfNotify(en ? 'That session no longer exists.' : '这个会话已不存在。');
          return;
        }
        const ws = wfFindWorkspaceForSession(wsSnap, sessionId, summary);
        wfOpenSessionWithView(sessionId, 'board', ws ? ws.workspaceId : '');
      };
      const flowView = flow.nodes.length ? {
        nodes: flow.nodes, edges: flow.edges, comments: flow.comments, version, arrows: true,
        renderNode: (node) => h(WfQueueCanvasNode, {
          key: node.key, node, lang: en ? 'en' : 'zh', jobs: labelJobs, sessionsSnap,
          workspaceLabel: workspaceLabel(node.workspaceId),
          onOpenJob: openTask, onOpenSession: openSession, onChainJob: chainJob,
        }),
      } : null;
      return h('div', {
        style: {
          height: '100%', overflow: 'hidden', padding: '16px', boxSizing: 'border-box',
          color: C.text, background: C.base, display: 'flex', flexDirection: 'column',
        },
      },
        h('div', {
          style: {
            display: 'flex', alignItems: 'baseline', justifyContent: 'space-between',
            gap: '8px', marginBottom: '4px',
          },
        },
          h('div', { style: WF_UI.title }, en ? 'Session task flow' : '会话任务流程'),
          h('span', { style: { fontSize: '10px', color: C.dim, whiteSpace: 'nowrap' } },
            (en ? queued.length + ' queued · ' : '排队中 ' + queued.length + ' · ')
            + (en ? jobs.length + ' total' : '共 ' + jobs.length + ' 个任务')),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px', marginBottom: '8px' } },
          h(WfArchiveTabs, {
            filter, onChange: setFilter, lang: en ? 'en' : 'zh',
            counts: jobCounts,
            noun: en ? 'tasks' : '任务',
          }),
          h('span', { style: { fontSize: '10px', color: C.dim } }, en ? 'archived hidden by default' : '默认隐藏已归档'),
        ),
        h('div', { style: { ...WF_UI.hint, marginTop: 0, marginBottom: '14px' } },
          en
            ? 'Inside each chain, newer tasks sit above older ones, and arrows point from a prerequisite to the task that follows it. Each workspace is a lane; independent chains sit side by side at the same level, with branches side by side inside a chain. Pan sideways for other workspaces. Click a task to locate its board, or a session to open it; waiting task nodes carry their actions.'
            : '同一条链内，最新的任务在最上、越早的越靠下；箭头从前置任务指向后续任务。每个工作区一列，同一工作区的多条独立流程并排在同一等级，链内分叉也并排。横向平移可看到其他工作区。点任务定位到对应任务板，点会话进入该会话；等待中的任务节点还带有操作按钮。'),
        flowView
          ? h('div', {
            style: {
              flex: '1 1 auto', minHeight: 0, position: 'relative', overflow: 'hidden',
              border: '1px solid ' + C.border, borderRadius: '12px',
              background: C.base,
            },
          }, h(CanvasBoundary, null, h(WorkflowCanvas, { sessionId: '', flowView })))
          : h('div', { style: WF_UI.empty },
            en
              ? (filter === 'archived' ? 'No archived tasks.' : 'No session tasks yet.')
              : (filter === 'archived' ? '没有已归档任务。' : '还没有会话任务。')),
      );
    }
