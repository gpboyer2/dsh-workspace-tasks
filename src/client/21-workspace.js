    // === SECTION: workspace-shell — workspace cards, session list, session jobs, advanced canvas ===
    // The Workflow tab's main flow is now session-oriented: a task runs in a new
    // session or continues an existing one, and tasks are either independent
    // (parallel) or wait for a session (serial). The old canvas is
    // kept, unchanged, behind an explicit "Advanced canvas" entry.

    // ---------- small shared UI pieces ----------
    const WF_UI = {
      page: { height: '100%', overflow: 'auto', padding: '10px 10px 16px', boxSizing: 'border-box', color: C.text, fontSize: '12px' },
      header: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px', marginBottom: '10px' },
      title: { fontSize: '14px', fontWeight: 600, lineHeight: '20px' },
      subtitle: { fontSize: '11px', color: C.dim, marginTop: '2px', lineHeight: '16px' },
      btn: { ...S.btn },
      smallBtn: { ...S.btn, padding: '2px 7px', fontSize: '10px', lineHeight: '15px' },
      card: {
        display: 'block', boxSizing: 'border-box', padding: '10px',
        border: '1px solid ' + C.border, borderRadius: '10px', background: C.elevated,
        cursor: 'pointer', textAlign: 'left', alignSelf: 'start',
      },
      cardTitle: { fontSize: '12px', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      cardPath: { fontSize: '10px', color: C.dim, marginTop: '3px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      cardMeta: { fontSize: '10px', color: C.dim, marginTop: '8px', display: 'flex', alignItems: 'center', gap: '7px' },
      seg: { display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '2px', borderRadius: '8px', background: C.raised },
      segBtn: { padding: '3px 7px', borderRadius: '6px', border: 'none', background: 'transparent', color: C.dim, fontSize: '10px', cursor: 'pointer' },
      segBtnOn: { padding: '3px 7px', borderRadius: '6px', border: 'none', background: C.elevated, color: C.text, fontSize: '10px', fontWeight: 600, cursor: 'pointer' },
      row: {
        display: 'flex', alignItems: 'center', gap: '8px', width: '100%', boxSizing: 'border-box', textAlign: 'left',
        padding: '8px 9px', marginBottom: '5px', border: '1px solid ' + C.border, borderRadius: '8px',
        background: C.elevated, color: C.text, cursor: 'pointer', fontSize: '12px',
      },
      rowTitle: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      rowMeta: { flex: '0 0 auto', fontSize: '10px', color: C.dim },
      badge: { fontSize: '9px', padding: '1px 5px', borderRadius: '999px', border: '1px solid ' + C.border, color: C.dim, whiteSpace: 'nowrap' },
      badgeOn: { fontSize: '9px', padding: '1px 5px', borderRadius: '999px', border: '1px solid ' + C.accent, color: C.accent, whiteSpace: 'nowrap' },
      section: { marginTop: '12px', borderTop: '1px solid ' + C.border, paddingTop: '10px' },
      sectionTitle: { fontSize: '11px', fontWeight: 600, marginBottom: '6px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      composer: { border: '1px solid ' + C.border, borderRadius: '10px', padding: '10px', background: C.raised, marginBottom: '10px' },
      composerTitle: { fontSize: '12px', fontWeight: 600, marginBottom: '3px' },
      jobCard: { padding: '9px 10px', border: '1px solid ' + C.border, borderRadius: '9px', marginBottom: '6px', background: C.elevated },
      jobHead: { display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' },
      jobSeq: { fontSize: '10px', color: C.accent, fontWeight: 600, flex: '0 0 auto' },
      jobStatus: { fontSize: '9px', fontWeight: 600, whiteSpace: 'nowrap', flex: '0 0 auto' },
      jobPrompt: { fontSize: '11px', lineHeight: '17px', wordBreak: 'break-word', whiteSpace: 'pre-wrap', flex: '1 1 auto', minWidth: 0 },
      jobMeta: { fontSize: '10px', color: C.dim, lineHeight: '15px', marginTop: '3px' },
      empty: { padding: '14px 10px', border: '1px dashed ' + C.border, borderRadius: '8px', color: C.dim, fontSize: '11px', lineHeight: '17px', textAlign: 'center' },
      backdrop: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.35)', zIndex: 9000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '12px', boxSizing: 'border-box' },
      label: { display: 'block', fontSize: '11px', color: C.dim, margin: '9px 0 4px' },
      input: { width: '100%', boxSizing: 'border-box', padding: '7px 8px', borderRadius: '7px', border: '1px solid ' + C.border, background: C.base, color: C.text, fontSize: '12px', lineHeight: '18px', fontFamily: 'inherit' },
      textarea: { width: '100%', boxSizing: 'border-box', minHeight: '144px', resize: 'vertical', padding: '7px 8px', borderRadius: '7px', border: '1px solid ' + C.border, background: C.base, color: C.text, fontSize: '12px', lineHeight: '18px', fontFamily: 'inherit' },
      attachRail: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', marginTop: '6px' },
      attachChip: { display: 'flex', alignItems: 'center', gap: '5px', maxWidth: '100%', boxSizing: 'border-box', padding: '4px 5px', border: '1px solid ' + C.border, borderRadius: '8px', background: C.elevated, fontSize: '10px' },
      attachThumb: { width: '36px', height: '36px', display: 'block', objectFit: 'cover', flex: '0 0 auto', borderRadius: '6px', background: C.base },
      attachIcon: { width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto', borderRadius: '6px', border: '1px solid ' + C.border, background: C.base, color: C.dim, fontSize: '9px' },
      attachName: { maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      attachSize: { color: C.dim, fontSize: '9px', whiteSpace: 'nowrap' },
      attachRemove: { border: 'none', background: 'transparent', color: C.dim, cursor: 'pointer', fontSize: '14px', lineHeight: '1', padding: '2px 3px' },
      radioRow: { display: 'flex', alignItems: 'flex-start', gap: '6px', margin: '5px 0', lineHeight: '17px' },
      hint: { fontSize: '10px', color: C.dim, lineHeight: '15px', marginTop: '5px' },
      toast: { position: 'fixed', left: '50%', bottom: '18px', transform: 'translateX(-50%)', zIndex: 9500, padding: '7px 12px', borderRadius: '999px', background: C.elevated, border: '1px solid ' + C.border, color: C.text, fontSize: '11px', boxShadow: '0 6px 20px rgba(0,0,0,0.35)', maxWidth: '88vw', textAlign: 'center' },
      bar: { display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 8px', borderBottom: '1px solid ' + C.border, flex: '0 0 auto', background: C.base, minHeight: '32px', boxSizing: 'border-box' },
      barTitle: { fontSize: '11px', color: C.dim, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 auto', minWidth: 0 },
    };

    function WfToast() {
      const notice = useWfNotice();
      if (!notice || !notice.text) return null;
      return h('div', { style: WF_UI.toast, role: 'status' }, notice.text);
    }

    function WfWorkspaceCard({ workspace, sessionsSnap, archivedIds, lang, onOpen }) {
      const en = lang === 'en';
      const all = wfWorkspaceSessions(workspace, sessionsSnap, 'all', archivedIds);
      const active = all.filter((s) => !s.archived);
      const running = active.filter((s) => s.running).length;
      const label = wfWorkspaceLabel(workspace);
      return h('button', {
        type: 'button', style: WF_UI.card, title: workspace.path || label,
        onMouseEnter: (e) => { e.currentTarget.style.borderColor = C.accent; },
        onMouseLeave: (e) => { e.currentTarget.style.borderColor = C.border; },
        onClick: () => onOpen(workspace),
      },
        h('div', { style: WF_UI.cardTitle }, '▸ ' + label),
        h('div', { style: WF_UI.cardPath }, workspace.path || ''),
        h('div', { style: WF_UI.cardMeta },
          h('span', null, (en ? active.length + ' sessions' : active.length + ' 个会话')),
          h('span', { style: { opacity: 0.6 } }, '·'),
          h('span', { style: { color: running > 0 ? C.accent : C.dim } },
            running > 0 ? (en ? running + ' running' : running + ' 个运行中') : (en ? 'idle' : '空闲')),
        ),
      );
    }

    function WfWorkspaceHome({ lang, onOpenWorkspace }) {
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const items = Array.isArray(wsSnap.items) ? wsSnap.items : [];
      const unavailable = wsSnap.state === 'error';
      const loading = !items.length && !unavailable;
      const refresh = () => {
        const sessions = wfGetSessionsSvc();
        if (sessions && typeof sessions.refresh === 'function') { try { sessions.refresh(); } catch (_e) { /* ignore */ } }
      };
      return h('div', { style: WF_UI.page },
        h('div', { style: WF_UI.header },
          h('div', null,
            h('div', { style: WF_UI.title }, en ? 'Workspaces' : '工作区'),
            h('div', { style: WF_UI.subtitle }, en ? 'Pick a workspace to open sessions or run a task' : '选一个工作区，进入会话，或在它下面执行任务'),
          ),
          h('button', { type: 'button', style: WF_UI.smallBtn, onClick: refresh, title: en ? 'Refresh workspaces and sessions' : '刷新工作区与会话' },
            en ? '↻ Refresh' : '↻ 刷新'),
        ),
        unavailable
          ? h('div', { style: WF_UI.empty }, en ? 'Workspace service is unavailable in this DSH build.' : '当前 DSH 没有可用的工作区服务。')
          : loading
            ? h('div', { style: WF_UI.empty }, en ? 'Loading workspaces…' : '正在加载工作区…')
            : !items.length
              ? h('div', { style: WF_UI.empty }, en ? 'No workspaces yet. Add one in DSH first.' : '还没有工作区。先在 DSH 里添加一个工作区。')
              : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))', gap: '8px', marginTop: '4px' } },
                items.map((ws) => h(WfWorkspaceCard, {
                  key: ws.workspaceId,
                  workspace: ws,
                  sessionsSnap,
                  archivedIds: wsSnap.archivedSessionIds,
                  lang,
                  onOpen: onOpenWorkspace,
                })),
              ),
      );
    }

    function WfSessionRow({ session, lang, onOpenBoard, onOpenCanvas }) {
      const en = lang === 'en';
      const title = wfSessionLabel(session);
      return h('div', { style: { display: 'flex', alignItems: 'stretch', gap: '5px', marginBottom: '5px' } },
        h('button', {
          type: 'button',
          style: { ...WF_UI.row, flex: '1 1 auto', marginBottom: 0, minWidth: 0 },
          title: wfFormatWhen(session.updatedAt),
          onMouseEnter: (e) => { e.currentTarget.style.borderColor = C.accent; },
          onMouseLeave: (e) => { e.currentTarget.style.borderColor = C.border; },
          onClick: () => onOpenBoard(session),
        },
          h('span', { style: { flex: '0 0 auto', color: session.archived ? C.dim : C.accent } }, session.archived ? '▣' : '▸'),
          h('span', { style: WF_UI.rowTitle }, title),
          session.running ? h('span', { style: WF_UI.badgeOn }, en ? 'running' : '运行中') : null,
          session.archived ? h('span', { style: WF_UI.badge }, en ? 'archived' : '已归档') : null,
          h('span', { style: WF_UI.rowMeta }, wfFormatWhen(session.updatedAt)),
        ),
        h('button', {
          type: 'button', style: { ...WF_UI.smallBtn, flex: '0 0 auto', alignSelf: 'center' },
          title: en ? 'Advanced canvas (the original workflow graph)' : '高级画布（原工作流图）',
          onClick: (e) => { e.stopPropagation(); onOpenCanvas(session); },
        }, en ? 'Canvas' : '画布'),
      );
    }

    /** Chain actions shared by waiting task rows and cards. */
    function WfJobChainActions({ job, lang, onChain, stopPropagation }) {
      const en = lang === 'en';
      const chain = (kind) => (ev) => {
        if (stopPropagation && ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
        if (typeof onChain === 'function') onChain(job, kind);
      };
      return h(React.Fragment, null,
        h('button', {
          type: 'button', style: WF_UI.smallBtn,
          title: en ? 'Create a new session task that starts after this task finishes' : '新建一条等这个任务结束后再开始的新会话任务',
          onClick: chain('afterTask'),
        }, en ? 'New task after it' : '接在后面新建'),
        h('button', {
          type: 'button', style: WF_UI.smallBtn,
          title: en ? 'Queue a task in the session this task will create' : '等这个任务启动后，在它创建的会话里接着排队执行',
          onClick: chain('inherit'),
        }, en ? 'Queue in its session' : '在它的会话中排队'),
      );
    }

    function WfWaitingJobRow({ job, jobs, sessionsSnap, lang, onOpen, onChain }) {
      const en = lang === 'en';
      const promptText = wfJobPromptText(job, en);
      const relationLabel = wfJobRelationLabel(job, jobs, sessionsSnap, en);
      return h('div', {
        role: 'button', tabIndex: 0,
        style: { ...WF_UI.row, flexDirection: 'column', alignItems: 'stretch', gap: '5px', cursor: 'pointer' },
        title: (en ? 'Click to edit this waiting task · ' : '点击编辑这个等待任务 · ') + relationLabel,
        onClick: onOpen,
        onKeyDown: (ev) => {
          if (wfIsComposingEvent(ev)) return;
          if (ev.target !== ev.currentTarget) return;
          if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onOpen(); }
        },
        onMouseEnter: (e) => { e.currentTarget.style.borderColor = C.accent; },
        onMouseLeave: (e) => { e.currentTarget.style.borderColor = C.border; },
      },
        h('div', {
          style: { display: 'flex', alignItems: 'center', gap: '8px', width: '100%' },
        },
          h('span', { style: { flex: '0 0 auto', color: C.accent } }, '◷'),
          h('span', { style: WF_UI.rowTitle }, (en ? 'Task ' : '任务 ') + wfJobSeq(job) + ' · ' + wfJobPromptShort(promptText, 32)),
          h('span', { style: WF_UI.badgeOn }, en ? 'waiting' : '等待中'),
        ),
        h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } },
          h(WfJobChainActions, { job, lang, onChain, stopPropagation: true }),
        ),
      );
    }

    function WfHeaderEntry({ sessionId }) {
      const lang = useWfPanelLang();
      const en = lang === 'en';
      const [hover, setHover] = useState(false);
      const [focus, setFocus] = useState(false);
      if (!sessionId) return null;
      const active = hover || focus;
      const label = en ? 'Open or close session tasks' : '打开或关闭会话任务';
      return h('button', {
        type: 'button',
        title: label,
        'aria-label': label,
        onClick: () => wfOpenWorkflowForSession(sessionId),
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
        onFocus: () => setFocus(true),
        onBlur: () => setFocus(false),
        style: {
          display: 'inline-flex', flex: 'none', alignItems: 'center', justifyContent: 'center',
          width: '28px', height: '28px', padding: 0, border: 0, borderRadius: '28px',
          background: active ? 'var(--dsw-alias-interactive-bg-hover)' : 'transparent',
          color: active ? 'var(--dsw-alias-label-secondary)' : 'var(--dsw-alias-label-tertiary)',
          cursor: 'pointer',
        },
      }, h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true,
        style: { display: 'block', flex: 'none' },
      },
        h('circle', { cx: 4, cy: 4, r: 1.8, fill: 'currentColor' }),
        h('circle', { cx: 12, cy: 4, r: 1.8, fill: 'currentColor' }),
        h('circle', { cx: 8, cy: 12, r: 1.8, fill: 'currentColor' }),
        h('path', { d: 'M5.9 4h4.2M5 5.7l2.1 4.5M11 5.7 8.9 10.2', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      ));
    }

    function WfWorkspaceSessions({ workspaceId, lang, onBack, onOpenSessionBoard, onOpenSessionCanvas, onOpenBoard, onOpenWaitingJob, onChainJob }) {
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const jobs = useWfJobs();
      const [filter, setFilter] = useState('active');
      const workspace = (wsSnap.items || []).find((w) => w && w.workspaceId === workspaceId) || null;
      if (!workspace) {
        return h('div', { style: WF_UI.page },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
            h('button', { type: 'button', style: WF_UI.smallBtn, onClick: onBack }, en ? '← Workspaces' : '← 工作区'),
          ),
          h('div', { style: WF_UI.empty }, en ? 'This workspace is no longer available.' : '这个工作区已不存在。'),
        );
      }
      const allSessions = wfWorkspaceSessions(workspace, sessionsSnap, 'all', wsSnap.archivedSessionIds);
      const activeCount = allSessions.filter((s) => !s.archived).length;
      const archivedCount = allSessions.filter((s) => s.archived).length;
      const sessions = filter === 'active'
        ? allSessions.filter((s) => !s.archived)
        : (filter === 'archived' ? allSessions.filter((s) => s.archived) : allSessions);
      const wsJobs = jobs.filter((j) => j && j.workspaceId === workspaceId);
      const activeJobs = wsJobs.filter((j) => j.status === 'waiting' || j.status === 'launching').length;
      const waitingJobs = filter === 'archived'
        ? []
        : wfSortJobsNewestFirst(wsJobs.filter((j) => j && j.status === 'waiting'));
      const seg = (key, label, count) => h('button', {
        type: 'button', style: filter === key ? WF_UI.segBtnOn : WF_UI.segBtn,
        onClick: () => setFilter(key),
      }, label + (count !== undefined ? ' ' + count : ''));
      return h('div', { style: WF_UI.page },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
          h('button', { type: 'button', style: WF_UI.smallBtn, onClick: onBack }, en ? '← Workspaces' : '← 工作区'),
        ),
        h('div', { style: WF_UI.header },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: WF_UI.title }, wfWorkspaceLabel(workspace)),
            h('div', { style: WF_UI.cardPath, title: workspace.path }, workspace.path || ''),
          ),
          h('div', { style: { display: 'flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' } },
            h('button', {
              type: 'button', style: { ...WF_UI.smallBtn, borderColor: C.accent, color: C.accent },
              onClick: () => onOpenBoard(workspace),
            }, wsJobs.length
              ? ((en ? 'Session tasks · ' : '会话任务 · ') + wsJobs.length + (activeJobs ? (en ? ' (' + activeJobs + ' waiting)' : '（' + activeJobs + ' 待启动）') : ''))
              : (en ? '+ New task' : '＋ 新建任务')),
          ),
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '4px' } },
          h('div', { style: WF_UI.seg },
            seg('active', en ? 'Active' : '未归档', activeCount),
            seg('all', en ? 'All' : '全部会话', allSessions.length),
            seg('archived', en ? 'Archived' : '已归档', archivedCount),
          ),
          h('span', { style: { fontSize: '10px', color: C.dim } }, en ? 'archived hidden by default' : '默认隐藏已归档'),
        ),
        waitingJobs.length ? h('div', { style: { marginTop: '9px' } },
          h('div', { style: WF_UI.sectionTitle },
            (en ? 'Waiting tasks' : '等待中的任务') + ' · ' + waitingJobs.length,
          ),
          waitingJobs.map((job) => h(WfWaitingJobRow, {
            key: job.id, job, jobs: wsJobs, sessionsSnap, lang,
            onOpen: () => { if (typeof onOpenWaitingJob === 'function') onOpenWaitingJob(workspace, job.id); },
            onChain: (target, kind) => { if (typeof onChainJob === 'function') onChainJob(target, kind); },
          })),
        ) : null,
        h('div', { style: { marginTop: '9px' } },
          sessions.length
            ? sessions.map((s) => h(WfSessionRow, {
              key: s.id, session: s, lang,
              onOpenBoard: (session) => onOpenSessionBoard(session, workspace.workspaceId),
              onOpenCanvas: (session) => onOpenSessionCanvas(session, workspace.workspaceId),
            }))
            : h('div', { style: WF_UI.empty },
              filter === 'archived'
                ? (en ? 'No archived sessions.' : '没有已归档会话。')
                : (en ? 'No sessions here yet. Add a session task or open a session.' : '这里还没有会话。可以添加会话任务，或先打开一个会话。')),
        ),
      );
    }

    function WfJobCard({ job, jobs, sessionsSnap, lang, onOpenSession, onEditJob, onChainJob }) {
      const en = lang === 'en';
      const sessionLabel = wfJobSessionLabel(job, jobs, sessionsSnap, en);
      const relationLabel = wfJobRelationLabel(job, jobs, sessionsSnap, en);
      const statusMap = {
        waiting: [en ? 'WAITING' : '等待中', C.accent],
        launching: [en ? 'STARTING' : '启动中', C.accent],
        launched: [en ? 'STARTED' : '已启动', C.text],
        done: [en ? 'DONE' : '已完成', '#2da44e'],
        failed: [en ? 'FAILED' : '失败', '#e5534b'],
        cancelled: [en ? 'CANCELLED' : '已取消', C.dim],
      };
      const current = statusMap[job.status] || [job.status, C.dim];
      const isWaiting = job.status === 'waiting';
      const attachmentList = Array.isArray(job.attachments) ? job.attachments : [];
      const promptText = wfJobPromptText(job, en);
      const targetTitle = job.sessionId
        ? wfSessionTitleOf(sessionsSnap, job.sessionId, job.sessionTitle)
        : '';
      const editable = job.status === 'waiting';
      const beginEdit = () => { if (editable && typeof onEditJob === 'function') onEditJob(job.id); };
      return h('div', {
        style: { ...WF_UI.jobCard, cursor: editable ? 'pointer' : 'default' },
        role: editable ? 'button' : undefined,
        tabIndex: editable ? 0 : undefined,
        title: editable ? (en ? 'Click to edit this waiting task' : '点击编辑这个等待任务') : undefined,
        onClick: editable ? beginEdit : undefined,
        onKeyDown: editable
          ? (ev) => {
            if (wfIsComposingEvent(ev)) return;
            if (ev.target !== ev.currentTarget) return;
            if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); beginEdit(); }
          }
          : undefined,
        onMouseEnter: editable ? (e) => { e.currentTarget.style.borderColor = C.accent; } : undefined,
        onMouseLeave: editable ? (e) => { e.currentTarget.style.borderColor = C.border; } : undefined,
      },
        h('div', { style: WF_UI.jobHead },
          h('span', { style: WF_UI.jobSeq }, wfJobSeq(job)),
          h('span', { style: { ...WF_UI.jobStatus, color: current[1] } }, current[0]),
          h('span', { style: WF_UI.jobPrompt, title: promptText }, promptText),
        ),
        attachmentList.length
          ? h('div', {
            style: WF_UI.jobMeta,
            title: attachmentList.map((a) => a && a.name).filter(Boolean).join('、'),
          }, (en ? 'Attachments (' : '附件（') + attachmentList.length + (en ? '）：' : '）：') + wfAttachmentSummary(attachmentList, en, 3))
          : null,
        h('div', { style: WF_UI.jobMeta },
          (en ? 'Session: ' : '会话：') + sessionLabel + '　·　' + (en ? 'Relation: ' : '关系：') + relationLabel,
        ),
        job.status === 'launched' && job.sessionId
          ? h('div', { style: WF_UI.jobMeta },
            (en ? 'Started in: ' : '已在会话：') + targetTitle,
          )
          : null,
        job.status === 'done' && job.endedAt
          ? h('div', { style: WF_UI.jobMeta },
            (en ? 'Finished: ' : '完成于：') + wfFormatWhen(job.endedAt),
          )
          : null,
        job.status === 'waiting'
          ? h('div', { style: WF_UI.jobMeta },
            en ? 'This task starts automatically when its dependency is satisfied. Click the card to edit it.'
              : '依赖满足后会自动开始，无需再点一次。点击卡片可编辑。')
          : null,
        job.error
          ? h('div', { style: { ...WF_UI.jobMeta, color: '#e5534b', wordBreak: 'break-word' } }, job.error)
          : null,
        h('div', { style: { display: 'flex', gap: '5px', marginTop: '7px', flexWrap: 'wrap' } },
          job.sessionId ? h('button', {
            type: 'button', style: WF_UI.smallBtn,
            onClick: (ev) => { ev.stopPropagation(); onOpenSession(job.sessionId); },
          }, en ? 'Open session' : '打开会话') : null,
          isWaiting ? h(WfJobChainActions, { job, lang, onChain: onChainJob, stopPropagation: true }) : null,
          isWaiting ? h('button', {
            type: 'button', style: WF_UI.smallBtn,
            onClick: (ev) => { ev.stopPropagation(); wfCancelJob(job.id); },
          }, en ? 'Cancel' : '取消') : null,
          (!isWaiting && job.status !== 'launching') ? h('button', {
            type: 'button', style: WF_UI.smallBtn,
            title: en ? 'Remove this record; any running session is not stopped' : '只移除这条记录，不会停止已经在跑的会话',
            onClick: (ev) => { ev.stopPropagation(); wfRemoveJob(job.id); },
          }, en ? 'Remove' : '移除') : null,
        ),
      );
    }

    function WfJobList({ workspaceId, lang, jobs, sessionsSnap, onOpenSession, onEditJob, onChainJob }) {
      const en = lang === 'en';
      const list = wfSortJobsNewestFirst((jobs || []).filter((j) => j && j.workspaceId === workspaceId));
      const finished = list.filter((j) => j.status !== 'waiting' && j.status !== 'launching').length;
      return h('div', { style: { marginTop: '4px' } },
        h('div', { style: WF_UI.sectionTitle },
          h('span', null, (en ? 'Session tasks' : '会话任务') + (list.length ? ' · ' + list.length : '')),
          finished ? h('button', {
            type: 'button', style: WF_UI.smallBtn,
            title: en ? 'Remove task records; running sessions are not stopped' : '移除任务记录；已经在跑的会话不会停止',
            onClick: () => { const n = wfClearFinishedJobs(workspaceId); if (n && typeof wfNotify === 'function') wfNotify(en ? 'Removed ' + n + ' task records.' : '已移除 ' + n + ' 条任务记录。'); },
          }, en ? 'Clear records' : '清除记录') : null,
        ),
        list.length
          ? list.map((job) => h(WfJobCard, {
            key: job.id, job, jobs: list, sessionsSnap, lang, onOpenSession, onEditJob, onChainJob,
          }))
          : h('div', { style: WF_UI.empty },
            en ? 'No tasks yet. Use the composer above: pick parallel or serial first, then where the task runs.'
              : '还没有任务。用上面的输入区：先选并行或串行，再选任务在哪执行。'),
      );
    }

    function WfBoard({ workspaceId, anchorSessionId, anchorSessionTitle, lang, onBackSessions, onBackHome, onOpenCanvas, onOpenSession, editJobId, onEditJob, portal, seed, onSeedConsumed, onChainJob }) {
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const jobs = useWfJobs();
      const workspace = (wsSnap.items || []).find((w) => w && w.workspaceId === workspaceId) || null;
      const editJob = editJobId ? (jobs || []).find((j) => j && j.id === editJobId && j.workspaceId === workspaceId) : null;
      const waitingEditJob = editJob && editJob.status === 'waiting' ? editJob : null;
      const activeSeed = !waitingEditJob && seed && seed.workspaceId === workspaceId ? seed : null;
      const seedKey = activeSeed
        ? 'seed:' + activeSeed.nonce + ':' + activeSeed.sessionMode + ':' + (activeSeed.afterTaskId || activeSeed.inheritTarget || '')
        : 'new';
      const beginEdit = (jobId) => { if (typeof onEditJob === 'function') onEditJob(jobId || ''); };
      useEffect(() => {
        if (editJobId && !waitingEditJob) beginEdit('');
      }, [editJobId, waitingEditJob && waitingEditJob.id]);
      if (!workspace) {
        return h('div', { style: WF_UI.page },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' } },
            h('button', { type: 'button', style: WF_UI.smallBtn, onClick: onBackSessions }, en ? '← Sessions' : '← 会话列表'),
          ),
          h('div', { style: WF_UI.empty }, en ? 'This workspace is no longer available.' : '这个工作区已不存在。'),
        );
      }
      const anchorSummary = anchorSessionId && sessionsSnap.byId ? sessionsSnap.byId[anchorSessionId] : null;
      const anchorTitle = anchorSessionId ? (wfSessionLabel(anchorSummary) || anchorSessionTitle || anchorSessionId.slice(-8)) : '';
      return h('div', { style: WF_UI.page },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' } },
          h('button', { type: 'button', style: WF_UI.smallBtn, onClick: onBackSessions }, en ? '← Sessions' : '← 会话列表'),
          h('button', { type: 'button', style: WF_UI.smallBtn, onClick: onBackHome }, en ? 'Workspaces' : '工作区'),
        ),
        h('div', { style: WF_UI.header },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: WF_UI.title }, (en ? 'Session tasks · ' : '会话任务 · ') + wfWorkspaceLabel(workspace)),
            anchorSessionId
              ? h('div', { style: WF_UI.cardPath, title: anchorTitle }, (en ? 'Current session: ' : '当前会话：') + anchorTitle)
              : h('div', { style: WF_UI.cardPath }, en ? 'Add tasks and choose which session they run in.' : '添加任务，决定它在哪个会话里执行。'),
          ),
          anchorSessionId ? h('button', {
            type: 'button', style: WF_UI.smallBtn, title: en ? 'Open the original workflow graph for this session' : '打开这个会话原来的工作流画布',
            onClick: () => onOpenCanvas(),
          }, en ? 'Advanced canvas' : '高级画布') : null,
        ),
        h(WfJobComposer, {
          key: workspaceId + ':' + (anchorSessionId || '') + ':' + (waitingEditJob ? waitingEditJob.id : seedKey),
          workspaceId, anchorSessionId, anchorSessionTitle, lang,
          editJob: waitingEditJob,
          onEditDone: () => beginEdit(''),
          portal,
          seed: activeSeed,
          onSeedConsumed,
        }),
        h(WfJobList, { workspaceId, jobs, lang, sessionsSnap, onOpenSession, onEditJob: beginEdit, onChainJob }),
      );
    }

    function WorkflowShell(props) {
      const sessionId = props && props.sessionId;
      const usePortal = props && typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal : () => null;
      const Portal = usePortal();
      const lang = useWfPanelLang();
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const initial = useState(() => {
        const intent = wfConsumePanelIntent(sessionId);
        if (intent) {
          return { view: intent.view, workspaceId: intent.workspaceId || '', anchorSessionId: sessionId };
        }
        return { view: 'home', workspaceId: '', anchorSessionId: '' };
      })[0];
      const [view, setView] = useState(initial.view);
      const [workspaceId, setWorkspaceId] = useState(initial.workspaceId || '');
      const [anchorSessionId, setAnchorSessionId] = useState(initial.anchorSessionId || '');
      const [editJobId, setEditJobId] = useState('');
      const [composeSeed, setComposeSeed] = useState(null);
      useEffect(() => {
        try { wfInitJobRunner(); } catch (_e) { /* ignore */ }
      }, []);
      useEffect(() => {
        const off = wfSubscribePanelIntent((rec) => {
          if (!rec || String(rec.sessionId) !== String(sessionId)) return;
          wfConsumePanelIntent(sessionId);
          const sameBoard = rec.view === 'board'
            && view === 'board'
            && String(anchorSessionId) === String(sessionId)
            && (rec.workspaceId === workspaceId || !rec.workspaceId);
          if (sameBoard) return;
          setWorkspaceId(rec.workspaceId || '');
          setAnchorSessionId(sessionId);
          setEditJobId('');
          setComposeSeed(null);
          setView(rec.view);
        });
        return off;
      }, [sessionId, view, anchorSessionId, workspaceId]);
      const currentSummary = sessionsSnap.byId ? sessionsSnap.byId[sessionId] : null;
      const currentWorkspace = wfFindWorkspaceForSession(wsSnap, sessionId, currentSummary);
      const home = () => { setView('home'); setAnchorSessionId(''); setEditJobId(''); setComposeSeed(null); };
      const openWorkspace = (ws) => { setWorkspaceId(ws.workspaceId); setAnchorSessionId(''); setEditJobId(''); setComposeSeed(null); setView('sessions'); };
      const openBoard = (ws, jobId) => {
        setWorkspaceId(ws.workspaceId);
        setAnchorSessionId('');
        setEditJobId(jobId || '');
        setComposeSeed(null);
        setView('board');
      };
      const openSessionBoard = (session, wsId) => {
        if (!session || !session.id) return;
        setEditJobId('');
        setComposeSeed(null);
        if (String(session.id) === String(sessionId)) {
          setWorkspaceId(wsId || workspaceId);
          setAnchorSessionId(sessionId);
          setView('board');
          return;
        }
        wfOpenSessionWithView(session.id, 'board', wsId);
      };
      const openSessionCanvas = (session, wsId) => {
        if (!session || !session.id) return;
        setEditJobId('');
        setComposeSeed(null);
        if (String(session.id) === String(sessionId)) {
          setWorkspaceId(wsId || workspaceId);
          setAnchorSessionId(sessionId);
          setView('canvas');
          return;
        }
        wfOpenSessionWithView(session.id, 'canvas', wsId);
      };
      const openBoardCanvas = () => {
        if (anchorSessionId && String(anchorSessionId) === String(sessionId)) {
          setView('canvas');
        } else if (anchorSessionId) {
          wfOpenSessionWithView(anchorSessionId, 'canvas', workspaceId);
        }
      };
      const backToSessionsFromBoard = () => {
        setEditJobId('');
        setComposeSeed(null);
        setAnchorSessionId('');
        setView('sessions');
      };
      const beginEdit = (jobId) => {
        setComposeSeed(null);
        setEditJobId(jobId || '');
      };
      const chainJob = (job, kind) => {
        if (!job || !job.id) return;
        const seed = wfJobChainSeed(job, kind, job.workspaceId, Date.now());
        if (!seed) return;
        if (job.workspaceId && String(job.workspaceId) !== String(workspaceId)) {
          setWorkspaceId(job.workspaceId);
          setAnchorSessionId('');
        }
        setEditJobId('');
        setComposeSeed(seed);
        setView('board');
      };
      let body = null;
      if (view === 'home') {
        body = h(WfWorkspaceHome, { lang, onOpenWorkspace: openWorkspace });
      } else if (view === 'sessions') {
        body = h(WfWorkspaceSessions, {
          workspaceId, lang,
          onBack: home,
          onOpenSessionBoard: openSessionBoard,
          onOpenSessionCanvas: openSessionCanvas,
          onOpenBoard: openBoard,
          onOpenWaitingJob: openBoard,
          onChainJob: chainJob,
        });
      } else if (view === 'board') {
        body = h(WfBoard, {
          workspaceId, anchorSessionId, anchorSessionTitle: currentSummary ? wfSessionLabel(currentSummary) : '', lang,
          onBackSessions: backToSessionsFromBoard,
          onBackHome: home,
          onOpenCanvas: openBoardCanvas,
          onOpenSession: wfOpenSessionChat,
          editJobId,
          onEditJob: beginEdit,
          portal: Portal,
          seed: composeSeed,
          onSeedConsumed: () => setComposeSeed(null),
          onChainJob: chainJob,
        });
      } else {
        body = h('div', { style: { height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0 } },
          h('div', { style: WF_UI.bar },
            h('button', {
              type: 'button', style: WF_UI.smallBtn,
              onClick: () => {
                if (anchorSessionId) { setWorkspaceId(workspaceId || (currentWorkspace ? currentWorkspace.workspaceId : '')); setView('board'); }
                else { setView('home'); }
              },
            }, en ? '← Session tasks' : '← 会话任务'),
            h('span', { style: WF_UI.barTitle },
              en ? 'Advanced canvas' : '高级画布'),
            h('button', {
              type: 'button', style: { ...WF_UI.smallBtn, borderColor: C.accent, color: C.accent },
              onClick: () => {
                if (workspaceId) { setAnchorSessionId(''); setView('sessions'); } else home();
              },
            }, en ? 'Sessions' : '会话列表'),
          ),
          h('div', { style: { flex: '1 1 auto', minHeight: 0, position: 'relative' } },
            h(WorkflowCanvas, { ...props }),
          ),
        );
      }
      return h('div', { style: { height: '100%', width: '100%', position: 'relative', background: C.base, color: C.text } },
        body,
        h(WfToast),
      );
    }
