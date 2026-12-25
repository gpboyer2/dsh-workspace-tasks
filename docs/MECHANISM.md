# Mechanism & Architecture

English | [中文](MECHANISM.zh.md)

This document explains how **DSH Workspace Tasks** works under the hood: the
workspace-first session-task flow, plus the original workflow canvas that remains
available as the advanced canvas — how the sidebar (Client) and the DSH Host
stay in sync, how the DAG executor runs parallel waves and pauses at Lead gates,
what the three link types actually do at run time, and how memory cold-resume,
fallbacks, and live status tracking work.

---

## 1. Architecture: Bidirectional Client ↔ Host Bridge

The plugin splits cleanly into two halves:
- **Client (`client.js`)**: Mounted as a right-sidebar `Workflow` tab (`keepMounted: true`, keyed by `sessionId` for isolation, preserving state while collapsed). Owns visual editing, live cross-tab preset sync, live DSH Settings model-catalog sync via optional `modelDirectories` (falling back to `remote.models.catalog()`), global layout preferences, `rAF`-coalesced rendering, visibility-aware adaptive polling, shortcuts, visual effects, and live status rendering.
- **Host (`index.js` + `lib/*.js`: `graph` / `presets` / `telemetry` / `state` / `store` / `spawn` / `executor` / `context` / `tools` / `actions`)**: Registers the bundled `workflow-canvas` skill, compact per-session `systemPrompt.context`, two internal POST routes for the canvas sync/stop buttons (no slash commands), and five tools (`canvas_inspect`, `canvas_preset`, `canvas_generate`, `canvas_patch`, `canvas_workflow`). Owns real subagent execution, head+tail upstream output clipping, safe read-only transient backoff retry, unified cancellation, LRU memory/disk hygiene, and atomic state persistence.

```mermaid
flowchart LR
    subgraph Client["Sidebar Canvas (client.js)"]
        UI["Graph Editor / Presets / Pills / Stop"]
        LS["localStorage\n(drafts / presets / prefs)"]
        Poll["workspaceFiles Poll\n(every 1.5s)"]
        Cat["subagentCatalog Observer\n(every 700ms while running)"]
    end

    subgraph Host["Host Plugin (index.js)"]
        Sync["Canvas sync/stop routes\n(no slash commands)"]
        Store["Atomic Disk Store\n.workflow-canvas-state.json"]
        Tools["canvas_inspect / preset / generate / patch"]
        Exec["canvas_workflow\nDAG Wave Executor"]
        Sub["ctx.subagents\nReal Child Sessions"]
    end

    UI <--> LS
    UI -- "enable / sync / stop\ninternal POST routes" --> Sync
    Sync --> Store
    Tools -- "writes .dsh/canvas/<sid>.json" --> Poll
    Poll -- "timestamp guard + merge layout" --> UI
    Exec <--> Store
    Exec -- "startActivation / interrupt" --> Sub
    Sub -- "live status & childId" --> Cat
    Cat --> UI
```

### Sync & Conflict-Free Editing
1. **Canvas → Host (`pushPlan` → `POST /api/workflow-canvas/sync`)**:
   - Triggered when pressing **● ON**, clicking `↥ Sync`, or starting a chat turn while `enabled && dirty` (suppressed while `runState.status === 'running'`; allowed during `need-lead` so downstream edits sync automatically before resuming).
   - The Host stores the plan per session in LRU-bounded `canvasBySession` and persists it via `writeFileAtomic` (unique temp file → `renameSync`) to `<DSH_PROFILE_DIR>/.workflow-canvas-state.json`. While paused at an intermediate Lead step, both the internal sync route and `canvas_patch` run `reconcilePausedLeadState`: edits to downstream nodes/edges, Lead metadata, or comments **preserve completed upstream outputs and `waitingLead`** (refreshing `.run.json` in place), while edits to completed upstream nodes, entry `task`, preset, or deleting the waiting Lead cleanly reset to `idle`.
