    // === SECTION: constants — tab ids, storage keys, geometry/loop/effect constants, ensureStyles ===
    const TAB_ID = '@local/dsh-workflow-canvas';
    const KIND = 'workflow';
    const WF_QUEUE_PANEL_ID = 'session-jobs';
    const STORAGE_PREFIX = 'dsh-workflow-canvas:v1:';
    const PRESET_KEY = STORAGE_PREFIX + 'presets';
    const PRESET_CHANGE_EVENT = 'dsh-wc-presets-changed';
    const DIRECTION_KEY = STORAGE_PREFIX + 'direction';
    const SHORTCUTS_KEY = STORAGE_PREFIX + 'shortcuts';
    const DEFAULT_SHORTCUTS = {
      addNode: 'Shift+A',
      addComment: 'C',
      duplicate: 'Shift+D',
      delete: 'Delete',
      undo: 'Ctrl+Z',
      redo: 'Ctrl+Shift+Z',
      fitView: '',
      autoLayout: '',
      toggleDir: '',
    };
    const SHORTCUT_ORDER = ['addNode', 'addComment', 'duplicate', 'delete', 'undo', 'redo', 'fitView', 'autoLayout', 'toggleDir'];

    const COMMENT_MIN_W = 180;
    const COMMENT_MIN_H = 96;
    const COMMENT_DEFAULT_W = 260;
    const COMMENT_DEFAULT_H = 148;
    const COMMENT_MAX_W = 4000;
    const COMMENT_MAX_H = 4000;
    const COMMENT_LANE_MIN_W = 180;
    const COMMENT_LANE_MIN_H = 220;
    const COMMENT_HEADER_H = 30;
    const COMMENT_COLORS = [
      { id: 'gray', accent: '#8a8f98', border: 'rgba(138,143,152,0.52)', bg: 'rgba(138,143,152,0.08)', headBg: 'rgba(138,143,152,0.16)' },
      { id: 'blue', accent: '#2f81f7', border: 'rgba(47,129,247,0.54)', bg: 'rgba(47,129,247,0.08)', headBg: 'rgba(47,129,247,0.16)' },
      { id: 'green', accent: '#3fb950', border: 'rgba(63,185,80,0.54)', bg: 'rgba(63,185,80,0.08)', headBg: 'rgba(63,185,80,0.16)' },
      { id: 'amber', accent: '#d29922', border: 'rgba(210,153,34,0.56)', bg: 'rgba(210,153,34,0.08)', headBg: 'rgba(210,153,34,0.16)' },
      { id: 'purple', accent: '#a371f7', border: 'rgba(163,113,247,0.54)', bg: 'rgba(163,113,247,0.08)', headBg: 'rgba(163,113,247,0.16)' },
      { id: 'red', accent: '#e5534b', border: 'rgba(229,83,75,0.54)', bg: 'rgba(229,83,75,0.08)', headBg: 'rgba(229,83,75,0.16)' },
    ];
    const COMMENT_FONT_SIZES = { sm: 12, md: 15, lg: 19 };

    const NODE_W = 216;
    const NODE_H = 234;
    const PORT = 12;
    const SOCKET_BAND_TOP = 176;
    const ROW_H = 18;
    const COND_ROW_H = 20;
    const BRANCH_COLORS = ['#3fb950', '#e5534b', '#2f81f7', '#d29922', '#a371f7', '#39c5cf', '#f778ba', '#f0883e'];
    const LOOP_COLORS = ['#f0883e', '#39c5cf', '#f778ba', '#a371f7', '#d29922'];
    const MAX_LOOP_ITERATIONS = 10;
    const DEFAULT_LOOP_ITERATIONS = 3;
    const CONTENT_W = 2400;
    const CONTENT_H = 1600;
    /** World origin offset: keeps negative node coordinates inside the scroll area. */
    const WORLD_PAD = 2000;

    const FX_KEY = STORAGE_PREFIX + 'fx';
    const FX_LEVELS = ['minimal', 'standard', 'vivid'];
    const PARALLEL_KEY = STORAGE_PREFIX + 'maxParallel';
    const PARALLEL_STEPS = [1, 2, 4, 6, 8];
    const STYLE_ID = 'dsh-workspace-tasks-styles';

    /** Inject scoped CSS keyframes once; never touches host selectors. */
    function ensureStyles() {
      try {
        if (typeof document === 'undefined' || !document.head) return;
        const css = [
          '@keyframes dsh-wc-pulse-ring {',
          '  0%, 100% { box-shadow: 0 0 0 1px rgba(47,129,247,0.45), 0 0 10px rgba(47,129,247,0.16); }',
          '  50% { box-shadow: 0 0 0 2px rgba(47,129,247,0.8), 0 0 18px rgba(47,129,247,0.34); }',
          '}',
          '@keyframes dsh-wc-pulse-vivid {',
          '  0%, 100% { box-shadow: 0 0 0 2px rgba(47,129,247,0.55), 0 0 14px rgba(47,129,247,0.28); }',
          '  50% { box-shadow: 0 0 0 3px rgba(47,129,247,0.92), 0 0 28px rgba(47,129,247,0.52); }',
          '}',
          '@keyframes dsh-wc-dash {',
          '  from { stroke-dashoffset: 28; }',
          '  to { stroke-dashoffset: 0; }',
          '}',
          '@keyframes dsh-wc-shimmer {',
          '  0% { background-position: 200% 0; }',
          '  100% { background-position: -200% 0; }',
          '}',
          '@keyframes dsh-wc-dot {',
          '  0%, 100% { opacity: 1; transform: scale(1); }',
          '  50% { opacity: 0.42; transform: scale(0.82); }',
          '}',
          '@keyframes dsh-wc-list-top {',
          '  0%, 100% { background-position: 0% 50%; }',
          '  50% { background-position: 100% 50%; }',
          '}',
          '.dsh-wc-node { transition: box-shadow 180ms ease, border-color 180ms ease, opacity 180ms ease; }',
          '.dsh-wc-node:hover { box-shadow: 0 4px 16px rgba(0,0,0,0.24); }',
          '.dsh-wc-running-std { animation: dsh-wc-pulse-ring 2.1s ease-in-out infinite; }',
          '.dsh-wc-running-vivid { animation: dsh-wc-pulse-vivid 1.65s ease-in-out infinite; }',
          '.dsh-wc-topbar-vivid { background-size: 220% 100% !important; animation: dsh-wc-shimmer 1.8s linear infinite; }',
          '.dsh-wc-edge-flow { stroke-dasharray: 8 6; animation: dsh-wc-dash 0.8s linear infinite; }',
          '.dsh-wc-dot-live { display: inline-block; animation: dsh-wc-dot 1.5s ease-in-out infinite; }',
          '@keyframes dsh-wc-started {',
          '  0%, 100% { color: #2ea043; background: rgba(63,185,80,0.08); box-shadow: inset 0 0 0 1px rgba(63,185,80,0.18); }',
          '  45% { color: #56d364; background: rgba(63,185,80,0.16); box-shadow: inset 0 0 0 1px rgba(63,185,80,0.32), 0 0 6px rgba(63,185,80,0.18); }',
          '}',
          '.dsh-wc-status-started {',
          '  display: inline-block; padding: 1px 5px; border-radius: 999px;',
          '  color: #3fb950; background: rgba(63,185,80,0.12);',
          '  box-shadow: inset 0 0 0 1px rgba(63,185,80,0.24);',
          '  animation: dsh-wc-started 2.4s ease-in-out infinite;',
          '}',
          '@media (prefers-reduced-motion: reduce) { .dsh-wc-status-started { animation: none; } }',
          // 页脚动作共用容器的上边框样式。
          '.dsh-wc-footer-list {',
          '  position: relative;',
          '}',
          '.dsh-wc-footer-list::before {',
          '  content: ""; position: absolute; left: 0; right: 0; top: 0; height: 2px;',
          '  border-radius: 2px; pointer-events: none;',
          '  background: linear-gradient(90deg, rgba(96,165,250,0.5) 0%, rgba(139,92,246,0.5) 35%, rgba(56,189,248,0.5) 70%, rgba(96,165,250,0.5) 100%);',
          '  background-size: 240% 100%;',
          '  animation: dsh-wc-list-top 5.2s ease-in-out infinite;',
          '}',
          '.dsh-wc-queue-entry:hover { background: var(--dsw-alias-interactive-bg-hover-solid); }',
          // 任务输入框：沿用 DSH 官方输入框（InputBar）的设计令牌与几何尺寸，主题切换自动生效。
          '.dsh-wc-composer {',
          '  box-sizing: border-box; position: relative; display: flex; flex-direction: column;',
          '  gap: 12px; width: 100%; padding-top: 8px;',
          '  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);',
          '  border-radius: var(--dsw-radius-panel); background: var(--dsw-specific-input-major);',
          '  color: var(--dsw-alias-label-primary); box-shadow: var(--dsw-elevation-soft);',
          '  font-size: var(--dsh-content-font-size, 14px);',
          '  line-height: calc(24px + var(--dsh-content-font-delta, 0px));',
          '}',
          '.dsh-wc-composer-drag { box-shadow: 0 0 0 2px var(--dsw-alias-state-business-primary), var(--dsw-elevation-soft); }',
          '.dsh-wc-composer-rail {',
          '  display: flex; align-items: stretch; gap: 10px; min-width: 0;',
          '  padding: 2px 10px 0; margin-bottom: -6px;',
          '  overflow-x: auto; overflow-y: hidden; scrollbar-width: none;',
          '}',
          '.dsh-wc-composer-rail::-webkit-scrollbar { display: none; }',
          '.dsh-wc-composer-rail-item { flex: none; height: 64px; }',
          '.dsh-wc-composer-input {',
          '  display: block; box-sizing: border-box; width: 100%;',
          '  min-height: 36px; max-height: 336px; padding: 4px 14px 0;',
          '  border: 0; outline: none; resize: none; background: transparent;',
          '  color: var(--dsw-alias-label-primary); caret-color: var(--dsw-alias-state-business-primary);',
          '  font-family: var(--dsw-font-family); font-size: inherit; line-height: inherit; overflow-y: auto;',
          '}',
          '.dsh-wc-composer-input::placeholder { color: var(--dsw-alias-label-caption); opacity: 1; }',
          '.dsh-wc-composer-row {',
          '  display: flex; align-items: center; justify-content: space-between;',
          '  gap: 12px; padding: 4px 8px 8px; min-width: 0;',
          '}',
          '.dsh-wc-composer-tools, .dsh-wc-composer-trailing { display: flex; align-items: center; gap: 12px; min-width: 0; }',
          '.dsh-wc-composer-trailing { flex: none; margin-left: auto; }',
          '.dsh-wc-composer-add, .dsh-wc-composer-primary {',
          '  display: grid; place-items: center; flex: none;',
          '  width: 32px; height: 32px; padding: 0; border: none; border-radius: 999px; cursor: pointer;',
          '}',
          '.dsh-wc-composer-add { background: var(--dsw-specific-selector); color: var(--dsw-alias-label-primary); }',
          '.dsh-wc-composer-add:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-solid); }',
          '.dsh-wc-composer-add:disabled { opacity: 0.5; cursor: default; }',
          '.dsh-wc-composer-primary {',
          '  background: var(--dsw-alias-button-info-fill); color: var(--dsw-alias-label-on-color);',
          '  transition: background-color 100ms ease;',
          '}',
          '.dsh-wc-composer-primary:hover:not(:disabled) { background: var(--dsw-alias-button-info-hover); }',
          '.dsh-wc-composer-primary:disabled { opacity: 0.4; cursor: default; }',
          '.dsh-wc-composer-primary[data-busy] { opacity: 1; cursor: progress; }',
          '.dsh-wc-composer-spinner { animation: dsh-wc-composer-sending 800ms linear infinite; }',
          '@keyframes dsh-wc-composer-sending { to { transform: rotate(360deg); } }',
          '@media (prefers-reduced-motion: reduce) { .dsh-wc-composer-spinner { animation-duration: 2400ms; } }',
          '.dsh-wc-composer-cancel {',
          '  padding: 4px 6px; border: none; border-radius: var(--dsw-radius-sm);',
          '  background: transparent; color: var(--dsw-alias-label-secondary);',
          '  font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer;',
          '}',
          '.dsh-wc-composer-cancel:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }',
          '.dsh-wc-composer-cancel:disabled { opacity: 0.5; cursor: default; }',
          '.dsh-wc-composer-file {',
          '  position: relative; display: inline-flex; align-items: center; gap: 10px;',
          '  width: 240px; height: 64px; padding: 0 12px; box-sizing: border-box;',
          '  border: 0.5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg);',
          '  background: var(--dsw-specific-input-major, transparent); text-align: left;',
          '}',
          '.dsh-wc-composer-file-icon {',
          '  display: inline-flex; align-items: center; justify-content: center; flex: none;',
          '  width: 28px; height: 28px; box-sizing: border-box;',
          '  border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px;',
          '  color: var(--dsw-alias-label-tertiary); font-size: 8px; font-weight: 600; letter-spacing: 0.02em;',
          '}',
          '.dsh-wc-composer-file-body { display: flex; flex: 1; flex-direction: column; min-width: 0; padding: 8px 0; }',
          '.dsh-wc-composer-file-name {',
          '  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;',
          '  color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 500; line-height: 22px;',
          '}',
          '.dsh-wc-composer-file-meta {',
          '  overflow: hidden; white-space: nowrap; text-overflow: ellipsis;',
          '  color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 15px;',
          '}',
          '.dsh-wc-composer-image { position: relative; width: 64px; height: 64px; }',
          '.dsh-wc-composer-thumb {',
          '  display: block; width: 64px; height: 64px; padding: 0; overflow: hidden; box-sizing: border-box;',
          '  border: 0.5px solid var(--dsw-alias-border-l2-darkmode-thin);',
          '  border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-interactive-bg-hover);',
          '}',
          '.dsh-wc-composer-thumb img { display: block; width: 100%; height: 100%; object-fit: cover; }',
          '.dsh-wc-composer-remove {',
          '  position: absolute; top: 6px; right: 6px; z-index: 1;',
          '  display: grid; place-items: center; width: 18px; height: 18px; padding: 0;',
          '  border: none; border-radius: 999px; cursor: pointer; line-height: 1; font-size: 12px;',
          '  background: var(--dsw-alias-button-contrast-fill); color: var(--dsw-alias-label-primary-inverted);',
          '  opacity: 0; transition: opacity 0.2s ease-in-out;',
          '}',
          '.dsh-wc-composer-remove-image { top: 4px; right: 4px; }',
          '.dsh-wc-composer-file:hover .dsh-wc-composer-remove,',
          '.dsh-wc-composer-image:hover .dsh-wc-composer-remove,',
          '.dsh-wc-composer-remove:focus-visible { opacity: 1; }',
          '@media (hover: none), (pointer: coarse) { .dsh-wc-composer-remove { opacity: 1; } }',
          '@media (prefers-reduced-motion: reduce) { .dsh-wc-composer-remove { transition: none; } }',
          // 任务输入框的模型座：触发片样式与官方 composer 的模型按钮一致。
          '.dsh-wc-model-trigger {',
          '  display: flex; align-items: center; gap: 4px; min-width: 0; max-width: 180px;',
          '  flex: 0 1 auto; height: 28px; padding: 0 4px 0 8px; border: none;',
          '  border-radius: var(--dsw-radius-sm); outline: none; background: transparent;',
          '  color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 20px;',
          '  font-weight: 400; cursor: pointer;',
          '}',
          '@media (hover: hover) { .dsh-wc-model-trigger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }',
          '.dsh-wc-model-trigger:focus-visible:not(:disabled) {',
          '  box-shadow: 0 0 0 2px var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
          '}',
          '.dsh-wc-model-trigger:disabled { color: var(--dsw-alias-label-dimmed, var(--dsw-alias-label-tertiary)); cursor: default; }',
          '.dsh-wc-model-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
          '.dsh-wc-model-effort-label {',
          '  flex-shrink: 1000; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;',
          '  color: var(--dsw-alias-label-caption);',
          '}',
          '.dsh-wc-model-chevron { flex: 0 0 auto; color: var(--dsw-alias-label-caption); font-size: 9px; line-height: 1; }',
          '.dsh-wc-model-menu {',
          '  box-sizing: border-box; display: flex; flex-direction: column; padding: 4px; outline: none;',
          '  border: 0; border-radius: var(--dsw-radius-md); background: var(--dsw-specific-menu);',
          '  box-shadow: var(--dsw-elevation-prominent); color: var(--dsw-alias-label-primary);',
          '  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);',
          '  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);',
          '  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);',
          '}',
          '.dsh-wc-model-group {',
          '  flex: 0 0 auto; padding: 6px 8px; font-size: 12px; line-height: 18px;',
          '  color: var(--dsw-alias-label-tertiary);',
          '}',
          '.dsh-wc-model-option {',
          '  display: flex; align-items: center; gap: 6px; width: 100%; min-height: 34px;',
          '  padding: 5px 7px; border: none; border-radius: var(--dsw-radius-md); outline: none;',
          '  background: transparent; color: inherit; text-align: left; cursor: pointer;',
          '  font-size: 13px; line-height: 20px;',
          '}',
          '.dsh-wc-model-option:hover, .dsh-wc-model-option:focus-visible { background: var(--dsw-alias-interactive-bg-hover); }',
          '.dsh-wc-model-option-copy { display: flex; flex: 1; flex-direction: column; min-width: 0; }',
          '.dsh-wc-model-option-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
          '.dsh-wc-model-option-meta { color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 15px; }',
          '.dsh-wc-model-check { flex: 0 0 auto; color: var(--dsw-alias-state-business-primary); font-size: 12px; }',
          '.dsh-wc-model-empty { padding: 10px 8px; color: var(--dsw-alias-label-tertiary); font-size: 12px; line-height: 18px; text-align: center; }',
          '.dsh-wc-model-effort-section {',
          '  flex: 0 0 auto; margin-top: 3px; padding-top: 3px;',
          '  border-top: 1px solid var(--dsw-alias-border-l2);',
          '}',
          '.dsh-wc-model-effort {',
          '  padding: 4px 10px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px;',
          '  background: transparent; color: var(--dsw-alias-label-secondary);',
          '  font-size: 12px; line-height: 16px; cursor: pointer;',
          '}',
          '.dsh-wc-model-effort:hover { background: var(--dsw-alias-interactive-bg-hover); }',
          '.dsh-wc-model-effort-on { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); font-weight: 600; }',
        ].join('\n');
        const existing = document.getElementById(STYLE_ID);
        if (existing) {
          if (existing.textContent !== css) existing.textContent = css;
          return;
        }
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = css;
        document.head.appendChild(style);
      } catch (_e) { /* non-DOM or restricted host */ }
    }

    // One socket per channel type: a link can only join the same type.
    const SOCKET_TYPES = [
      { id: 'prompt', label: 'prompt', color: '#8a8f98' },
      { id: 'structured', label: 'structured', color: '#2f81f7' },
      { id: 'session-ref', label: 'session', color: '#a371f7' },
    ];

    /** Fallback effort ids when the model catalog carries no reasoning metadata. */
    const REASONING_FALLBACK = ['low', 'medium', 'high'];

    const LANG_KEY = STORAGE_PREFIX + 'lang';
    const LANG_CHANGE_EVENT = 'dsh-wc-lang-changed';
    const STARTER_COLLAPSED_KEY = STORAGE_PREFIX + 'starterCollapsed';
