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

    /** Central panel listing every task that is queued or starting, across workspaces. */
    function WfQueuePanel() {
      const en = useWfPanelLang() === 'en';
      useEffect(() => { ensureStyles(); }, []);
      const jobs = useWfJobs();
      const sessionsSnap = useWfSessionsList();
      const wsSnap = useWfWorkspaces();
      const queued = wfQueuedJobs(jobs);
      const workspaceLabel = (id) => {
        const ws = (wsSnap.items || []).find((w) => w && w.workspaceId === id);
        return ws ? wfWorkspaceLabel(ws) : '';
      };
      const openTask = (job) => {
        const target = job.sessionId || job.sourceSessionId || job.inheritSessionId;
        if (target) { wfOpenSessionWithView(target, 'board', job.workspaceId); return; }
        wfNotify(en ? 'This task has no session yet.' : '这个任务还没有可打开的会话。');
      };
      return h('div', {
        style: { height: '100%', overflow: 'auto', padding: '16px', boxSizing: 'border-box', color: C.text, background: C.base },
      },
        h('div', { style: { ...WF_UI.title, marginBottom: '4px' } }, en ? 'Queued tasks' : '排队中的任务'),
        h('div', { style: { ...WF_UI.hint, marginTop: 0, marginBottom: '14px' } },
          en ? 'Tasks waiting to start or starting, across all workspaces. Click one to open its task board.'
            : '所有工作区里正在等待或正在启动的任务。点一条打开它的任务板。'),
        h('div', {
          className: 'dsh-wc-queue-list',
          style: { paddingTop: queued.length ? '10px' : 0 },
        }, queued.length
          ? queued.map((job) => {
            const status = job.status === 'launching' ? (en ? 'STARTING' : '启动中') : (en ? 'WAITING' : '等待中');
            return h('button', {
              key: job.id, type: 'button', style: WF_UI.row,
              title: wfJobPromptText(job, en),
              onClick: () => openTask(job),
            },
              h('span', { style: WF_UI.jobSeq }, wfJobSeq(job)),
              h('span', { style: { ...WF_UI.badgeOn, flex: '0 0 auto' } }, status),
              h('span', { style: WF_UI.rowTitle }, wfJobPromptShort(wfJobPromptText(job, en), 48)),
              h('span', { style: WF_UI.rowMeta },
                [workspaceLabel(job.workspaceId), wfJobSessionLabel(job, queued, sessionsSnap, en),
                  wfJobRelationLabel(job, queued, sessionsSnap, en)].filter(Boolean).join(' · ')),
            );
          })
          : h('div', { style: WF_UI.empty }, en ? 'Nothing queued right now.' : '当前没有排队中的任务。')),
      );
    }
