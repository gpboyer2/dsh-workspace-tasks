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