2. **Host → Canvas (Atomic Bridge + Visibility-Aware `stat` Polling)**:
   - `canvas_generate` and `canvas_patch` update `canvasBySession` immediately and atomically publish `<workspace>/.dsh/canvas/<safeSessionId>.json` with a monotonic `at` timestamp.
   - The client probes `remote.workspaceFiles.stat` first and skips `read` when `value.version` is unchanged or absent (`workspace-file/not-found`). Polling pauses completely while collapsed or hidden (`[data-dockkit-content]` `aria-hidden`/`inert`), wakes on frame 0 via `MutationObserver` on expand, and adapts between 1.5s (active) and 4s (idle disabled).
   - **Local-wins timestamp guard**: local edits record `lastLocalEditAtRef` synchronously and debounce `localStorage` writes (250ms); any bridge file with `effectiveLocalAt >= doc.at` is skipped so manual edits and live node statuses are never clobbered.
   - **In-place `merge` mode**: `canvas_patch` publishes `mode: "merge"` together with `removeNodes` and `removeEdges`, so existing node coordinates and the current viewport remain untouched while newly added nodes are placed neatly relative to their upstream parent.

---

## 2. DAG Wave Execution & Lead Handover

When `canvas_workflow` runs, `executePlan` executes the following pipeline:

1. **Entry stripping & task override**: The entry `lead` node is stripped (`withoutEntry`) and never spawned. If `args.task` is provided, it overrides `plan.task` for this run (allowing blank-task templates to be reused straight from chat).
2. **DAG & controlled-loop validation**: `orderNodes` validates forward edges (`!e.loop`) via Kahn topological sort; `validateLoopEdges` separately verifies controlled retry edges (`e.loop === true`) leave a condition node, target a strict forward ancestor (never entry Lead), and do not overlap/cross.
3. **Reachability & inactive pruning**: Topological traversal over forward edges computes active entry paths, stopping at blank-role Leads without active direct subagent input; independent valid paths preserve shared descendants. Unreachable nodes, inactive Leads, and dangling agent chains beside an active non-ancestor Lead are dashed and listed in `skipped`. Dangling chains are pruned to a fixed point before plan export. Missing-link indications are separate: legal terminal agents still run. Runtime dependencies, branch pruning, fallback traversal and loop handling all use the filtered effective graph. Original forward cycles are rejected before filtering; loops touching active nodes are revalidated on the effective graph and errors are surfaced instead of silently dropping edges. Lead-ancestor bitsets are propagated once in topological order to avoid repeated full-chain scans during leaf pruning. Client classification is memoized by topology/kind/role rather than coordinates.
4. **Event-driven concurrency pool, conditional pruning, retry loops & partial resume**:
   - In-progress state lives in `runBySession`, and each completed or halted run is snapshotted into `lastRunBySession`.
   - Instead of a strict per-wave barrier, the executor runs an **event-driven concurrency pool (`inFlight` + `Promise.race`, default 4, configurable 1–8)**:
     - The instant any running subagent finishes, newly unblocked downstream subagents launch immediately — fast branches never stall waiting for slower siblings.
     - **Condition nodes (`kind: "condition"`)** run as lightweight read-only (`minimal`) judges with a strict structured `outputSchema` (supporting binary `if/else`, multi-way `switch/case`, and `multiMatch` parallel fan-out). Unmatched outgoing edges are blocked and unchosen branches are pruned via ancestor-aware BFS (so an upstream `session-ref` side wire cannot bypass a vetoed branch). If zero branches match or the condition node itself fails, it never guesses a branch — it skips intermediate branches and hands off to the nearest downstream Lead (or halts cleanly if none exists).
     - **Controlled retry loops (`loop: true, maxIterations: 1–10`)**: when a condition matches a loop back-edge (taking priority over forward branches under `multiMatch`), if within per-loop and global safety limits (`20`), the executor resets strictly `descendants(target) ∩ ancestors(source)` (bypass nodes outside the loop never re-run), injects the rejection reason into the entry node (supporting both subagents and Lead nodes), and reuses its healthy warm session with an incremental correction prompt (**interaction with pinned memory `memoryChildId`**: Round 1 enters the pinned/saved memory session; if Round 1 finishes healthy, retry rounds continue that same warm session with incremental feedback; if Round 1 crashes, returns empty, or the warm session is refused, that retry round intentionally skips `memoryChildId`/`keepSession` and opens a clean fresh session with the full brief + feedback so it never loops inside a broken context). At the limit, it circuit-breaks and hands off `1..N` round summaries to the nearest downstream Lead.
     - Intermediate **non-entry Lead nodes** (including `Lead → Lead` stage chains) pause with `status: "need-lead"`; a **terminal Lead** (zero remaining downstream work) finishes in one shot with `status: "done"` and `finalLead`.
   - **`retryFailed: true`** and **`fromNodes: [...]`** inherit the prior run's `effectiveTask` (as long as the canvas `plan.task` did not change and no new `task` override is passed) and reuse succeeded outputs from `lastRunBySession`, invalidating stale cache automatically if the task changed; `briefFor` also propagates clipped global task & constraints to downstream nodes. `reset: true` discards progress and starts from scratch; **`cancel: true`** or clicking **`⏹ Stop`** via the concurrent internal stop route (as well as DSH's native chat Stop button) immediately calls `subagents.interrupt(cid, { kind: 'user' })`, `drainDescendants([rootAgent])`, and `rootAgent.cancel({ kind: 'user' }, { keepInbox: true })`, races `abortPromise` out of the pool without spawning fallback retries, preserves completed-node cache, and clears `waitingLead` / `.run.json`; the internal stop route with a `nodeId` (triggered by per-node `⏹`) surgically aborts only that node, records a neutral `stopped` status, blocks its outgoing edges via `recomputeBranchPrune`, and lets parallel sibling branches finish and preserve their cache.

