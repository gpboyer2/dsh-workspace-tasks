    /** @file 会话任务输入组件。 */

    function WfJobComposer({ workspaceId, anchorSessionId, anchorSessionTitle, lang }) {
      const en = lang === 'en';
      const wsSnap = useWfWorkspaces();
      const sessionsSnap = useWfSessionsList();
      const jobs = useWfJobs();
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
      const jobChoices = jobs.filter((j) => j && j.workspaceId === workspaceId && j.status !== 'failed' && j.status !== 'cancelled')
        .slice().sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
      const inheritOptions = [
        ...sessionChoices.map((s) => ({ value: 'session:' + s.id, kind: 'session', id: s.id })),
        ...jobChoices.map((j) => ({ value: 'job:' + j.id, kind: 'job', id: j.id })),
      ];
      const canInherit = inheritOptions.length > 0;
      const composerDefaults = wfJobComposerDefaults(anchorSessionId);
      const [sessionMode, setSessionMode] = useState(composerDefaults.sessionMode);
      const [inheritTarget, setInheritTarget] = useState(composerDefaults.inheritTarget);
      const [relation, setRelation] = useState(composerDefaults.relation);
      const [afterSessionId, setAfterSessionId] = useState(composerDefaults.afterSessionId);
      const [prompt, setPrompt] = useState('');
      const [err, setErr] = useState('');
      const [attachments, setAttachments] = useState([]);
      const [busy, setBusy] = useState(false);
      const [dragOver, setDragOver] = useState(false);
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
      }, [sessionMode, inheritTarget, relation, afterSessionId, anchorSessionId, jobChoices.length, sessionChoices.length, inheritOptions.length]);
      useEffect(() => () => {
        for (const att of attachmentsRef.current) {
          if (att && att.previewUrl) {
            try { URL.revokeObjectURL(att.previewUrl); } catch (_e) { /* ignore */ }
          }
        }
        attachmentsRef.current = [];
      }, []);
      const revokeDraftPreview = (att) => {
        if (att && att.previewUrl) {
          try { URL.revokeObjectURL(att.previewUrl); } catch (_e) { /* ignore */ }
        }
      };
      const addDraftFiles = (files) => {
        if (busy) return;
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
      const jobSessionLabel = (j) => (en ? 'Task #' : '任务 #') + j.seq + (en ? ' session' : ' 的会话') + (j.sessionId ? '' : (en ? ' (pending)' : '（待创建）'));
      const submit = async () => {
        if (submitRef.current) return;
        const text = String(prompt || '').trim();
        if (!text && !attachments.length) { setErr(en ? 'Write the task, or attach a file.' : '请写任务内容，或添加附件。'); return; }
        if (!workspace) { setErr(en ? 'Workspace is unavailable.' : '工作区不可用。'); return; }
        let input;
        if (sessionMode === 'inherit') {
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
          if (relation === 'afterSession') {
            if (!afterSessionId) { setErr(en ? 'Pick the session to wait for.' : '请选择要等待的会话。'); return; }
            if (!sessionChoices.some((s) => s.id === afterSessionId)) { setErr(en ? 'That session is no longer available.' : '这个会话已不可用。'); return; }
          }
          const afterTitle = relation === 'afterSession' ? (wfSessionTitleOf(sessionsSnap, afterSessionId, '')) : '';
          input = {
            workspaceId, workspaceTitle: wfWorkspaceLabel(workspace), prompt: text, attachments,
            sessionMode: 'new', relation,
            afterSessionId: relation === 'afterSession' ? afterSessionId : '',
            afterSessionTitle: afterTitle,
            lang: en ? 'en' : 'zh', sourceSessionId: anchorSessionId || '',
          };
        }
        submitRef.current = true;
        setBusy(true);
        setErr('');
        const attachCount = attachments.length;
        try {
          const job = await wfCreateJob(input);
          setPrompt('');
          clearDraftAttachments();
          const extra = attachCount
            ? (en ? ' (' + attachCount + ' attachment' + (attachCount === 1 ? '' : 's') + ')' : '（含 ' + attachCount + ' 个附件）')
            : '';
          wfNotify((en ? 'Task #' : '任务 #') + job.seq + (en ? ' added.' : ' 已添加。') + extra);
        } catch (error) {
          setErr(wfErrText(error));
        } finally {
          submitRef.current = false;
          setBusy(false);
        }
      };
      const selectStyle = WF_UI.input;
      return h('div', {
        style: { ...WF_UI.composer, borderColor: dragOver ? C.accent : C.border },
        onDragEnter, onDragOver, onDragLeave, onDrop,
        onPaste: (e) => { if (!busy) onPaste(e); },
      },
        h('div', { style: WF_UI.composerTitle }, en ? 'Add a session task' : '添加会话任务'),
        h('div', { style: WF_UI.hint },
          en ? 'Queue in an existing session means continue in that exact session (same context, no subagent). Tasks without a dependency run in parallel; tasks waiting for a session are serial.'
            : '原会话中排队 = 在那个会话里接着干，同一份上下文，不新开子代理。没设依赖的任务并行；设了「等某个会话结束」的任务串行。',
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', margin: '9px 0 4px' } },
          h('label', { style: { ...WF_UI.label, margin: 0 } }, en ? 'What to do' : '任务内容'),
          h('button', {
            type: 'button', style: WF_UI.smallBtn, disabled: busy,
            title: en ? 'Attach images or files; you can also paste or drop them' : '添加图片或文件；也可以直接粘贴或拖入',
            onClick: pickDraftFiles,
          }, en ? '+ Attach' : '＋ 附件'),
        ),
        h('input', {
          type: 'file', multiple: true, ref: fileInputRef, style: { display: 'none' }, disabled: busy,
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
        h('div', { style: WF_UI.label }, en ? 'Session' : '会话'),
        h('label', { style: WF_UI.radioRow },
          h('input', { type: 'radio', name: 'wf-session-mode', checked: sessionMode === 'new', onChange: () => setSessionMode('new') }),
          h('span', null, en ? 'New session' : '新会话'),
        ),
        h('label', { style: { ...WF_UI.radioRow, opacity: canInherit ? 1 : 0.5 } },
          h('input', {
            type: 'radio', name: 'wf-session-mode', checked: sessionMode === 'inherit', disabled: !canInherit,
            onChange: () => { if (canInherit) setSessionMode('inherit'); },
          }),
          h('span', null, en ? 'Queue in an existing session' : '原会话中排队', canInherit ? '' : (en ? ' (no session or task yet)' : '（还没有可排队的会话或任务）')),
        ),
        sessionMode === 'inherit' ? h('div', { style: { marginLeft: '20px' } },
          h('select', {
            style: selectStyle, value: inheritTarget,
            onChange: (e) => { setInheritTarget(e.target.value); setErr(''); },
          },
            sessionChoices.length ? h('optgroup', { label: en ? 'Sessions' : '会话' },
              sessionChoices.map((s) => h('option', { key: s.id, value: 'session:' + s.id }, sessionSelectLabel(s))),
            ) : null,
            jobChoices.length ? h('optgroup', { label: en ? 'Earlier tasks' : '前面的任务' },
              jobChoices.map((j) => h('option', { key: j.id, value: 'job:' + j.id }, jobSessionLabel(j))),
            ) : null,
          ),
          h('div', { style: WF_UI.hint },
            en ? 'This task is serial: it queues in that session (waiting for its current work to finish; picking an earlier task waits for that task to enter the session first).'
              : '这是串行：会在那个会话里排队接着执行（会话在跑就等这一轮结束；接在前面任务后面会等它的提示进入会话后接着跑）。',
          ),
        ) : h('div', { style: { marginLeft: '20px' } },
          h('label', { style: WF_UI.radioRow },
            h('input', { type: 'radio', name: 'wf-relation', checked: relation === 'now', onChange: () => setRelation('now') }),
            h('span', null, en ? 'Parallel · start now' : '并行 · 立即开始'),
          ),
          h('label', { style: { ...WF_UI.radioRow, opacity: sessionChoices.length ? 1 : 0.5 } },
            h('input', {
              type: 'radio', name: 'wf-relation', checked: relation === 'afterSession', disabled: !sessionChoices.length,
              onChange: () => { if (sessionChoices.length) { setRelation('afterSession'); if (!afterSessionId) setAfterSessionId(sessionChoices[0].id); } },
            }),
            h('span', null, en ? 'Serial · wait for a session to finish' : '串行 · 等某个会话结束后'),
          ),
          relation === 'afterSession' ? h('select', {
            style: selectStyle, value: afterSessionId,
            onChange: (e) => { setAfterSessionId(e.target.value); setErr(''); },
          }, sessionChoices.map((s) => h('option', { key: s.id, value: s.id },
            (en ? 'Session · ' : '会话 · ') + s.title + (s.archived ? (en ? ' · archived' : ' · 已归档') : '') + (s.id === anchorSessionId ? (en ? ' · this session' : ' · 本会话') : '')))) : null,
        ),
        err ? h('div', { style: { color: '#e5534b', fontSize: '11px', marginTop: '8px', whiteSpace: 'pre-wrap' } }, err) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '6px', marginTop: '10px' } },
          h('button', {
            type: 'button', disabled: busy,
            style: { ...WF_UI.btn, borderColor: C.accent, color: C.accent, fontWeight: 600, opacity: busy ? 0.6 : 1 },
            onClick: submit,
          }, busy ? (en ? 'Saving attachments…' : '正在保存附件…') : (en ? 'Run task' : '执行任务')),
        ),
      );
    }
