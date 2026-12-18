    /** @file 会话任务模型选择器组件。 */

    /** Model chip for one task; inherit mode follows the target session's own model. */
    function WfTaskModelPicker({ value, inherit, lang, portal, onChange, disabled }) {
      const en = lang === 'en';
      const [catalog, setCatalog] = useState(() => wfModelCatalogCache);
      const [open, setOpen] = useState(false);
      const [query, setQuery] = useState('');
      const [pos, setPos] = useState(null);
      const triggerRef = useRef(null);
      const menuRef = useRef(null);
      const searchRef = useRef(null);
      const selected = wfNormalizeModelSelection(value);
      const defaultSelection = wfNormalizeModelSelection(catalog.defaultSelection);
      const effective = selected || (inherit ? null : defaultSelection);
      const entry = wfModelEntry(effective, catalog.groups);
      const orderedGroups = orderModelGroups(catalog.groups);
      const catalogUnavailable = Boolean(catalog.failed) && orderedGroups.length === 0;
      const label = selected
        ? (entry ? entry.modelName : (selected.model || (en ? 'Select model' : '选择模型')))
        : inherit
          ? (en ? 'Follow session' : '跟随会话')
          : (entry
            ? entry.modelName
            : (catalogUnavailable
              ? (en ? 'Models unavailable' : '模型不可用')
              : (catalog.loaded ? (en ? 'Select model' : '选择模型') : (en ? 'Loading models…' : '正在加载模型…'))));
      const effortId = effective && effective.reasoningEffort
        ? effective.reasoningEffort
        : (entry ? entry.defaultEffort : '');
      const effortHit = effortId && entry ? entry.efforts.find((effort) => effort.id === effortId) : null;
      const effortLabel = effortHit ? (effortHit.name || effortHit.id) : (effortId || '');
      let catalogModelCount = 0;
      for (const group of orderedGroups) catalogModelCount += Array.isArray(group.models) ? group.models.length : 0;
      const refresh = () => wfFetchModelCatalog().then((next) => { if (next) setCatalog(next); });
      useEffect(() => {
        let alive = true;
        wfFetchModelCatalog().then((next) => { if (alive && next) setCatalog(next); });
        return () => { alive = false; };
      }, []);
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
        if (disabled || inherit || catalogUnavailable || !triggerRef.current) return;
        const rect = triggerRef.current.getBoundingClientRect();
        const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
        const width = Math.min(320, Math.max(220, vw - 16));
        const left = Math.max(8, Math.min(rect.right - width, vw - width - 8));
        const below = vh - rect.bottom - 8;
        const above = rect.top - 8;
        const placeAbove = below < 280 && above > below;
        const maxHeight = Math.max(180, Math.min(380, placeAbove ? above : below));
        setPos(placeAbove
          ? { left, bottom: vh - rect.top + 4, width, maxHeight }
          : { left, top: rect.bottom + 4, width, maxHeight });
        setQuery('');
        setOpen(true);
        refresh();
      };
      useEffect(() => {
        if (!open) return undefined;
        const timer = setTimeout(() => {
          if (catalogModelCount > 4) {
            const el = searchRef.current;
            if (el && typeof el.focus === 'function') el.focus();
          }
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
      const onMenuKeyDown = (ev) => {
        if (wfIsComposingEvent(ev)) return;
        ev.stopPropagation();
        if (ev.key === 'Escape') {
          ev.preventDefault();
          closeMenu(true);
        }
      };
      const pick = (choice) => {
        onChange(choice);
        closeMenu(true);
      };
      const needle = String(query || '').trim().toLowerCase();
      const filteredGroups = [];
      for (const group of orderedGroups) {
        const name = wfModelGroupName(group, en);
        const models = (Array.isArray(group.models) ? group.models : []).filter((model) => {
          if (!model || !model.id) return false;
          if (!needle) return true;
          return ((model.name || '') + ' ' + model.id + ' ' + name).toLowerCase().indexOf(needle) >= 0;
        });
        if (models.length) filteredGroups.push({ id: group.id, name, models });
      }
      const defaultEntry = wfModelEntry(defaultSelection, catalog.groups);
      const effortOptions = entry ? wfModelEfforts(entry) : [];
      const currentEffort = effortId || (entry ? entry.defaultEffort : '');
      const menu = open && pos ? h(React.Fragment, null,
        h('div', {
          style: { position: 'fixed', inset: 0, zIndex: 8990, background: 'transparent' },
          onMouseDown: () => closeMenu(false),
        }),
        h('div', {
          ref: menuRef,
          role: 'listbox',
          'aria-label': en ? 'Task model' : '任务模型',
          className: 'dsh-wc-model-menu',
          style: {
            position: 'fixed', left: pos.left + 'px', width: pos.width + 'px', zIndex: 9000,
            ...(pos.top !== undefined ? { top: pos.top + 'px' } : {}),
            ...(pos.bottom !== undefined ? { bottom: pos.bottom + 'px' } : {}),
            maxHeight: pos.maxHeight + 'px',
          },
          onKeyDown: onMenuKeyDown,
          onClick: (ev) => ev.stopPropagation(),
        },
          catalogModelCount > 4 ? h('div', { style: { flex: '0 0 auto', margin: '2px 0 3px' } },
            h('input', {
              ref: searchRef, type: 'search', value: query,
              placeholder: en ? 'Search models…' : '搜索模型…',
              'aria-label': en ? 'Search models' : '搜索模型',
              onChange: (ev) => setQuery(ev.target.value),
              style: {
                width: '100%', boxSizing: 'border-box', padding: '5px 7px', border: 'none',
                borderRadius: 'var(--dsw-radius-md)', background: 'transparent',
                color: 'var(--dsw-alias-label-primary)', fontFamily: 'inherit',
                fontSize: '12px', lineHeight: '18px', outline: 'none',
              },
            })) : null,
          h('div', { style: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden' } },
            h('button', {
              type: 'button', role: 'option', 'aria-selected': selected ? 'false' : 'true',
              className: 'dsh-wc-model-option',
              onClick: () => pick(null),
            },
              h('span', { className: 'dsh-wc-model-option-copy' },
                h('span', { className: 'dsh-wc-model-option-name' }, en ? 'Default model' : '默认模型'),
                defaultEntry ? h('span', { className: 'dsh-wc-model-option-meta' }, defaultEntry.modelName) : null),
              selected ? null : h('span', { className: 'dsh-wc-model-check', 'aria-hidden': true }, '✓')),
            filteredGroups.length ? filteredGroups.map((group) => h(React.Fragment, { key: group.id },
              h('div', { className: 'dsh-wc-model-group' }, group.name),
              group.models.map((model) => {
                const active = Boolean(selected && selected.provider === group.id && selected.model === model.id);
                return h('button', {
                  key: group.id + '::' + model.id, type: 'button', role: 'option',
                  'aria-selected': active ? 'true' : 'false',
                  className: 'dsh-wc-model-option',
                  title: model.description || model.name || model.id,
                  onClick: () => {
                    const defaultEffort = model.reasoning && model.reasoning.defaultEffort;
                    pick({
                      provider: group.id, model: model.id,
                      ...(defaultEffort ? { reasoningEffort: defaultEffort } : {}),
                    });
                  },
                },
                  h('span', { className: 'dsh-wc-model-option-copy' },
                    h('span', { className: 'dsh-wc-model-option-name' }, model.name || model.id)),
                  active ? h('span', { className: 'dsh-wc-model-check', 'aria-hidden': true }, '✓') : null);
              }))) : h('div', { className: 'dsh-wc-model-empty' },
                catalogModelCount === 0
                  ? (catalogUnavailable
                    ? (en ? 'Models unavailable.' : '模型不可用')
                    : (catalog.loaded
                      ? (en ? 'No models available.' : '暂无可用模型')
                      : (en ? 'Loading models…' : '正在加载模型…')))
                  : (en ? 'No matching models.' : '没有匹配的模型。'))),
          effortOptions.length ? h('div', { className: 'dsh-wc-model-effort-section' },
            h('div', { className: 'dsh-wc-model-group' }, en ? 'Effort' : '推理等级'),
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', padding: '2px 4px 4px' } },
              effortOptions.map((effort) => {
                const on = currentEffort === effort.id;
                return h('button', {
                  key: effort.id, type: 'button', role: 'option',
                  'aria-selected': on ? 'true' : 'false',
                  className: 'dsh-wc-model-effort' + (on ? ' dsh-wc-model-effort-on' : ''),
                  title: effort.description || effort.name || effort.id,
                  onClick: () => {
                    if (!entry) return;
                    pick({ provider: entry.provider, model: entry.model, reasoningEffort: effort.id });
                  },
                }, effort.name || effort.id);
              }))) : null,
        )) : null;
      const layered = menu && portal ? h(portal, null, menu) : menu;
      const ariaLabel = selected && entry
        ? (en ? 'Task model: ' + entry.modelName : '任务模型：' + entry.modelName)
        : (en ? 'Choose the task model' : '选择任务模型');
      return h(React.Fragment, null,
        h('button', {
          ref: triggerRef, type: 'button', className: 'dsh-wc-model-trigger',
          disabled: disabled || inherit || catalogUnavailable,
          'aria-haspopup': 'listbox', 'aria-expanded': open ? 'true' : 'false',
          'aria-label': ariaLabel,
          title: inherit
            ? (en ? 'Model follows the target session; switch it in that session\'s composer' : '模型沿用目标会话当前的设置，可在目标会话的输入框里切换')
            : catalogUnavailable
              ? (en ? 'The model catalog is unavailable' : '模型目录不可用')
              : (en ? 'Model for this task' : '这个任务使用的模型与推理等级'),
          onClick: (ev) => { ev.stopPropagation(); if (open) closeMenu(false); else openMenu(); },
        },
          h('span', { className: 'dsh-wc-model-label' }, label),
          effortLabel ? h('span', { className: 'dsh-wc-model-effort-label' }, effortLabel) : null,
          h('span', { className: 'dsh-wc-model-chevron', 'aria-hidden': true }, '▾')),
        layered,
      );
    }