```mermaid
sequenceDiagram
    participant Chat as Main Chat (Lead)
    participant Exec as Host Executor (executePlan)
    participant Sub1 as Subagents Wave 1 (up to 4)
    participant Sub2 as Subagents Wave 2 (up to 4)

    Chat->>Exec: canvas_workflow()
    Exec->>Sub1: Parallel startActivation (Nodes A, B)
    Sub1-->>Exec: Results (text or structured JSON)
    Note over Exec: Reaches Lead node — pauses with state kept
    Exec-->>Chat: status="need-lead" + results + sessions (purple links)
    Note over Chat: Lead decides (can follow up with purple sessions)
    Chat->>Exec: canvas_workflow(leadResult="approved plan")
    Exec->>Sub2: Parallel startActivation (Nodes C, D)
    Sub2-->>Exec: Results
    Exec-->>Chat: status="done" + results + failed + skipped
```

---

## 3. Runtime Semantics of the Three Link Types

The three link types are distinct runtime channels, not just visual colour coding:

| Link Type | Colour | Runtime Behaviour |
|---|---|---|
| `prompt` | grey | Appends upstream text as a labelled section inside the downstream node's `briefFor` prompt. |
| `structured` | blue | `spawnOnce` detects any outgoing `structured` edge and **automatically** injects a JSON `outputSchema` (`type: "object", additionalProperties: true`) into `startActivation`. `textOf` extracts `result.structured` as JSON and wraps it in a `` ```json `` block for downstream consumers. |
| `session` (`session-ref`) | purple | **Into a subagent**: resolves the upstream `childId` (preferring in-process `liveChild`, falling back to disk-persisted `childByNode`) and passes it to `startActivation({ ...spec, childId })`, running the downstream step **inside the upstream child's live conversation**.<br>**Into a Lead**: reports `sessions: [{ label, childId }]` in `need-lead` so the main chat can message that subagent directly for follow-ups or fixes. |

---

## 4. Memory Cold-Resume, Fallback Retry & Failure Isolation

### Memory (`keepSession`) & Cold Resume
- The Host keeps two LRU-bounded maps keyed by `<sessionId>::<nodeId>`: `liveChild` (current process) and `childByNode` (atomically persisted in `.workflow-canvas-state.json`).
- A node with `keepSession: true` resolves its previous session in priority order: **explicitly pinned `memoryChildId` → persisted `childByNode` → in-process `liveChild`**, so temporary `keepSession=false` runs never clobber saved memory.
- After a Host restart, `childByNode` enables **cold resume**; if the Host refuses activation (`activation-failed`), the stale ID is dropped and the node starts a fresh child session automatically.

### Recovery, Real Error Extraction, Transient Retry & Failure Isolation
- Aligned with DSH 0.3.0 `SubagentResult` and optional `sessionQuery` contracts:
  1. **Real error extraction & `UNSUPPORTED_REASONING_EFFORT` auto-retry**: Because DSH's `spawn` local capture path never populates `diagnostic`, whenever a child returns `stopReason: "error"` without `diagnostic`, the plugin queries optional `scope.get('sessionQuery')` (`listEvents` + `readEvent` / `readSession`, excluding inherited events via `inheritedEventCount`) to read the real `turn/end.data.reason.error` code and message. On `UNSUPPORTED_REASONING_EFFORT`, it strips `reasoningEffort` and automatically retries once with the model's default effort (and the client also clears incompatible `reasoning` when switching models).
  2. **1-shot strict JSON rescue**: when a condition or `structured` node replies with valid JSON text without calling `structured_output` (causing DSH to rewrite `completed → error` with no `diagnostic`), the strict JSON payload is rescued on attempt #1 with zero extra LLM calls.
  3. **Read-only transient & plain-JSON retry**: strictly read-only (`minimal` / `condition`) nodes perform 1 abort-aware backoff retry (`600ms`) on transient 429/502/503/504/timeout errors, or 1 `noSchema` retry on schema errors (never on `max-tokens` / `refusal`); **writable `standard` nodes are never auto-retried**.
  4. **Fallback model & circuit breaking**: nodes with `fallbackModel` / `fallbackProvider` retry once on the fallback route (dropping an incompatible primary `reasoning` effort when switching models); permission denials or 2 consecutive `activation-failed` errors circuit-break downstream waves; remaining single-node failures are recorded in `failed` with explicit downstream warnings without aborting unrelated branches.

---

## 5. Live Status Pills & Click-to-Open Subagent Chats

1. **Node tagging**: `spawnOnce` tags every spawned child with `label: "<node.label>#<node.id>"`.
2. **Catalog & run-state telemetry tracking**: While a turn runs (every 700ms, plus on mount and turn completion), the client reads `subagentCatalog` and `subagentTiming` from `sessions.list`, matching `/#([^\s#]+)$/` to map each child back to its canvas node (`running` takes strict priority over historical rounds) and latest `childId`, while also polling `<workspace>/.dsh/canvas/<sid>.run.json` for condition `decisions`, `pruned` nodes, `blockedEdges`, live retry counts (`loopCounts` / `nodeAttempts`), `waitingLead`, and the zero-token `summary` payload (per-node timestamps/durations, fallback/session badges, terminal-Lead delivery wait, loop history — never injected into model prompts).
3. **Authoritative Lead `⏸ Ready` state, disabled-canvas isolation, unified Stop & Run Summary**: Authoritative `.run.json` status takes precedence (`need-lead` highlights **`⏸ Ready`**; `halted` / `done` / `idle` never re-lock from historical subagent statuses), falling back to forward-edge heuristics only when `.run.json` is absent. While the canvas is disabled (`!enabled`), unrelated main-chat activity never lights up **`⏹ Stop`** or the Entry Lead running state. Both the top-left **`⏹ Stop`** pill (muted when idle, red when enabled and active) and bottom-left **Summary** pill (muted gray before the first run, lighting up live with `⋯ → 📊 Run summary` once execution begins) remain visible with local timing/branch/loop breakdowns and Markdown export.
4. **Terminal-Lead delivery**: when a run ends at a terminal Lead, `.run.json` carries `delivery` (`pending` → `delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`). The Host resolves it from the root `turn/end.reason` after that Agent goes idle (`delivered` also requires non-empty final assistant text), so the Lead shows **Delivering** until the answer is actually written. While pending, the Entry Lead shows **Awaiting reply** and no Stop control is offered; terminal runs never expose per-node or global Stop, and a stale `running` node status settles to its published summary status. Finalization extends the summary total and terminal-Lead duration by the delivery wait using `turn/end.time`, so cold recovery does not count host downtime.
5. **Jump to live chat**: Clicking any subagent's bottom-left status pill (e.g. `Running ↗`, `Done ↗`) opens `dsh-resource://subagentchat/session/<childId>?parent=<sessionId>&mode=<mode>` via `sidebarRight.openResource(..., { kind: 'subagentchat', preferNewPane: true })`.
6. **Comment frames & standalone notes**: Comment metadata syncs between client and host via the internal sync route and `.dsh/canvas/<sid>.json` (the agent reads/writes semantic fields `id`, `title`, `body`, `color`, `fontSize`, and `nodeIds` only — comments never execute or consume subagent tokens). New comments default to blue; marquee-drag or click the header to select (blue outline), and `Delete` removes selected comments.

