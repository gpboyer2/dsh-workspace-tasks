# DSH Workspace Tasks

> Deeply customized from [@Wasabi2575](https://github.com/Wasabi2575)'s [dsh-workflow-canvas](https://github.com/Wasabi2575/dsh-workflow-canvas). Thanks to the original author for laying the foundation.

[![CI](https://github.com/gpboyer2/dsh-workspace-tasks/actions/workflows/test.yml/badge.svg)](https://github.com/gpboyer2/dsh-workspace-tasks/actions/workflows/test.yml)
[![DSH](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.1-2f81f7)](https://github.com/gpboyer2/dsh-workspace-tasks)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

English | [中文](README.zh.md) | [Mechanism & Architecture](docs/MECHANISM.md)

Run and schedule DeepSeek Harness session tasks from a workspace-first sidebar panel: send a task to a new or existing session, run it in parallel or after another session or task finishes, and attach screenshots or files. The original visual multi-agent workflow canvas remains available as **Advanced canvas**.

The **Advanced canvas** turns multi-agent orchestration in DSH into a visual node graph: each card is an AI role, each wire defines who feeds whom, and pressing **● ON** lets you run the whole pipeline straight from chat.

- **Real parallelism**: Independent nodes run concurrently (default 4, configurable 1–8 under `⋯`), and newly unblocked downstream nodes start the instant their inputs finish.
- **Conditional branching & controlled retry loops**: Drop a **Condition** node anywhere to route downstream (`✓ Yes` / `✕ No` or multi-way `switch/case`), or wire a branch back upstream (or right-click selected nodes → **`↺ Create loop`**) for bounded feedback-driven retries that circuit-break to Lead when exhausted.
- **Human-in-the-loop**: Drop a **Lead** card anywhere in the flow to pause automatically for your decision before continuing.
- **Zero black box**: Click any subagent card to open its live chat transcript and inspect its exact output.
- **Don't want to draw by hand?** Describe the workflow in one sentence in chat — the agent sketches the graph for you and can patch it in place anytime.

![Workflow canvas overview](docs/images/canvas-demo.png)

## Installation

Requires DeepSeek Harness **0.3.0-rc.1** or newer within the 0.3.x line (`engines.dsh: "^0.3.0-rc.1"`).

- **From GitHub** — install `github:gpboyer2/dsh-workspace-tasks#<commit>` via `plugin_manager` (`install_bundle`), or clone this repo and install it through **Plugins → Add plugin** pointing at the local folder.

Once enabled, open the **`Workflow`** tab in the right sidebar.

---

## Usage

### 0. Session tasks (main flow)

Opening the **Workflow** tab in the right sidebar starts at a **workspace card wall** (workspace name, path, session count and running count).

The DSH left sidebar foot (next to "Scheduled tasks") has a **Queued** button showing the live count of waiting/starting tasks; click it to open the **Session task flow** in the center. It reuses the workflow canvas to show all stored session tasks (including finished and started history). Each workspace gets its own lane; independent chains sit side by side at the same level, and inside each chain newer tasks sit above older ones with branches side by side, with arrows pointing from a prerequisite to the task that follows it. Lanes sit side by side. The page reuses the **Active / All tasks / Archived** filter. Nodes are tasks or sessions; a removed task stays as a deleted mask while its chain still has a live task, and the whole chain disappears once every task in it is removed. Clicking a waiting task locates and opens its editor; clicking a session opens that session. Waiting task rows, cards and canvas nodes all offer the same three actions: **New task after it**, **Queue in its session**, and **Now**. The sidebar number still counts only queued/starting tasks, and the entry shows "Queued" with no number when that count is zero.

- Click a workspace to open its **session list**. Archived sessions are hidden by default; switch between **Active**, **All**, and **Archived**. Waiting serial tasks are listed there too, and clicking one opens it for editing.
- Click a session row to open its **Session tasks** panel. The **Canvas** button at the row's right opens that session's **Advanced canvas** (the original workflow graph).
- A plugin shortcut icon sits among the session header's right-side utilities; clicking it opens/focuses Workflow and anchors the session-task panel to the current session, without expanding the right sidebar and hunting for the plugin tab first. When the sidebar is already expanded with Workflow active, clicking the icon again collapses the right sidebar.
- A session task asks two dimensions, in this fixed order:
  - **Run mode** (first): `Start now`, or `Wait for [target] to finish`. Starting now runs immediately in a new session; waiting first picks a target (a session or an earlier task, defaulting to this session) in an inline searchable combobox that filters by name or id, shows ids in its options, and is width-capped instead of filling the row.
  - **Where it runs** (second, cascading): `Start now` has only `New session`, selected automatically; `Wait for [target] to finish` can pick `New session` (start fresh after the target finishes) or `in [target]` (continue in the chosen session / chosen task's session with the same context, no new subagent). The wait target and destination are two simultaneous, independent searchable comboboxes, each inline in its option row; they are never mutually exclusive.
  - **Defaults**: entering the task panel from a session starts at **Wait for this session to finish** + **New session**; the workspace task board starts at **Start now** + **New session** (automatic). Both can be changed.
- Task content accepts pasted screenshots (Ctrl/Cmd+V), files dropped from the OS, an original image dragged from a DSH message, or the round **+** button in the composer; images/files are stored with the task and sent to the target session when it starts. Attachment-only tasks (no text) are supported too.
- New-session tasks get a model button in the composer toolbar next to send: pick a model and reasoning effort, stored with the task and applied to the new session when it starts. (DSH's session model selection also updates the default model for future sessions.) Tasks queued into an existing session follow that session's current model (switch it in that session's own composer).
- Tasks are listed newest sequence first (latest at the top) and start automatically when their dependencies are satisfied. The UI does not force-navigate to another session; you can open the target session, cancel a waiting task, or remove a finished task. Waiting tasks resume after a page reload, and multiple tabs will not create two sessions for one task. Click a waiting task card or its waiting row in the session list to edit its content, attachments, session source and wait target in place; it keeps waiting after saving. Every waiting row and waiting card also has direct **New task after it** and **Queue in its session** actions that prefill the composer with “new session after this task” or “queue in the session this task will create”. As soon as a task has created its target session, its card offers **Open session**, even while the status still reads “starting”. A session created by a new-session task is attached to the task's workspace, and the workspace view is refreshed immediately so the session never appears without a workspace.
- A task card now shows the real outcome of its own session turn: **starting** while the prompt is being sent, **started** while that turn is still running, and **done** when the turn that claimed the task message completes. A failed turn shows **failed** with the reason, and a stopped turn shows **cancelled**. This remains correct after a page reload, and serial tasks waiting for that task proceed once it ends and its session is idle. While a task panel is open, task cards, the queued count and the queued canvas keep reconciling localStorage, so a finished prerequisite or a started successor shows up without refreshing the page.
- A session created by a new-session task is attached to the task's workspace, the workspace view is refreshed immediately, and the session is placed at the front of the sidebar's manual order for that workspace. Without that last step, a background-created session lands behind “show the rest” in a workspace with many sessions; a serial task that creates its session only after its dependency finishes would then seem to never appear in the left Workspace list.
- Use `Session tasks` / `+ New task` on the workspace page to add tasks without picking a session first (defaults to a new session).
- **Advanced canvas** keeps the original workflow graph, Lead/subagent/condition nodes and the original run behavior behind an explicit entry. Its built-in “Analyze / Execute” sample nodes remain, but they are no longer part of the session-task main flow.

The two solve different problems: session tasks answer “which session runs this, and does it run in parallel or wait for another task?”; the advanced canvas preserves the original project's question of “how do I organize a multi-agent graph with Lead, subagents, conditions and loops?” They share the Workflow entry, but should not be mixed up.

### 1. Node types

There are four node types on the canvas (Entry Lead, Subagent, Lead, Condition):

| Node | Description |
|---|---|
| <img src="docs/images/node-entry-en.png" width="220" alt="Entry Lead node" /> | **Entry Lead (start node, always present)**<br>• The starting point of the graph — **right-side output sockets only**.<br>• Write the overall goal in **Task**, or leave it blank and send your prompt directly in chat once the canvas is **● ON**.<br>• Every node that should run must be reachable from here. |
| <img src="docs/images/node-subagent-en.png" width="220" alt="Subagent node" /> | **Subagent (green top bar — runs in an isolated child session)**<br>• **Model / Reasoning**: Configure model and reasoning effort per node.<br>• **Scope**: `standard` (all tools) or `minimal` (read-only thinking — disables file edits and web), bounded by the main chat's permission mode.<br>• **Fallback**: Automatically retries once on another model if the primary one fails.<br>• **Memory**: Flip **on** to enable the session dropdown beside it (**Latest** or pin any past run `#1 / #2`; muted when off).<br>• **Role**: Edit inline or click `⤢` to open a larger editor. |
| <img src="docs/images/node-lead-en.png" width="220" alt="Lead node" /> | **Lead (blue top bar — runs directly in the main conversation)**<br>• **Never spawned** — handled by your main chat itself.<br>• **Mid-flow** (e.g. `Lead Pick`): pauses with `⏸ Ready` once upstream finishes so you can decide before downstream starts.<br>• **Main-conversation stage chains (`Lead → Lead`)**: chain Lead nodes directly as lightweight human-in-the-loop gates or multi-step guidance with zero subagent spawns — just fill in **Role** (only blank-role solo Lead nodes without subagent upstream render dashed and are skipped).<br>• **End-of-flow** (e.g. `Lead Review`): delivers the final summary in one shot without an extra round-trip. |
| <img src="docs/images/node-condition-en.png" width="220" alt="Condition node" /> | **Condition (amber top bar — lightweight read-only judge for `if/else`, `switch/case` & parallel multi-match)**<br>• Runs as a dedicated lightweight read-only subagent with **Model / Reasoning / Fallback** controls; both the overall rule and every individual branch have a `⤢` button to open a larger editor.<br>• Starts with inline editable **`Yes` / `No`** branches; click **`+ Case`** to add more named branches freely (e.g. `Pass / Minor Fix / Rewrite / Other`).<br>• Toggle **`Single`** (pick at most 1 best match) vs **`Multi`** (run all matching branches in parallel); if none match or the condition node itself fails, it never guesses a branch — it skips intermediate branches and hands off to the nearest downstream Lead (or halts cleanly for `retryFailed: true`). |

Load a built-in template from **`☰ Presets`**, or press **`Shift+A`** anywhere on the canvas to add a node (`⋯` also provides `⊞ Auto layout` and `✕ Clear canvas`):

![Add a node with Shift+A and connect it](docs/images/add-node-shift-a.gif)

---

### 2. Links and data flow

**Drag from a right-side output socket on an upstream node to the universal left input (`in`) on a downstream node** to pass results forward — every non-entry node has a single universal input that automatically inherits the wire type and colour from its source output.

Output socket colour indicates the channel type:
| Colour | Type | Description |
|---|---|---|
| Grey | `prompt` | Passes plain-text output downstream |
| Blue | `structured` | Passes a JSON object; the upstream node is automatically asked for structured output |
| Purple | `session` | Continues inside the upstream child session without reloading context |

- **Disconnect & right-click menus**: **Right-click any node, edge, or blank canvas** to open a context menu (edit role, manage refs, duplicate/delete, insert a subagent/condition directly onto a wire, add nodes, auto-layout, undo); **right-drag across any wire** still cuts links cleanly without conflict.
- **Visual hints & pre-run validation**: Unreachable or dangling inactive nodes render **dashed** and are skipped automatically; nodes missing an outgoing wire show a yellow reminder (legal terminal steps still run normally); forward cycles and broken controlled loops are caught with actionable errors before execution. See [Mechanism & Architecture](docs/MECHANISM.md) for the full reachability & pruning specification.

![Right-drag to cut a link and re-wire](docs/images/connect-and-cut.gif)

---

### 3. Per-node settings

Every subagent node can be configured independently:
- **Model & Reasoning**: Assign different models and effort levels per step. The model dropdown **syncs live with DSH Settings**, automatically resets incompatible reasoning effort when switching models, and retries once with default effort if a provider rejects `UNSUPPORTED_REASONING_EFFORT`. Unset model/reasoning shows **Default** (follows the main chat); explicit models show DSH's real effort name (DeepSeek's declared default such as `High`, or `Default` when OpenAI declares none).
- **Scope**: `standard` (all tools) or `minimal` (read-only thinking). *Bounded by the main chat's permission mode.*
- **Fallback**: Retries once on another model when the primary model fails.
- **Memory**: Reuses a past child session across runs and restarts, with a dropdown to pick **Latest** or a specific run.

![Configure model, reasoning, scope, fallback and memory per node](docs/images/node-config.gif)

---

### 4. Conditional branching, dynamic pruning & retry loops

Drop a **Condition** node anywhere in the graph to route downstream automatically or loop back with feedback on failure:

- Supports default binary **`Yes / No`**, multi-way **`switch/case`** via **`+ Case`** (e.g. `Pass / Minor Fix / Rewrite`), and **`Single / Multi`** match modes.
- Unchosen branches are pruned automatically without spawning; if zero branches match or the condition node itself fails, it never guesses — it skips intermediate branches and hands off to the nearest downstream Lead.
- Once judged, matched branch boxes highlight green directly on the condition card while unchosen branch edges and skipped nodes dim automatically; if a condition fails or matches zero branches, a warning verdict pill appears under the card (click to inspect the full reason).
- **Controlled retry loops (`↺`)**:
  - **Two ways to create**: Select one or more connected nodes → right-click **`↺ Create loop`** (auto-inserts a lightweight condition gate if the tail is a regular subagent), or drag a condition branch wire directly back to a strict ancestor node.
  - **Clear visuals, live progress & free limit control**: Loop members get a color-coded outer dashed outline & `↺` badge (never clashing with running/done/failed borders), connected by an outer bypass rail; idle midpoint pills show **`↺ ×3`** (click to adjust max retries `1–10` or remove the loop), switching immediately during Round 1 to live **`↺ 0/N`** progress (hover for dual-metric `Round R/T (k/N retries)`), highlighting red **`↺ Exhausted N/N`** on circuit-break, and staying consistent across pills, node badges, Run Summary, and `canvas_workflow`'s `loops` payload (preserving final counts after stop or completion).
  - **Feedback & circuit-break**: Retries reset only strict loop members (bypass nodes are never re-run), inject the condition's rejection reason while reusing healthy warm sessions, and circuit-break at max retries by handing all round summaries to the nearest downstream Lead.
- **Per-node & global `+ Refs` list**: Click **`+ Refs`** in the top-right title bar of any node (Entry Lead global refs, downstream Leads, Subagents, or Condition nodes) to attach up to 16 reference file paths, URLs, or constraints — deduplicated and injected into prompts automatically at run time.
- **Comment frames & standalone notes (`C` / right-click)**: Select nodes and press `C` (or right-click **`💬 Group with comment`**) to wrap them in a real-time geometric comment frame, or press `C` on blank canvas for a standalone note; new comments default to blue, with 6 theme-safe colors and S-M-L font size. Drag the header to move contained nodes together (hold `Alt` for box only), resize from 3 edges or any of the 4 corners, click title/note to edit inline; marquee-drag or click the header to select a comment with a blue outline, and press `Delete` to remove selected comments. The agent can inspect/create/patch comments semantically via `nodeIds` (zero subagent execution tokens).

![Comment frame wrapping workflow nodes](docs/images/comment-box-en.png)

![Controlled retry loop: Implement → Test & Verify → Checks Passed ↺ Auto-fix](docs/images/retry-loop-en.png)

![3-way switch/case conditional routing and automatic branch pruning](docs/images/condition-switch-run.gif)

---

### 5. Enable and run

Press **`● ON`** at the top-left of the canvas, then either click **`▶ Run`** directly on the Entry Lead card (when its task is filled) or send your task in chat (while enabled, a per-session runtime context notifies the agent automatically):

- If the entry Lead's task is blank, `▶ Run` stays disabled with a hint and you can still send your chat message directly as `task`.
- At an intermediate **Lead** node, the canvas shows **`⏸ Ready`** (and Entry Lead shows `⏸ Awaiting Lead`) while handing control to chat; **while paused, you can edit, add, or rewire downstream nodes/prompts/models** (manually or via `canvas_patch`) — completed upstream outputs stay cached and your updated downstream applies immediately once you reply to resume.
- **Unified `⏹ Stop` & surgical per-node `⏹` stop**: Always visible beside `● ON` (stays muted while idle or disabled so unrelated main-chat turns never light up Stop or the Entry Lead card; lights up red alongside a compact `⏹` on the Entry Lead card whenever an enabled run is active or paused at **`⏸ Awaiting Lead`**) — clicking it immediately cancels the root turn, interrupts all live subagents, clears any Lead pause, and preserves completed-node cache (you can also ask in chat to cancel via `canvas_workflow({ cancel: true })`). When only one node stalls in a parallel graph, click the compact red **`⏹`** beside that node's **`● Running ↗`** badge (or right-click **`⏹ Stop this node`**) to interrupt only that node and mark it neutral gray **`Stopped`** (not red `Failed`): its non-Lead downstream skips cleanly while **parallel sibling branches keep running and save their cache** for `retryFailed`.
- **Zero-token Run Summary**: A compact bottom-left summary pill stays visible (muted gray before the first run, lighting up live once a run starts; also under `⋯ → 📊 Run summary`) and displays live elapsed time (including the terminal-Lead delivery wait), per-node duration bars, fallback/session-continuation tags, condition verdicts, and round-by-round loop retry history, with one-click node focus, child-chat jump (`↗`), and **Copy Markdown** export — computed purely from local `.run.json` telemetry with zero extra LLM calls or prompt tokens.
- Re-running in the same chat supports `reset: true`; if any node has saved **Memory**, the agent confirms whether to keep memory or clear it (`clearMemory: true`).

![Auto-run enabled canvas, pause at Lead decision, and finish](docs/images/lead-pause-resume.gif)

---

### 6. Inspect live subagent runs

Active nodes glow blue with animated flow wires and turn green when done (individually stopped nodes show neutral gray **`Stopped`**, while real errors turn red **`Failed`**). **Click the status badge (`Running ↗` / `Done ↗`) at the bottom-left of any subagent node** to open its conversation pane:

![Parallel execution and clicking straight into a subagent chat](docs/images/parallel-and-inspect.gif)

---

## Let the agent draw or edit the canvas from chat

- **Sketch from one sentence** (`canvas_generate`): *"Build a parallel research workflow on the canvas: two subagents investigate competitors and feasibility, pause for me to decide, then write the plan."*
- **Patch in place** (`canvas_inspect` + `canvas_patch`): *"Upgrade the condition node to 3 branches (Pass / Minor Fix / Rewrite), re-wire downstream, and group the first two research nodes in a blue comment frame."* (Updates in place while preserving your layout, including reading/adding/editing/removing comment frames & notes.)
- **Switch presets or toggle on/off** (`canvas_preset`): *"List my saved presets and switch to the SWE Delivery workflow"* or *"Disable the canvas for now"* (works even when the canvas is disabled; also alerts you when an enabled workflow doesn't match your request).

![In-place canvas editing from chat via canvas_patch](docs/images/chat-patch-canvas.gif)

## Shortcuts & controls

| Control / Shortcut | Action |
|---|---|
| `Shift+A` / Drag-wire drop | Add a node or comment at cursor, or drag from an output socket onto blank canvas to create & auto-connect (`1` Subagent, `2` Lead, `3` Condition, `4` Comment) |
| `C` / Right-click `💬 Group with comment / Add comment` | Press `C` with nodes selected to wrap them in a group comment frame, or on blank canvas for a standalone note (zero extra tokens); drag the header to move contained nodes together (hold `Alt` for box only), click title/body to edit inline, click `📝` for title, body, 6 colors, font size & zoom readability; auto-refits on auto-layout & direction flip and persists in presets, JSON export/import, and Undo/Redo |
| Middle-drag / `Space` + left-drag | Pan the canvas |
| Wheel / bottom-right `⊡` & `100%` pill | Zoom around cursor / fit all nodes / click to reset 100%, drag left-right to scrub zoom |
| `⇄ Horiz` / `⇅ Vert` | Switch canvas direction and auto-layout, **remembered as the default for new sessions** (vertical mode uses top-in / bottom-out curves; Condition nodes support `Out R / Out L` side toggle) |
| Marquee / `Shift`/`Ctrl` click + `Shift+D` / `Delete` | Multi-select move, duplicate (with settings & internal links), or batch delete |
| Right-click node / edge / canvas | Context menu (edit role, manage refs, insert node on wire, create loop, add nodes, layout, undo/redo) |
| Right-drag across wires | Cut links (activates at ≥ 6px drag without conflicting with context menu; toggle under `⋯`) |
| Toolbar `↶ / ↷` / `Ctrl+Z` / `Ctrl+Shift+Z` (`Ctrl+Y`) / `Esc` | Undo / redo (covers structural edits, node drags & layout flips) / close popups |
| `⋯` menu | Undo, Fit, 📊 Run summary, Import / Copy JSON (preserves direction), Auto layout, Clear canvas, Right-drag cut toggle, Visual effects, Max parallel, Language (Auto / 中文 / EN), Shortcuts |

## Presets, sharing & limits

- **Presets & cross-session reuse**: Click `☰ Presets` to save the current canvas (including its horizontal/vertical layout direction) — **already-open sessions stay in sync live** with a manual `↻` refresh button — or load one of the 5 starter templates (including conditional branching & retry loop, adapting to the active layout direction) and **New blank canvas**. Custom presets live in browser storage — use `⋯ → ⇧ Copy JSON` and `⇩ Import` to share across devices.
- **Partial resume & concurrency**: If a mid-flow node fails or is stopped individually, call `retryFailed: true` or `fromNodes` to inherit the prior run's effective task & constraints, reuse succeeded outputs, and re-run only the failed/stopped segment and its downstream (changing the task automatically invalidates stale cache); adjust max concurrency (1 / 2 / 4 / 6 / 8, default 4) under `⋯`.
- **How this differs from other multi-agent / canvas plugins**: Designed as a **zero-dependency, ultra-lightweight deterministic sidebar canvas** (one-click npm install) — unlike autonomous agent-team plugins where teammates dynamically coordinate via messages, it focuses on reusable **fixed-topology DAGs, per-node model/scope pinning, conditional routing, controlled retry loops & conversation Lead gates**; for a full-featured heavy orchestration platform with cron scheduling, local-embedding organizational memory, and standalone REST API hosting, see [`GZX2211/dsh-Visual-Workflow`](https://github.com/GZX2211/dsh-Visual-Workflow).
- **Limits**: Per-node `Scope` only narrows tools within the main chat's permission/sandbox ceiling.

## Development & internals

- See [**Mechanism & Architecture**](docs/MECHANISM.md) ([中文](docs/MECHANISM.zh.md)) for the Client ↔ Host bridge, event-driven concurrency pool, link semantics, and cold resume.
- Edit `src/client/*.js` (then `npm run build` regenerates `client.js`) / `index.js` + `lib/*.js` and reload (Host changes require restart). Run `npm test` for the test suite. Compact plugin page: [docs/DETAIL.md](docs/DETAIL.md).

## Acknowledgements

Special thanks to [@youli42](https://github.com/youli42) as a major community contributor for continuously proposing high-impact feature ideas and feedback across the project (including conditional branching, controlled retry loops & live round progress, vertical layout, context menus, Lead→Lead stages, unified stop, AI preset switching, and comment frames).

## License

MITNC-1.0 (MIT + NO CLAUDE) — see [LICENSE](LICENSE).
