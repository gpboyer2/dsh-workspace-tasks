    /** @file 会话任务输入组件。 */

    let wfRadioInstanceSeq = 0;

    function wfRadioGroupPrefix() {
      wfRadioInstanceSeq += 1;
      return 'wf-radio-' + wfRadioInstanceSeq + '-' + Date.now().toString(36);
    }

    function WfWaitTargetPicker({ value, options, portal, onChange, disabled, placeholder, searchPlaceholder, noResultsText, unavailableText }) {
      const [open, setOpen] = useState(false);
      const [query, setQuery] = useState('');
      const [pos, setPos] = useState(null);
      const [activeIndex, setActiveIndex] = useState(0);
      const triggerRef = useRef(null);
      const searchRef = useRef(null);
      const menuRef = useRef(null);
      const list = Array.isArray(options) ? options : [];
      const selected = list.find((opt) => opt && opt.value === value) || null;
      const triggerLabel = selected ? selected.label : (value ? unavailableText : placeholder);
      const triggerTitle = selected && selected.id ? selected.label + ' · ' + selected.id : triggerLabel;
      const filtered = wfFilterChoices(list, query);
      const active = filtered.length ? Math.min(activeIndex, filtered.length - 1) : 0;
      const closeMenu = (refocus) => {
        setOpen(false);
        setQuery('');
        if (refocus) {
          setTimeout(() => {
            const el = triggerRef.current;
            if (el && typeof el.focus === 'function') el.focus();
          }, 0);
        }
      };
      const openMenu = () => {
        if (disabled || !triggerRef.current) return;
        const rect = triggerRef.current.getBoundingClientRect();
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const width = Math.min(300, Math.max(160, vw - 16));
        const left = Math.max(8, Math.min(rect.left, vw - width - 8));
        const below = vh - rect.bottom - 8;
        const above = rect.top - 8;
        const placeAbove = below < 220 && above > below;
        const maxHeight = Math.max(160, Math.min(320, placeAbove ? above : below));
        setPos(placeAbove
          ? { left, bottom: vh - rect.top + 4, width, maxHeight }
          : { left, top: rect.bottom + 4, width, maxHeight });
        const selectedIndex = list.findIndex((opt) => opt && opt.value === value);
        setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
        setQuery('');
        setOpen(true);
      };
      useEffect(() => {
        if (!open) return undefined;
        const timer = setTimeout(() => {
          const el = searchRef.current;
          if (el && typeof el.focus === 'function') el.focus();
        }, 0);
        return () => { clearTimeout(timer); };
      }, [open]);
      useEffect(() => {
        if (!open) return undefined;
        const closeOnResize = () => closeMenu(false);
        const closeOnScroll = (ev) => {
          const target = ev && ev.target;
          if (menuRef.current && target && typeof menuRef.current.contains === 'function' && menuRef.current.contains(target)) return;
          closeMenu(false);
        };
        window.addEventListener('resize', closeOnResize);
        window.addEventListener('scroll', closeOnScroll, true);
        return () => {
          window.removeEventListener('resize', closeOnResize);
          window.removeEventListener('scroll', closeOnScroll, true);
        };
      }, [open]);
      useEffect(() => {
        if (!open) return;
        const menu = menuRef.current;
        if (!menu || typeof menu.querySelector !== 'function') return;
        const el = menu.querySelector('[data-wait-active="true"]');
        if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' });
      }, [open, active]);
      const onMenuKeyDown = (ev) => {
        // 输入法组合期间忽略确认与关闭键。
        if (wfIsComposingEvent(ev)) return;
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          closeMenu(true);
          return;
        }
        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          if (filtered.length) setActiveIndex((active + 1) % filtered.length);
          return;
        }
        if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          if (filtered.length) setActiveIndex((active - 1 + filtered.length) % filtered.length);
          return;
        }
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const opt = filtered[active];
          if (opt) {
            onChange(opt.value);
            closeMenu(true);
          }
          return;
        }
        if (ev.key === 'Tab') {
          ev.preventDefault();
          closeMenu(true);
        }
      };
      const menu = open && pos ? h(React.Fragment, null,
        h('div', {
          style: { position: 'fixed', inset: 0, zIndex: 8990, background: 'transparent' },
          onMouseDown: () => closeMenu(false),
        }),
        h('div', {
          ref: menuRef,
          style: {
            position: 'fixed', left: pos.left + 'px', width: pos.width + 'px', zIndex: 9000,
            ...(pos.top !== undefined ? { top: pos.top + 'px' } : {}),
            ...(pos.bottom !== undefined ? { bottom: pos.bottom + 'px' } : {}),
            maxHeight: pos.maxHeight + 'px', display: 'flex', flexDirection: 'column', boxSizing: 'border-box',
            padding: '6px', border: '1px solid ' + C.border, borderRadius: '12px',
            background: C.elevated, color: C.text, boxShadow: '0 10px 30px rgba(0,0,0,0.35)',
          },
          onKeyDown: onMenuKeyDown,
        },
          h('input', {
            ref: searchRef, type: 'search', value: query, placeholder: searchPlaceholder,
            'aria-label': searchPlaceholder,
            onChange: (ev) => { setQuery(ev.target.value); setActiveIndex(0); },
            style: { ...WF_UI.input, marginBottom: '5px', flex: '0 0 auto' },
          }),
          h('div', { role: 'listbox', style: { flex: '1 1 auto', overflow: 'auto', minHeight: 0, display: 'flex', flexDirection: 'column', gap: '2px' } },
            filtered.length
              ? filtered.map((opt, index) => h('button', {
                key: opt.value, type: 'button', role: 'option', 'aria-selected': opt.value === value ? 'true' : 'false',
                tabIndex: -1,
                'data-wait-active': index === active ? 'true' : undefined,
                onMouseEnter: () => setActiveIndex(index),
                onClick: () => { onChange(opt.value); closeMenu(true); },
                style: {
                  display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '1px',
                  width: '100%', boxSizing: 'border-box', padding: '6px 7px', border: 0, borderRadius: '7px',
                  background: index === active ? C.hover : (opt.value === value ? C.raised : 'transparent'),
                  color: C.text, cursor: 'pointer', textAlign: 'left',
                },
              },
                h('span', { style: { fontSize: '11px', lineHeight: '16px', fontWeight: opt.value === value ? 600 : 400, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, opt.label),
                h('span', { title: opt.id || '', style: { fontSize: '9px', lineHeight: '13px', color: C.dim, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, opt.id || ''),
              ))
              : h('div', { style: { padding: '10px 6px', fontSize: '11px', color: C.dim, textAlign: 'center' } }, noResultsText),
          ),
        ),
      ) : null;
      const layered = menu && portal ? h(portal, null, menu) : menu;
      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef, type: 'button', disabled: disabled || list.length === 0,
          'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false',
          title: triggerTitle,
          onClick: open ? () => closeMenu(false) : openMenu,
          style: {
            ...WF_UI.input, display: 'inline-flex', alignItems: 'center', gap: '6px',
            width: 'auto', maxWidth: 'min(240px, 100%)', minWidth: '100px', flex: '0 1 auto',
            padding: '3px 6px', fontSize: '11px', lineHeight: '16px', textAlign: 'left',
            cursor: (disabled || list.length === 0) ? 'default' : 'pointer', whiteSpace: 'nowrap', overflow: 'hidden',
          },
        },
          h('span', { style: { flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, triggerLabel),
          h('span', { style: { flex: '0 0 auto', color: C.dim, fontSize: '9px', lineHeight: '1' } }, '▾'),
        ),
        layered,
      );
    }

    function WfJobComposer({ workspaceId, anchorSessionId, anchorSessionTitle, lang, editJob, onEditDone, portal, seed, onSeedConsumed }) {
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const jobs = useWfJobs();
      const editing = Boolean(editJob && editJob.id && editJob.status === 'waiting');
      const editingId = editing ? editJob.id : '';
      const workspace = (wsSnap.items || []).find((w) => w && w.workspaceId === workspaceId) || null;
      const listed = workspace ? wfWorkspaceSessions(workspace, sessionsSnap, 'all', wsSnap.archivedSessionIds) : [];
      const anchorSummary = anchorSessionId && sessionsSnap.byId ? sessionsSnap.byId[anchorSessionId] : null;
      const anchorTitle = anchorSessionId ? (wfSessionLabel(anchorSummary) || anchorSessionTitle || anchorSessionId.slice(-8)) : '';
      const sessionChoices = [];
      const seenSessions = new Set();
      const addSessionChoice = (id, archived, isAnchor) => {
        if (!id || seenSessions.has(id)) return;
        seenSessions.add(id);
        sessionChoices.push({
          id,
          title: id === anchorSessionId ? (anchorTitle || wfSessionTitleOf(sessionsSnap, id, '')) : wfSessionTitleOf(sessionsSnap, id, ''),
          archived: Boolean(archived),
          isAnchor: Boolean(isAnchor),
        });
      };
      if (anchorSessionId) addSessionChoice(anchorSessionId, false, true);
      for (const s of listed) addSessionChoice(s.id, s.archived, false);
      const jobChoices = wfSortJobsBySeq(jobs.filter((j) => j && j.id !== editingId && j.workspaceId === workspaceId
        && j.status !== 'failed' && j.status !== 'cancelled'
        && (!editingId || !wfJobDependsOn(j.id, editingId, jobs))));
      const inheritOptions = [
        ...sessionChoices.map((s) => ({ value: 'session:' + s.id, kind: 'session', id: s.id })),
        ...jobChoices.map((j) => ({ value: 'job:' + j.id, kind: 'job', id: j.id })),
      ];
      const canInherit = inheritOptions.length > 0;
      const initial = wfJobComposerInitialState(editing ? editJob : null, editing ? null : seed, anchorSessionId);
      const [runMode, setRunMode] = useState(
        initial.sessionMode === 'inherit' || initial.relation === 'afterSession' || initial.relation === 'afterTask'
          ? 'serial' : 'parallel',
      );
      const [sessionMode, setSessionMode] = useState(initial.sessionMode);
      const [inheritTarget, setInheritTarget] = useState(initial.inheritTarget);
      const [relation, setRelation] = useState(initial.relation);
      const [afterSessionId, setAfterSessionId] = useState(initial.afterSessionId);
      const [afterTaskId, setAfterTaskId] = useState(initial.afterTaskId || '');
      const [prompt, setPrompt] = useState(editing ? (editJob.prompt || '') : '');
      const [err, setErr] = useState('');
      const [attachments, setAttachments] = useState([]);
      const [attachmentsLoading, setAttachmentsLoading] = useState(Boolean(editing && Array.isArray(editJob.attachments) && editJob.attachments.length));
      const [busy, setBusy] = useState(false);
      const [dragOver, setDragOver] = useState(false);
      const [radioPrefix] = useState(wfRadioGroupPrefix);
      const fileInputRef = useRef(null);
      const submitRef = useRef(false);
      const dragDepthRef = useRef(0);
      const attachmentsRef = useRef(attachments);
      attachmentsRef.current = attachments;
      // Keep derived selects on a valid value as sessions/jobs appear or disappear.
      useEffect(() => {
        if (sessionMode === 'inherit') {
          if (inheritTarget && inheritOptions.some((o) => o.value === inheritTarget)) return;
          const first = anchorSessionId ? ('session:' + anchorSessionId) : (inheritOptions[0] ? inheritOptions[0].value : '');
          setInheritTarget(first);
          return;
        }
        if (relation === 'afterSession' && afterSessionId && !sessionChoices.some((s) => s.id === afterSessionId)) setAfterSessionId('');
        if (relation === 'afterTask' && afterTaskId && !jobChoices.some((j) => j.id === afterTaskId)) setAfterTaskId('');
      }, [sessionMode, inheritTarget, relation, afterSessionId, afterTaskId, anchorSessionId, jobChoices.length, sessionChoices.length, inheritOptions.length]);
      useEffect(() => () => {
        for (const att of attachmentsRef.current) {
          if (att && att.previewUrl) {
            try { URL.revokeObjectURL(att.previewUrl); } catch (_e) { /* ignore */ }
          }
        }
        attachmentsRef.current = [];
      }, []);
      useEffect(() => {
        if (!editing) return undefined;
        const metas = Array.isArray(editJob.attachments) ? editJob.attachments.slice() : [];
        if (!metas.length) {
          setAttachmentsLoading(false);
          return undefined;
        }
        let cancelled = false;
        (async () => {
          const loaded = await wfLoadAttachmentDrafts(metas);
          if (cancelled) {
            for (const att of loaded) revokeDraftPreview(att);
            return;
          }
          setAttachments((current) => loaded.concat(current));
          setAttachmentsLoading(false);
        })();
        return () => { cancelled = true; };
      }, [editingId]);
      const revokeDraftPreview = (att) => {
        if (att && att.previewUrl) {
          try { URL.revokeObjectURL(att.previewUrl); } catch (_e) { /* ignore */ }
        }
      };
      const addDraftFiles = (files) => {
        if (busy || attachmentsLoading) return;
        const list = Array.from(files || []);
        if (!list.length) return;
        const additions = [];
        for (const file of list) {
          if (!file) continue;
          const kind = wfAttachmentKind(file);
          const mediaType = String(file.type || (kind === 'image' ? 'image/png' : 'application/octet-stream'));
          let previewUrl = '';
          if (kind === 'image') {
            try { previewUrl = URL.createObjectURL(file); } catch (_e) { previewUrl = ''; }
          }
          additions.push({
            id: wfNewAttachmentId(),
            kind,
            name: wfAttachmentDisplayName(file, kind),
            mediaType,
            size: Number(file.size) || 0,
            file,
            previewUrl,
          });
        }
        if (!additions.length) return;
        setAttachments((current) => current.concat(additions));
        setErr('');
      };
      const removeDraftAttachment = (id) => {
        const found = attachmentsRef.current.find((a) => a.id === id);
        if (found) revokeDraftPreview(found);
        setAttachments((current) => current.filter((a) => a.id !== id));
      };
      const clearDraftAttachments = () => {
        for (const att of attachmentsRef.current) revokeDraftPreview(att);
        attachmentsRef.current = [];
        setAttachments([]);
      };
      const pickDraftFiles = () => {
        const input = fileInputRef.current;
        if (input) input.click();
      };
      const dragHasFiles = (ev) => {
        const dt = ev && ev.dataTransfer;
        if (!dt) return false;
        if (dt.files && dt.files.length) return true;
        try { return Array.from(dt.types || []).indexOf('Files') >= 0; } catch (_e) { return false; }
      };
      const onDragEnter = (ev) => {
        if (!dragHasFiles(ev)) return;
        ev.preventDefault();
        dragDepthRef.current += 1;
        setDragOver(true);
      };
      const onDragOver = (ev) => {
        if (!dragHasFiles(ev)) return;
        ev.preventDefault();
        if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'copy';
        if (!dragOver) setDragOver(true);
      };
      const onDragLeave = (ev) => {
        if (!dragHasFiles(ev)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragOver(false);
      };
      const onDrop = (ev) => {
        if (!dragHasFiles(ev)) return;
        ev.preventDefault();
        dragDepthRef.current = 0;
        setDragOver(false);
        const files = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
        if (files.length) addDraftFiles(files);
      };
      const onPaste = (ev) => {
        const dt = ev && ev.clipboardData;
        if (!dt) return;
        let files = dt.files ? Array.from(dt.files) : [];
        if (!files.length && dt.items) {
          for (const item of Array.from(dt.items)) {
            if (item && item.kind === 'file') {
              const file = item.getAsFile();
              if (file) files.push(file);
            }
          }
        }
        if (!files.length) return;
        ev.preventDefault();
        addDraftFiles(files);
      };
      const sessionSelectLabel = (s) => (s.isAnchor ? (en ? 'This session · ' : '本会话 · ') : (en ? 'Session · ' : '会话 · ')) + s.title + (s.archived ? (en ? ' · archived' : ' · 已归档') : '');
      const submit = async () => {
        if (submitRef.current) return;
        if (attachmentsLoading) { setErr(en ? 'Attachments are still loading.' : '附件还在加载，请稍等。'); return; }
        const text = String(prompt || '').trim();
        if (!text && !attachments.length) { setErr(en ? 'Write the task, or attach a file.' : '请写任务内容，或添加附件。'); return; }
        if (attachments.some((att) => !att || !att.file)) { setErr(en ? 'Attachment data is missing; remove it before saving.' : '有附件数据已丢失，请先移除再保存。'); return; }
        if (!workspace) { setErr(en ? 'Workspace is unavailable.' : '工作区不可用。'); return; }
        let input;
        if (runMode === 'parallel') {
          input = {
            workspaceId, workspaceTitle: wfWorkspaceLabel(workspace), prompt: text, attachments,
            sessionMode: 'new', relation: 'now',
            lang: en ? 'en' : 'zh', sourceSessionId: anchorSessionId || '',
          };
        } else if (sessionMode === 'inherit') {
          if (!inheritTarget) { setErr(en ? 'Pick the session to queue in.' : '请选择要在哪个会话中排队。'); return; }
          if (!inheritOptions.some((o) => o.value === inheritTarget)) { setErr(en ? 'That session is no longer available.' : '这个会话已不可用。'); return; }
          const cut = inheritTarget.indexOf(':');
          const kind = inheritTarget.slice(0, cut);
          const id = inheritTarget.slice(cut + 1);
          input = {
            workspaceId, workspaceTitle: wfWorkspaceLabel(workspace), prompt: text, attachments,
            sessionMode: 'inherit', inheritSessionId: kind === 'session' ? id : '', inheritJobId: kind === 'job' ? id : '',
            relation: 'inherit', lang: en ? 'en' : 'zh', sourceSessionId: anchorSessionId || '',
          };
        } else {
          const settledRelation = relation === 'afterTask' ? 'afterTask' : (relation === 'afterSession' ? 'afterSession' : 'now');
          if (settledRelation === 'afterSession') {
            if (!afterSessionId) { setErr(en ? 'Pick the session to wait for.' : '请选择要等待的会话。'); return; }
            if (!sessionChoices.some((s) => s.id === afterSessionId)) { setErr(en ? 'That session is no longer available.' : '这个会话已不可用。'); return; }
          }
          if (settledRelation === 'afterTask') {
            if (!afterTaskId) { setErr(en ? 'Pick the task to wait for.' : '请选择要等待的任务。'); return; }
            if (!jobChoices.some((j) => j.id === afterTaskId)) { setErr(en ? 'That task is no longer available.' : '这个任务已不可用。'); return; }
          }
          if (settledRelation === 'now') { setErr(en ? 'Pick what to wait for.' : '请选择要等待的对象。'); return; }
          const afterTitle = settledRelation === 'afterSession' ? (wfSessionTitleOf(sessionsSnap, afterSessionId, '')) : '';
          input = {
            workspaceId, workspaceTitle: wfWorkspaceLabel(workspace), prompt: text, attachments,
            sessionMode: 'new', relation: settledRelation,
            afterTaskId: settledRelation === 'afterTask' ? afterTaskId : '',
            afterSessionId: settledRelation === 'afterSession' ? afterSessionId : '',
            afterSessionTitle: afterTitle,
            lang: en ? 'en' : 'zh', sourceSessionId: anchorSessionId || '',
          };
        }
        submitRef.current = true;
        setBusy(true);
        setErr('');
        const attachCount = attachments.length;
        try {
          if (editing) {
            await wfUpdateWaitingJob(editJob.id, input);
            wfNotify((en ? 'Task ' : '任务 ') + wfJobSeq(editJob) + (en ? ' updated.' : ' 已更新。'));
            if (typeof onEditDone === 'function') onEditDone();
            return;
          }
          const job = await wfCreateJob(input);
          setPrompt('');
          clearDraftAttachments();
          const extra = attachCount
            ? (en ? ' (' + attachCount + ' attachment' + (attachCount === 1 ? '' : 's') + ')' : '（含 ' + attachCount + ' 个附件）')
            : '';
          wfNotify((en ? 'Task #' : '任务 #') + job.seq + (en ? ' added.' : ' 已添加。') + extra);
          if (typeof onSeedConsumed === 'function') onSeedConsumed();
        } catch (error) {
          setErr(wfErrText(error));
        } finally {
          submitRef.current = false;
          setBusy(false);
        }
      };
      const waitTargetValue = sessionMode === 'inherit'
        ? String(inheritTarget || '')
        : (relation === 'afterTask' && afterTaskId ? 'job:' + afterTaskId : (afterSessionId ? 'session:' + afterSessionId : ''));
      const canSerial = sessionChoices.length > 0 || jobChoices.length > 0;
      const chooseParallel = () => {
        setRunMode('parallel');
        setSessionMode('new');
        setRelation('now');
        setErr('');
      };
      const chooseSerial = () => {
        if (!canSerial) return;
        setRunMode('serial');
        setErr('');
        if (sessionMode === 'inherit' && inheritTarget && inheritOptions.some((o) => o.value === inheritTarget)) return;
        if (sessionMode === 'new' && (relation === 'afterSession' || relation === 'afterTask')) return;
        if (afterSessionId && sessionChoices.some((s) => s.id === afterSessionId)) { setSessionMode('new'); setRelation('afterSession'); return; }
        if (afterTaskId && jobChoices.some((j) => j.id === afterTaskId)) { setSessionMode('new'); setRelation('afterTask'); return; }
        if (inheritTarget && inheritOptions.some((o) => o.value === inheritTarget)) { setSessionMode('inherit'); return; }
        setSessionMode('new');
        if (sessionChoices.length) { setRelation('afterSession'); setAfterSessionId(sessionChoices[0].id); return; }
        setRelation('afterTask');
        setAfterTaskId(jobChoices[0].id);
      };
      const chooseNewSession = () => {
        if (sessionMode === 'new') return;
        const value = String(inheritTarget || '');
        if (value.indexOf('job:') === 0) { setRelation('afterTask'); setAfterTaskId(value.slice(4)); }
        else if (value.indexOf('session:') === 0) { setRelation('afterSession'); setAfterSessionId(value.slice(8)); }
        else if (anchorSessionId) { setRelation('afterSession'); setAfterSessionId(anchorSessionId); }
        setSessionMode('new');
        setRunMode('serial');
        setErr('');
      };
      const chooseInherit = () => {
        if (!canInherit || sessionMode === 'inherit') return;
        const fallback = anchorSessionId ? 'session:' + anchorSessionId : (inheritOptions[0] ? inheritOptions[0].value : '');
        setInheritTarget(String(waitTargetValue || '') || fallback);
        setSessionMode('inherit');
        setRunMode('serial');
        setErr('');
      };
      const onWaitTargetChange = (value) => {
        setErr('');
        const text = String(value || '');
        if (sessionMode === 'inherit') { setInheritTarget(text); return; }
        if (text.indexOf('job:') === 0) {
          setRelation('afterTask');
          setAfterTaskId(text.slice(4));
          return;
        }
        if (text.indexOf('session:') === 0) {
          setRelation('afterSession');
          setAfterSessionId(text.slice(8));
          return;
        }
        setRelation('now');
      };
      const waitJobLabel = (j) => (en ? 'Task ' : '任务 ') + wfJobSeq(j) + (j.status === 'waiting' ? (en ? ' (waiting)' : '（等待中）') : '');
      const waitTargetChoices = [];
      for (const s of sessionChoices) {
        const label = sessionSelectLabel(s);
        waitTargetChoices.push({
          value: 'session:' + s.id,
          label,
          id: s.id,
          search: [label, s.id, en ? 'session' : '会话', s.isAnchor ? (en ? 'this session' : '本会话') : ''].join(' '),
        });
      }
      for (const j of jobChoices) {
        const label = waitJobLabel(j);
        const jobSessionTitle = j.sessionId ? wfSessionTitleOf(sessionsSnap, j.sessionId, '') : '';
        waitTargetChoices.push({
          value: 'job:' + j.id,
          label,
          id: j.id + (j.sessionId ? ' · ' + j.sessionId : ''),
          search: [label, j.id, j.sessionId || '', jobSessionTitle, Number(j.seq) || ''].join(' '),
        });
      }
      return h('div', {
        style: { ...WF_UI.composer, borderColor: dragOver ? C.accent : C.border },
        onDragEnter, onDragOver, onDragLeave, onDrop,
        onPaste: (e) => { if (!busy && !attachmentsLoading) onPaste(e); },
      },
        h('div', { style: WF_UI.composerTitle },
          editing
            ? (en ? 'Edit waiting task ' : '编辑等待中的任务 ') + wfJobSeq(editJob)
            : (en ? 'Add a session task' : '添加会话任务')),
        h('div', { style: WF_UI.hint },
          en ? 'First choose parallel or serial. Parallel starts immediately in a new session; serial waits for the target you pick, then runs where you choose below.'
            : '先选并行或串行。并行 = 立即在新会话开始；串行 = 等选定目标结束后，再到下面选是在新会话开始还是原会话排队。',
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', margin: '9px 0 4px' } },
          h('label', { style: { ...WF_UI.label, margin: 0 } }, en ? 'What to do' : '任务内容'),
          h('button', {
            type: 'button', style: WF_UI.smallBtn, disabled: busy || attachmentsLoading,
            title: en ? 'Attach images or files; you can also paste or drop them' : '添加图片或文件；也可以直接粘贴或拖入',
            onClick: pickDraftFiles,
          }, en ? '+ Attach' : '＋ 附件'),
        ),
        h('input', {
          type: 'file', multiple: true, ref: fileInputRef, style: { display: 'none' }, disabled: busy || attachmentsLoading,
          onChange: (e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            addDraftFiles(files);
            try { e.target.value = ''; } catch (_e) { /* ignore */ }
          },
        }),
        h('textarea', {
          style: WF_UI.textarea, value: prompt, disabled: busy,
          placeholder: en ? 'Describe the task… (attachments only is fine)' : '写清楚这次要在会话里干什么…（也可以只发附件）',
          onChange: (e) => { setPrompt(e.target.value); setErr(''); },
        }),
        attachments.length ? h('div', { style: WF_UI.attachRail },
          attachments.map((att) => h('div', { key: att.id, style: WF_UI.attachChip },
            att.kind === 'image' && att.previewUrl
              ? h('img', { src: att.previewUrl, alt: att.name, style: WF_UI.attachThumb })
              : h('span', { style: WF_UI.attachIcon }, att.kind === 'image' ? 'IMG' : 'FILE'),
            h('span', { style: WF_UI.attachName, title: att.name }, att.name),
            h('span', { style: WF_UI.attachSize }, wfFormatBytes(att.size)),
            att.missing ? h('span', { style: { color: '#e5534b', fontSize: '9px' } }, en ? 'missing' : '已丢失') : null,
            h('button', {
              type: 'button', style: WF_UI.attachRemove, disabled: busy,
              title: en ? 'Remove attachment' : '移除附件',
              'aria-label': en ? 'Remove attachment' : '移除附件',
              onClick: () => removeDraftAttachment(att.id),
            }, '×'),
          ))
        ) : null,
        h('div', { style: WF_UI.hint },
          dragOver
            ? (en ? 'Drop to attach…' : '松开即可添加附件…')
            : (en ? 'Paste a screenshot (Ctrl/Cmd+V), drop files here, or use Attach. Attachments are sent with the task when it starts.'
              : '可直接粘贴截图（Ctrl/Cmd+V）、把文件拖进来，或点「＋ 附件」。附件会在任务启动时一起发给目标会话。'),
        ),
        h('div', { style: WF_UI.label }, en ? 'Run mode' : '运行方式'),
        h('label', { style: { ...WF_UI.radioRow, cursor: 'pointer' }, onClick: chooseParallel },
          h('input', {
            type: 'radio', name: radioPrefix + '-run-mode',
            checked: runMode === 'parallel', onChange: chooseParallel,
          }),
          h('span', null, en ? 'Parallel · start now' : '并行 · 立即开始'),
        ),
        h('label', {
          style: { ...WF_UI.radioRow, cursor: canSerial ? 'pointer' : 'default', opacity: canSerial ? 1 : 0.5 },
          onClick: chooseSerial,
        },
          h('input', {
            type: 'radio', name: radioPrefix + '-run-mode', checked: runMode === 'serial', disabled: !canSerial,
            onChange: chooseSerial,
          }),
          h('span', null, en ? 'Serial' : '串行'),
        ),
        runMode === 'serial' && sessionMode === 'new' ? h('div', {
          style: { ...WF_UI.radioRow, alignItems: 'center', gap: '5px', marginLeft: '20px' },
        },
          h('span', { style: { whiteSpace: 'nowrap' } }, en ? 'wait for' : '等'),
          h(WfWaitTargetPicker, {
            value: waitTargetValue, options: waitTargetChoices, portal,
            onChange: onWaitTargetChange, disabled: !canSerial || busy,
            placeholder: en ? 'Pick a target…' : '选择等待对象…',
            searchPlaceholder: en ? 'Search name or ID…' : '搜索名称或 ID…',
            noResultsText: en ? 'No matches' : '没有匹配项',
            unavailableText: en ? 'Unavailable target' : '等待对象已不可用',
          }),
          h('span', { style: { whiteSpace: 'nowrap' } }, en ? 'to finish' : '结束后'),
        ) : null,
        h('div', { style: WF_UI.label }, en ? 'Where it runs' : '执行会话'),
        runMode === 'parallel'
          ? h('div', { style: { marginLeft: '20px' } },
            h('span', { style: { ...WF_UI.badgeOn, display: 'inline-block' } }, en ? 'New session · automatic' : '新会话 · 自动选中'),
            h('div', { style: WF_UI.hint },
              en ? 'A parallel task always starts in a fresh session, so this dimension has only one choice.'
                : '并行任务总是在新会话中立即开始，这一维只有「新会话」，已自动选中。'),
          )
          : h(React.Fragment, null,
            h('label', { style: { ...WF_UI.radioRow, cursor: 'pointer' }, onClick: chooseNewSession },
              h('input', {
                type: 'radio', name: radioPrefix + '-session-mode',
                checked: sessionMode === 'new', onChange: chooseNewSession,
              }),
              h('span', null, en ? 'New session' : '新会话'),
            ),
            h('label', {
              style: { ...WF_UI.radioRow, opacity: canInherit ? 1 : 0.5, cursor: canInherit ? 'pointer' : 'default' },
              onClick: chooseInherit,
            },
              h('input', {
                type: 'radio', name: radioPrefix + '-session-mode', checked: sessionMode === 'inherit', disabled: !canInherit,
                onChange: chooseInherit,
              }),
              h('span', null, en ? 'Queue in an existing session' : '原会话中排队', canInherit ? '' : (en ? ' (no session or task yet)' : '（还没有可排队的会话或任务）')),
            ),
            sessionMode === 'inherit' ? h('div', { style: { marginLeft: '20px' } },
              h(WfWaitTargetPicker, {
                value: waitTargetValue, options: waitTargetChoices, portal,
                onChange: onWaitTargetChange, disabled: busy,
                placeholder: en ? 'Pick a session or task…' : '选择会话或任务…',
                searchPlaceholder: en ? 'Search name or ID…' : '搜索名称或 ID…',
                noResultsText: en ? 'No matches' : '没有匹配项',
                unavailableText: en ? 'Unavailable target' : '等待对象已不可用',
              }),
              h('div', { style: WF_UI.hint },
                en ? 'The task queues in that session (or the chosen task’s session) and runs there in order; no new session is created.'
                  : '任务会在那个会话（或所选任务的会话）里按顺序排队执行，不新建会话。'),
            ) : h('div', { style: { ...WF_UI.hint, marginLeft: '20px' } },
              en ? 'The task waits for the target above, then starts in a fresh session.'
                : '任务等上面的目标结束后，在新会话里开始。'),
          ),
        err ? h('div', { style: { color: '#e5534b', fontSize: '11px', marginTop: '8px', whiteSpace: 'pre-wrap' } }, err) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '6px', marginTop: '10px' } },
          editing ? h('button', {
            type: 'button', disabled: busy, style: WF_UI.smallBtn,
            onClick: () => { if (typeof onEditDone === 'function') onEditDone(); },
          }, en ? 'Cancel edit' : '取消编辑') : null,
          h('button', {
            type: 'button', disabled: busy || attachmentsLoading,
            style: { ...WF_UI.btn, borderColor: C.accent, color: C.accent, fontWeight: 600, opacity: (busy || attachmentsLoading) ? 0.6 : 1 },
            onClick: submit,
          }, busy
            ? (editing ? (en ? 'Saving…' : '正在保存…') : (en ? 'Saving attachments…' : '正在保存附件…'))
            : (attachmentsLoading
              ? (en ? 'Loading attachments…' : '正在加载附件…')
              : (editing ? (en ? 'Save changes' : '保存修改') : (en ? 'Confirm' : '确认')))),
        ),
      );
    }
