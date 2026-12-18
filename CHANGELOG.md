# Changelog

All notable changes to `dsh-workspace-tasks` are documented here.
This project follows [Semantic Versioning](https://semver.org/) and the
[Keep a Changelog](https://keepachangelog.com/) format.

[中文更新日志](CHANGELOG.zh.md)

## [Unreleased]

### Added

- **Task model choice**: new-session tasks can pick a model and reasoning effort from DSH's shared catalog; the choice is saved with the task and applied to the new session when it starts. Tasks queued into an existing session keep that session's current model. DSH's session model selection also saves the choice as the default for future new sessions.
- **DSH-style task composer**: the task input now uses DSH's composer surface — a round **+** attach button, an auto-growing textarea, a send control, and an attachment rail with file/image cards. It accepts DSH's in-app image drags as well as external file drops, and preserves pasted text when a screenshot is included.

### Changed

- **Independent project**: the customized workspace-task work is now maintained as `dsh-workspace-tasks`, deeply customized from [@Wasabi2575](https://github.com/Wasabi2575)'s [dsh-workflow-canvas](https://github.com/Wasabi2575/dsh-workflow-canvas). Thanks to the original author.
- **Workspace session tasks** are the main flow; the original visual workflow canvas remains available as **Advanced canvas**, and existing legacy storage/tab identifiers are kept so saved tasks, attachments and preferences survive the rename.
- **Docs & test cases**: business-line test-case CSVs now use Chinese names (the layout gate allows this exception), and the mechanism/detail docs describe the workspace-task main flow while keeping the advanced canvas and original-project credit.
- **Session-task interactions**: the submit control is now the composer's round send button (tooltip/aria-label **Confirm**); the wait target is inline in the “Wait for [target] to finish” row and accepts this session or an earlier task; waiting serial tasks appear in the workspace session list, and clicking a waiting row or card edits content, attachments, session source and wait target in place while the task keeps waiting.
- **Session-header shortcut**: a plugin icon now sits among the session header's right-side utilities; clicking it opens/focuses Workflow and anchors the session-task panel to the current session, skipping the expand-sidebar-and-find-the-tab step.
- **Wait-target picker**: the serial wait target is now a width-capped searchable combobox with name/id filtering and id-bearing options; its listbox is not clipped by the right sidebar.
- **Trimmed option labels**: run mode now reads only `Start now` or `Wait for [target] to finish`, and the session source reads only `New session` or `in [target]`. The redundant “Parallel”, “Serial”, and “queue in an existing session” labels, the standalone picker rows, and the explanatory hint under the session-source choices are gone.
- **Follow-up entry points for waiting tasks**: a waiting row and a waiting task card now offer **New task after it** and **Queue in its session** directly; one click prefills the composer to open a new session after the task finishes or to queue in the session it will create, without hunting for the wait-target picker.
- **Session-header icon toggle**: when the right sidebar is expanded with Workflow active, clicking the plugin icon again collapses the sidebar; otherwise it still opens/focuses Workflow.

### Fixed

- **Two dropdowns in serial mode**: a queue-in task used to show only the destination dropdown, swallowing the wait target. The wait picker now sits inline in the “Wait for [target] to finish” row and the queue picker sits inline in the “in [target]” row — two searchable lists at once, each independent. Scheduling settles the wait target before joining the destination session.
- **Radio selections bouncing back**: each visited Workflow tab stays mounted, so several task composers used to share the same radio `name`. The browser put the hidden composers and the visible one in one radio group, and a selection could be taken back moments later. Each composer instance now gets its own radio group name, and clicking anywhere on the option label selects it.
- **Task status follows the real turn**: task cards no longer stay at “started”. The task prompt now carries a `requestId`; the plugin finds the turn that claimed that message and settles to **done** when it completes, **failed** with the reason on error, or **cancelled** when aborted. Tracking survives reloads, and older records settle to done once their session is idle. Serial successors now wait for the source task to end before waiting for its session to go idle.
- **Task sessions visible in the left Workspace list**: after attaching a task-created session to its Workspace, the plugin moves it to the front of that Workspace's manual sidebar order. Previously the sidebar appended it at the end and, with many sessions in the group, hid it behind “show the rest” — so a serial task's newly created session could never be found under its Workspace.
- **Open session while launching**: once the new session exists, its id is recorded immediately, so a launching task card offers **Open session** without waiting for the prompt to be accepted.
- **New-session workspace membership**: after a new-session task attaches its session to the owning workspace, the plugin resolves that workspace once more and merges the latest `sessionIds` into the Client snapshot, so a session that can be opened can no longer appear to belong to no workspace.

## [1.8.0] - 2026-12-14

### Added

- **Terminal-Lead delivery lifecycle**: a workflow that ends at a terminal Lead
  now distinguishes “engine done” from “answer actually delivered”. `.run.json`
  carries `delivery` (`pending` → `delivered` / `aborted` / `failed` /
  `incomplete` / `empty` / `unknown`), the Lead shows **Delivering** until the
  root turn finishes, and the pending marker survives canvas edits, page
  reloads, and Host restarts.
- **Delivery-aware Run Summary**: while a terminal-Lead answer is pending the
  summary keeps counting; after settlement its total elapsed time and the
  terminal Lead's duration include the delivery wait.
- **Comment selection**: marquee-drag or click a comment header to select it,
  `Shift`/`Ctrl`-click for multi-select, blue outline highlight, and `Delete`
  removes selected comments.

### Changed

- **DSH 0.3.x required**: `engines.dsh` is now `^0.3.0-rc.1`; the client uses
  `remote.models.catalog()` instead of the removed `remote.session.modelCatalog()`.
- **DSH-aligned model menu**: provider groups use DSH's labels and order
  (localized `DeepSeek 账号`, `DeepSeek API`, raw `openai`) with no forced
  uppercase; unset model/reasoning shows **Default** (follows the main chat),
  explicit models show their real effort name (`High` for DeepSeek's declared
  default, `Default` when the provider declares none), and DeepSeek's `off`
  level follows the main chat's hiding policy.
- **New comments default to blue**; existing saved colors are preserved.
- **Editing the canvas during delivery is safe**: `canvas_patch`,
  `canvas_generate`, and preset application no longer overwrite the pending
  delivery marker with `idle`.

### Fixed

- **Host profile store**: the Host now resolves the profile directory through
  `profileContext.dir` instead of relying on `DSH_PROFILE_DIR`, which is only
  injected into tool processes. Canvas/delivery state persists reliably.
- **DSH 0.3 session context**: `sessionIdFromContext` falls back to
  `assembleCtx.session.id` when `agent` is absent.
- **Comment regressions**: standalone notes/frames now default to blue,
  marquee selection includes comments, clicking or dragging a comment shows a
  selection outline, and `Delete` works for comment-only selections.
- **Model menu locale**: provider headers now re-localize immediately when DSH
  switches language; previously the label was cached with the model catalog
  and stayed in the old language until a refetch.
- **Delivery finalization hardening**: single-flight finalization prevents
  double-counting the delivery wait; stale or rejected invocations no longer
  erase a pending marker; `.run.json` patches are guarded by the published
  run's `summary.startedAt`; pending-marker recovery is LRU-bounded and never
  downgrades a newer in-memory marker.
- **Recovery safety**: startup recovery no longer writes `unknown` while the
  root turn is still open and its Agent status is unavailable; an idle event
  or a known-idle Agent still settles it. A failed `.run.json` patch now
  retries once after 1s while retaining the pending marker.

### Internal

- Backend split into `lib/{state,store,spawn,executor,context,tools,delivery}.js`;
  client source split into `src/client/*.js` with a generated, drift-checked
  `client.js`.
- New `delivery` / `store` regression suites; full suite **163 tests** and
  static gate **22/22** passing.

[1.8.0]: https://github.com/Wasabi2575/dsh-workflow-canvas/releases/tag/v1.8.0