---

## 6. Per-Session Context, Skill & Tool Discovery

To keep the agent aligned with an enabled canvas without leaking instructions into disabled chats or subagents, the plugin combines four layers:
1. **Per-session `systemPrompt.context` injection**: Strictly scoped by `sessionId` (never injected into subagents), injecting a live canvas summary on each turn (node overview, controlled retry loop count, global refs count, memory/permission/partial-resume hints; or when paused at a Lead step, the pending Lead role, `leadResult` / `cancel: true` / `reset: true`, paused-Lead downstream `canvas_patch` guidance, and any loop rejection feedback).
2. **Bundled skill provider**: `index.js` registers `workflow-canvas` via `ctx.skills.registerProvider` with bilingual trigger keywords (`画布 / 工作流 / 预设 / 条件分支 / 回环 / 注释`) and all 5 `canvas_*` tool names, serving [skills/workflow-canvas/SKILL.md](../skills/workflow-canvas/SKILL.md).
3. **Tool-level pointers**: `canvas_inspect`, `canvas_preset`, `canvas_generate`, `canvas_patch`, and `canvas_workflow` descriptions work together with the `workflow-canvas` skill while tool schemas stay available in context.
4. **Optional `AGENTS.md` rule**: Adding a single line in a project's `AGENTS.md` guarantees deterministic skill loading in every session.

---

## 7. Workspace entry and session-task scheduling

The Workflow tab's main flow is organized around **sessions**, not graph nodes. Keep the two purposes distinct: session tasks manage “which session runs it, and is it parallel or serial”; the original workflow graph manages “a multi-agent graph of Lead, subagents, conditions and loops”. They share the UI entrypoint, not the semantics.


1. **Entry**: workspace card wall → workspace session list (archived hidden by default) → a session opens the **Session tasks** panel. The row's **Canvas** button and the panel's **Advanced canvas** button open the original workflow graph. Its nodes, executor and Lead semantics are unchanged; it is simply no longer the main screen. A plugin shortcut in each session header's right-side utilities opens/focuses Workflow and anchors it to the current session; clicking it again when the sidebar is expanded with Workflow active collapses the sidebar. The left sidebar gets a **Queued** panel via `sidebar.panellist` (id `session-jobs`, order 12), next to `schedules`. Its trailing count uses `sidebar.panellist.trailing` with `useWfJobs()` subscribed to the job store, counting `waiting + launching` (`99+` above 99, hidden at zero). The central panel opens **Session task flow** in a `main` keyed slot under the same id: it reuses `WorkflowCanvas` in a read-only `flowView`, where `wfQueueFlowGraph` collects every stored task plus its sessions and prerequisites (including finished and started history). `wfQueueFlowLayout` gives each workspace a lane; inside a lane, independent chains sit side by side at the same level, each chain places a dependent above its prerequisite with branches side by side (`direction: 'tb'`), and nodes are tasks or sessions with arrows pointing from a prerequisite to the task that follows it. Upward links use the short route from the lower card's top edge to the upper card's bottom edge, and one node pair draws only one line. The page reuses the **Active / All tasks / Archived** filter. A wait or queue target naming a session owned by a task (earliest task with that session, excluding the waiter) connects from that task node so the chain forks there; the labels read **wait for task #N to finish** / **queue in task #N's session**, and a session node is kept only when no task owns it. Removed tasks keep their full record plus the deletion time in the `session-job-tombstones` store: their cards still show the original prompt, attachment metadata and error with only the status marked **DELETED**, stay on the canvas as deleted masks while their connected chain still has a live task, and the whole chain and its tombstones disappear once every task in it is removed or old finished tasks are trimmed away. The canvas keeps panning and zooming and renders those links read-only; editing controls and keyboard shortcuts are hidden or ignored. Clicking a waiting task carries `editJobId` to its board and opens the editor; clicking a session opens that session's board. Waiting canvas nodes reuse the same **New task after it**, **Queue in its session**, and **Now** actions.
2. **Job data** (localStorage `dsh-workflow-canvas:v1:session-jobs`):
   - `sessionMode: new | inherit` (UI labels: “New session” / “in [target]”); the destination is an existing session or an earlier task (`inheritSessionId` / `inheritJobId`).
   - `relation` is `now` (parallel), `afterSession` (wait for a session), or `afterTask` (wait for an earlier task via `afterTaskId`, including a task that is still waiting). It is independent of `sessionMode`: a serial queue-in job carries BOTH a wait target and a destination. The legacy `afterJob` relation is read-only and migrated; new tasks use `afterTask`.
   - The UI asks **run mode** first: `Start now` (`relation: now`, immediate new session) or `Wait for [target] to finish` (pick a wait target, then the destination). It asks **where it runs** second: `Start now` has only `New session` and selects it automatically; `Wait for [target] to finish` can pick `New session` or `in [target]`.
   - Wait mode shows two width-capped searchable comboboxes, each inline in its option row: “wait for [target] to finish” (session or earlier task, defaulting to this session) and “in [target]”. They are simultaneous and independent, never mutually exclusive. Each lists sessions and available tasks, filters by name or id, shows ids, and mounts its listbox through `useDocumentPortal` so the right sidebar cannot clip it. Picking a waiting task chains one serial task after another: the new task starts only after the upstream task launches and its session is idle.
   - Defaults: from inside a session the composer starts at `Wait for this session to finish` + `New session`; a workspace-level task board starts at `Start now` + `New session` (automatic).
   - `status: waiting | launching | launched | done | failed | cancelled`; each task has a workspace-local incrementing `seq` used as `#N` in the UI. The task list is sorted by `seq` descending (newest first) so the latest task is immediately visible. A launching task records its target `sessionId` as soon as `sessions.create` returns, so its card can already offer **Open session** before the prompt is accepted.
   - The task list and its deleted-task mask tombstones in localStorage are the final source of truth for the UI. While any task UI is subscribed, the plugin compares both raw stored values every 1.2 seconds and, on a change, rereads them and notifies subscribers (a task-list change also wakes the scheduler). The scheduler also reconciles before every scan. Mutating actions (create, edit, cancel, remove, **Now**) reread the latest storage before changing it, and removing tasks reconciles tombstones first, so an old snapshot cannot overwrite state written by another instance.
   - The prompt carries a task-owned `requestId`. The client keeps the target session's event window, finds the task message by `user/message.source.rpcId`, then settles from the `turn/end` of the turn that claimed it: `completed` → `done`, `aborted` → `cancelled`, and `error` / `blocked` / `max-tokens` / `interrupted` / `forked` → `failed` with the concrete reason. `promptSeq`, `turnNumber` and `endedAt` are stored so a reload can continue the check. Legacy `launched` records without a `requestId` settle to `done` after the target session stays idle for 650ms, or to `failed` if the session no longer exists.
   - Wait targets use the same session catalog. While the catalog is not ready the task keeps waiting; once it is ready and the waited-for session (or the session of a prerequisite task) has been deleted or archived, the target counts as finished, so the task no longer stalls and proceeds after the idle check. A task that is itself still waiting or starting is unaffected.
   - Waiting rows and cards offer **Now** to the right of **New task after it** and **Queue in its session**. It sets the task's `relation` back to `now` and clears the wait target while keeping the execution session (new or queue-in), so the next scheduler pass starts it. If the queue-in target task has not started yet, it only reports that the destination session is not ready and leaves the record unchanged.
   - A task-created session must be visible in the left Workspace list, not just attached on the Host. After `wfRefreshWorkspaceView` puts the session into the client Workspace snapshot, the plugin calls `uiWorkspace.pinSession` then `unpinSession` for it. The sidebar may be in manual order and only shows the first five non-blank sessions per Workspace before “show the rest”; a background-created session would otherwise be appended behind that fold. Pinning is the public operation that rewrites the saved manual order and puts the session first; unpinning removes the Host pin but keeps that position. This is done without switching the current session.
   - Waiting tasks are listed in the workspace **session list** under a waiting section and do not pre-create a DSH session. Clicking such a row or a waiting task card opens the composer in edit mode for that task. Editing keeps the job id/sequence, can change content, attachments, session source and wait target, and leaves the task waiting; dependency cycles are rejected. Both the waiting row and the waiting card also expose **New task after it** and **Queue in its session** actions; they open the composer prefilled with `afterTaskId` or `inheritJobId` for that waiting task, so a successor can be chained without first discovering the picker. A waiting task has no session yet, so its `inheritJobId` target is resolved only when the source task launches.
3. **Scheduling**: the client periodically scans `waiting` tasks.
   - New session + parallel: `sessions.create({ workspaceId })` and `prompt(..., 'queue')` immediately.
   - `inherit` to an existing session: `prompt(..., 'queue')` into it; DSH's queue runs it after the current turn when the session is busy.
   - `inherit` to an earlier task: wait until that task's prompt is accepted and it has a session id, then queue into the same session.
   - Wait for a task: keep waiting while the source is waiting, starting or running (`launched`). Once the source ends as `done`, `failed` or `cancelled` with a session, wait for that session to be idle and start. A source that failed or was cancelled before launch (no session) fails its dependents.
   - Wait for a session: poll the session catalog's `running`; once the target is not running and stays so for 650ms, start.
   - After creating any new-session job's session, the client calls `wfRefreshWorkspaceView`: it resolves the existing workspace by path (idempotent) and merges the latest `sessionIds` into the Client workspace snapshot, so the new session appears under its workspace immediately.
   - Queueing into an earlier task's session only needs that destination source to be `launched` or `done` with a session. If the job also has a wait target, settle that first (task end plus session idle, or session idle) before joining the destination — the destination itself may still be busy, because the prompt queues there.
4. **Concurrency & persistence**: job execution takes an exclusive `navigator.locks` lock (`dsh-wfc-job:<id>`); tabs synchronize the job list through `storage` events so one job cannot start twice. Waiting jobs resume scanning after a page reload; prompts already admitted to DSH's queue are owned by DSH.
5. **Navigation**: clicking a session row switches through `uiWorkspace.openSession` and stores a “open session tasks / advanced canvas” intent in sessionStorage. The new session's Workflow tab consumes it on mount, then retries `sidebarRight.openTab('workflow')` after the target session's surface is adopted. Starting a job never force-switches the current session; use **Open session** on the job card. A waiting row in the workspace session list opens the board directly in that task's edit mode. The session-header icon is a toggle: when the current session's sidebar is expanded with the `workflow` tab active, it hides that tab (collapsing the docked column) without writing a new intent; otherwise it requests the current session's `board` view and calls `sidebarRight.openTab('workflow')`; an already-mounted Workflow tab switches immediately through `wfSubscribePanelIntent`, while a cold tab consumes the sessionStorage intent on mount.

6. **Attachments**: task content accepts pasted screenshots, dropped files, and file-picker selections. Images (DSH's png/jpeg/webp/gif types) and generic files are written to browser IndexedDB (`dsh-workflow-canvas` / `job-attachments`) when the task is created; the localStorage job record keeps only name, size, type and id. Editing a waiting task reloads its stored attachment bytes, replaces metadata on save, and deletes removed attachments. Only when the task actually starts and its target session is known does the plugin call `ctx.fileUpload.uploadImage` / `upload` to get session-scoped receipts, then builds the prompt from `{type:'file', receiptId}` parts plus text; if image upload is unavailable it falls back to `{type:'image', mediaType, data}`. Local blobs are cleaned after launch, cancellation, failure or record removal. Waiting tasks resume with their attachments after a page reload. Attachments bind to a session only at launch, so new-session / wait-for-session semantics remain intact without creating the target session early.

The built-in DSH composer is bound to the current session and sends immediately; session tasks must first be stored and may target a session that does not exist yet. The task composer therefore reuses DSH's upload and prompt-attachment pipeline rather than embedding the whole composer.

Limit: the client scheduler needs the DSH page open. “Task finished” comes from the `turn/end` of the turn that claimed the task message; prompts queued behind other turns in the same session still follow DSH's queue. The plugin has no API to cancel a prompt already admitted to DSH's queue.
