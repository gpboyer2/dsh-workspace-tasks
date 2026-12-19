# 工作机制与架构原理

中文 | [English](MECHANISM.md)

本文说明 **DSH Workspace Tasks（工作区任务）** 的底层实现机制：工作区优先的会话任务主流程，以及保留为高级画布的原工作流画布；包括侧边栏（Client）如何与 DSH Host 双向同步、DAG 执行器如何按波次调度子代理与暂停交接、三种连线在运行时的真实差异，以及记忆冷恢复、失败降级和实时状态追踪的工作方式。

---

## 1. 整体架构：Client 与 Host 的双向通道

插件由两部分组成：
- **客户端（`client.js`）**：挂载在 DSH 右侧边栏的 `Workflow` 标签页（`keepMounted: true` 且按 `sessionId` 设 `key` 隔离，收起侧边栏时保留画布状态），负责图形编辑、跨会话实时预设同步、通过可选 `modelDirectories` 服务与 DSH 设置页模型目录实时同步（回退 `remote.models.catalog()`）、全局布局偏好、`rAF` 流畅渲染、可见性自适应轮询与实时状态渲染。
- **Host 侧（`index.js` + `lib/*.js`：`graph` / `presets` / `telemetry` / `state` / `store` / `spawn` / `executor` / `context` / `tools`）**：注册技能 `workflow-canvas`、精简会话级强上下文注入 `systemPrompt.context`、两条命令（`/canvas-sync` 与 `/canvas-stop`），以及 5 个工具（`canvas_inspect`、`canvas_preset`、`canvas_generate`、`canvas_patch`、`canvas_workflow`），负责真实调度子代理、上游超长输出头尾智能裁剪、只读节点瞬态错误自动退避重试、统一中止、LRU 内存/磁盘清理与原子持久化。

```mermaid
flowchart LR
    subgraph Client["客户端画布 (client.js)"]
        UI["画布编辑 / 预设 / 状态胶囊 / 终止"]
        LS["localStorage\n(画布草稿 / 预设 / 偏好)"]
        Poll["workspaceFiles 轮询\n(每 1.5s)"]
        Cat["subagentCatalog 投影监听\n(运行中每 700ms)"]
    end

    subgraph Host["Host 插件 (index.js)"]
        Sync["/canvas-sync & /canvas-stop"]
        Store["原子持久化\n.workflow-canvas-state.json"]
        Tools["canvas_inspect / preset / generate / patch"]
        Exec["canvas_workflow\nDAG 波次执行器"]
        Sub["ctx.subagents\n真实子代理会话"]
    end

    UI <--> LS
    UI -- "启用 / 同步 / 终止\n/canvas-sync & /canvas-stop" --> Sync
    Sync --> Store
    Tools -- "写入 .dsh/canvas/<sid>.json" --> Poll
    Poll -- "时间戳比对 + merge 保留排版" --> UI
    Exec <--> Store
    Exec -- "startActivation / interrupt" --> Sub
    Sub -- "状态与 childId" --> Cat
    Cat --> UI
```

### 双向同步与防覆盖机制
1. **画布 → Host（`pushPlan` → `/canvas-sync`）**：
   - 用户点击 **● 已启用**、手动点击 `↥ 同步`，或在已启用且有未同步改动（`dirty`）且当前未处于运行态（`running`）时发送新消息触发轮次切换，客户端会把当前有效执行计划编码后通过 `/canvas-sync` 推送给 Host；
   - Host 存入 LRU 封顶的 `canvasBySession`，并通过唯一临时文件 `writeFileAtomic` **原子落盘**到 `<DSH_PROFILE_DIR>/.workflow-canvas-state.json`；若当前正暂停在中间 Lead 步骤，`/canvas-sync` 与 `canvas_patch` 均通过 `reconcilePausedLeadState` 校验并热合并：仅修改/增删下游节点与连线、Lead 描述或注释时**完整保留已完成上游结果与 `waitingLead`** 并刷新 `.run.json`，而改到已完成上游节点、总任务、预设或删除待拍板 Lead 时自动清空回 `idle`。
2. **Host → 画布（原子桥接文件 + 可见性感知 `stat` 轮询）**：
   - 当对话调用 `canvas_generate` 或 `canvas_patch` 时，Host 更新 `canvasBySession` 并通过 `writeFileAtomic` 原子写入 `<workspace>/.dsh/canvas/<safeSessionId>.json`（单调递增时间戳 `at`）；
   - 客户端面板先通过 `remote.workspaceFiles.stat` 比对不透明 `version` 指纹（未变更或不存在时 0 次 `read` 与 `JSON.parse`），且在右侧边栏折叠、切 Tab 或切会话时依据 `[data-dockkit-content]` 的 `aria-hidden`/`inert` 完全暂停轮询、展开第 0 帧通过 `MutationObserver` 立即唤醒，启用/运行态 1.5s、空闲禁用态 4s；
   - **本地优先防覆盖**：本地编辑同步记录 `lastLocalEditAtRef` 并 250ms 防抖写入 `localStorage.at`，若本地时间不早于远端文件（`>=`），旧文件不会重复覆盖或清空节点状态；
   - **就地合并（`merge` 模式）**：`canvas_patch` 下发 `mode: "merge"` 与 `removeNodes` / `removeEdges`，客户端按节点 ID 就地合并字段，**完整保留用户手摆坐标与当前视角**，仅给新增节点按上游位置智能排布。

---

## 2. DAG 波次执行与 Lead 暂停交接

调用 `canvas_workflow` 时，Host 的 `executePlan` 按以下流水线运行：

1. **入口剥离与任务解析**：剥离作为总任务容器的入口节点 `lead`（永不作为子代理执行）。若调用时传入 `task` 参数，则覆盖入口 Lead 的总任务（方便直接复用空任务预设）。
2. **成环校验与受控回环校验**：`orderNodes` 在**前向边（`!e.loop`）**上用 Kahn 拓扑排序保证主图无环；`validateLoopEdges` 单独校验受控回环边（`e.loop === true`），要求起点必为条件节点、目标必为严格前向祖先（非入口 Lead）且回环互不交叉。
3. **可达性剪枝**：沿前向边按拓扑顺序计算有效入口路径，空分工且无有效子代理直接输入的 Lead 会阻断路径；下游若另有有效路径则保留。无有效路径的节点、上述无效 Lead、以及有效非祖先 Lead 旁的悬空子代理链会显示虚线并列入 `skipped`；悬空链剪枝到稳定后再导出计划。无出边提示与执行资格分离，合法终端子代理仍执行。运行期依赖、条件剪枝、回退路径与回环处理统一使用过滤后的有效图。先拒绝原图前向环；涉及有效节点的回环在有效图上重新校验，失效即报错而非静默删除。按拓扑顺序一次传播 Lead 祖先位集，避免剥叶时重复扫描整条链；客户端按拓扑／类型／分工缓存分类，纯坐标变化不重算。
4. **事件驱动并发池、条件剪枝、受控回环与断点续跑**：
   - 每个会话的运行进度保存在 `runBySession`，每次结束/熔断还会将快照存入 `lastRunBySession`；
   - 执行器维护一个**可调并发上限**（默认 4，可在 `⋯` 菜单或参数中调为 `1–8`）的**动态并发池（`inFlight` + `Promise.race`）**：
     - 只要有任意在跑子代理完成、空出并发槽位，**任何依赖已满足的下游子代理会立刻启动**，不再傻等同层较慢的兄弟节点；
     - 遇到**条件节点（`kind: "condition"`）**时，以轻量只读模式（`minimal`）+ 严格结构化 `outputSchema` 判断命中分支（支持默认 `if/else`、任意多路 `switch/case` 单选与 `multiMatch` 多选并行），随即阻断未命中出边并用祖先感知 BFS 剪枝未命中分支（包括防止上游 `session-ref` 侧线绕过条件）；若所有分支均未命中或条件节点自身失败，则绝不瞎猜分支，直接跳过中间分支转交最近下游 Lead（无下游 Lead 时熔断暂停）；
     - 遇到命中的**受控回环边（`loop: true, maxIterations: 1–10`）**时（`multiMatch` 下回环优先）：若未超单环上限与全局安全上限（`20` 次），精准重置 `descendants(入口) ∩ ancestors(条件)` 环内节点的运行状态（环外旁路不受影响），把打回理由注入回环入口（同时支持子代理与 `Lead` 节点），并在入口上一轮执行健康时自动复用其热子会话发送增量修正提示词（**与记忆钉选 `memoryChildId` 的优先级**：首轮优先进入钉选/记忆会话；若首轮健康完成，重试轮复用同一热会话发送增量修正；若首轮崩溃、空输出或热会话被 Host 拒绝，则该重试轮跳过 `memoryChildId`/`keepSession` 改开干净新会话带完整背景与打回理由重做，避免在损坏上下文里死循环）；若达到上限则熔断停止回跳，汇总 `1..N` 轮失败理由转交最近下游 Lead 拍板；
     - 遇到**中间 Lead 节点**（支持 `Lead → Lead` 阶段串联）时暂停并返回 `status: "need-lead"`；遇到**末尾终审 Lead**（无剩余下游）时直接一步返回 `status: "done"` 与 `finalLead`，无需多余回调轮次；
   - 支持 **`retryFailed: true`** 或 **`fromNodes: [...]`** 局部重跑：若画布原任务未改且未传入新 `task`，自动继承上次生效的覆盖任务（`effectiveTask`）并复用已成功节点的缓存结果（若画布任务变更或传入新 `task`，自动作废旧缓存）；同时 `briefFor` 会把总任务与全局约束一并下发到下游节点。传 `reset: true` 则从头重跑；传 **`cancel: true`** 或通过画布 **`⏹ 终止`** 触发并发命令 **`/canvas-stop`**（亦对齐 DSH 原生聊天停止按钮）时，立即调用 `subagents.interrupt(cid, { kind: 'user' })`、`drainDescendants([rootAgent])` 与 `rootAgent.cancel({ kind: 'user' }, { keepInbox: true })`，以 `abortPromise` 秒级跳出并发池、阻止拉起备用模型重试，同时保留已完成节点缓存并清空 `waitingLead` / `.run.json`；传入节点 ID 的 **`/canvas-stop <nodeId>`**（对应卡片单节点 `⏹`）则仅中止目标节点并标记中性 `stopped` 状态，阻断其出边经 `recomputeBranchPrune` 剪枝独享下游，让并行兄弟分支继续运行并保存缓存。

```mermaid
sequenceDiagram
    participant Chat as 主对话 (Lead)
    participant Exec as Host 执行器 (executePlan)
    participant Sub1 as 子代理 Wave 1 (并行 ≤4)
    participant Sub2 as 子代理 Wave 2 (并行 ≤4)

    Chat->>Exec: canvas_workflow()
    Exec->>Sub1: 并行 startActivation (节点 A, B)
    Sub1-->>Exec: 返回结果 (或结构化 JSON)
    Note over Exec: 遇到中间 Lead 节点，保留进度暂停
    Exec-->>Chat: status="need-lead" + results + sessions(紫线)
    Note over Chat: Lead 拍板（必要时可直接追问紫线子代理）
    Chat->>Exec: canvas_workflow(leadResult="拍板结论")
    Exec->>Sub2: 并行 startActivation (节点 C, D)
    Sub2-->>Exec: 返回结果
    Exec-->>Chat: status="done" + results + failed + skipped
```

---

## 3. 三种连线的底层语义差异

三种连线不只是视觉颜色区分，在 Host 执行器里对应完全不同的数据与会话通道：

| 连线类型 | 颜色 | 运行时底层行为 |
|---|---|---|
| `prompt` | 灰 | 将上游输出文本作为独立 Markdown 章节拼入下游 `briefFor` prompt。 |
| `structured` | 蓝 | `spawnOnce` 检测到节点有 `structured` 出边时，**自动**在 `startActivation` 中注入 JSON `outputSchema`（`type: "object", additionalProperties: true`）；执行完成后通过 `textOf` 优先提取解析后的 `result.structured` 序列化为 JSON，再以 `` ```json `` 代码块交给下游。 |
| `session` (`session-ref`) | 紫 | **指向子代理时**：查找上游节点的 `childId`（优先进程内 `liveChild`，重启后兜底读落盘 `childByNode`），直接作为 `childId` 传入 `startActivation`，下游**在上游的同一个子会话里继续跑**（完整保留上游上下文与工具历史，无需重新读代码库）；<br>**指向 Lead 时**：在 `need-lead` 返回的 `sessions: [{ label, childId }]` 里上报该子会话 ID，主对话可直接给对应子代理发消息追问或下达补修。 |

---

## 4. 记忆冷恢复、备用模型与失败隔离

### 记忆（`keepSession`）与冷恢复
- Host 维护两层 LRU 封顶映射：`liveChild`（当前进程内活跃会话）和 `childByNode`（随 `.workflow-canvas-state.json` 原子落盘，按 `sessionId::nodeId` 隔离）。
- 节点开启记忆后，再次运行时按 **`memoryChildId`（节点下拉显式钉选）→ `childByNode`（持久化记忆槽）→ `liveChild`（进程内最近会话）** 顺序尝试复用旧 `childId`，确保临时关闭记忆的实验不会覆盖已存记忆。
- **Host 重启后的冷恢复**：重启后 `liveChild` 为空，执行器会用落盘的 `childByNode` 尝试冷恢复；如果 Host 拒绝激活（`activation-failed`），插件会自动清除过期记录并无缝改开新会话，不会卡死工作流。

### 失败恢复、真实错误提取、瞬态重试与熔断隔离
- 执行器严格对齐 DSH 0.3.0 `SubagentResult` 与可选 `sessionQuery` 契约：
  1. **真实错误提取与 `UNSUPPORTED_REASONING_EFFORT` 自动重试**：鉴于宿主 `spawn` 本地捕获路径不填充 `diagnostic`，当子代理返回 `stopReason: "error"` 且缺少 `diagnostic` 时，插件通过可选 `scope.get('sessionQuery')`（`listEvents` + `readEvent` / `readSession`，按 `inheritedEventCount` 排除继承事件）回读子会话持久化日志中 `turn/end.data.reason.error` 的真实错误码与消息；若命中 `UNSUPPORTED_REASONING_EFFORT`，自动剥离 `reasoningEffort` 回退到模型默认档位原地重试一次（同时客户端切换模型也会自动清理不兼容的 `reasoning` 档位）；
  2. **首轮严格 JSON 救援**：当条件或 `structured` 节点已输出严格合法的 JSON 文本但未调用 `structured_output` 工具、被宿主改写为 `error`（无 `diagnostic`）时，直接从输出中救援合法 JSON，零额外重试成本；
  3. **只读瞬态重试与无 Schema 降级**：仅对 `minimal` / `condition` 只读节点在 `429/502/503/504/超时` 等瞬态错误时执行 1 次可中断退避重试（`600ms`），或在非 `max-tokens`/`refusal` 的 Schema 报错时降级无 Schema 重试一次；**永不自动重跑可写 `standard` 节点**；
  4. **备用模型降级与熔断**：若配置了 `fallbackModel` / `fallbackProvider` 则用备用模型重试一次（跨模型切换时自动不沿用主模型的不兼容 `reasoning` 档位）；检测到权限/沙箱拒绝或连续 2 次 `activation-failed` 时主动熔断防白耗额度；其余单点失败记入 `failed` 并在下游 prompt 头部插入警告，不中断无关分支。

---

## 5. 实时状态胶囊与点击直达子会话

1. **节点反查标记**：`spawnOnce` 启动子代理时，固定把 `spec.label` 设为 `<节点名>#<nodeId>`。
2. **状态与遥测实时追踪**：客户端在对话运行期间每 700ms（以及挂载与每轮结束时）读取 `sessions.list` 投影中的 `subagentCatalog` 与 `subagentTiming`，用末尾正则 `/#([^\s#]+)$/` 精准反查子代理状态（`running` 具最高优先级，避免多轮重试被历史记录覆盖）与 `childId`；同时轮询 Host 写入的 `<workspace>/.dsh/canvas/<sid>.run.json` 获取条件判决（`decisions`）、剪枝集（`pruned`）、阻断边（`blockedEdges`）、回环实时轮次（`loopCounts` / `nodeAttempts`）、待拍板状态（`waitingLead`）以及零 Token 复盘快照（`summary`：各节点耗时、回退/续接标记、终审交付等待与回环历史，绝不注入模型上下文）。
3. **Lead「待拍板」权威状态、禁用态隔离、统一终止与执行复盘**：优先以 `.run.json` 报告的权威状态为准（`need-lead` 高亮 **`⏸ 待拍板`**，`halted` / `done` / `idle` 绝不误回弹锁死），仅在缺失 `.run.json` 时回退到前向边启发式推导；画布未启用（`!enabled`）时主对话的普通任务绝不会点亮 `⏹ 终止` 或入口 Lead 运行态；左上角 **`⏹ 终止`** 按钮常态可见（空闲灰标、启用且运行或待拍板时亮红）；左下角 **复盘** 胶囊同样常驻可见（运行前呈灰色，运行后亮起并同步 `⋯ → 📊 执行复盘` 展示本地统计与一键导出 Markdown）。
4. **终审 Lead 交付语义**：流程停在终审 Lead 时，`.run.json` 写入 `delivery`（`pending` → `delivered` / `aborted` / `failed` / `incomplete` / `empty` / `unknown`）。Host 在该根 Agent 进入 `idle` 后读取根回合 `turn/end.reason` 判定（`delivered` 还要求最终 assistant 文本非空），因此 Lead 会先显示 **交付中**，真正写完才变绿。交付期间入口显示 **等待本轮回复** 且不提供任何 `⏹`；终态运行不再暴露节点级/全局停止，残留的 `running` 节点会按已发布的 summary 状态收口。交付完成后用 `turn/end.time` 扩展 summary 总时长与终审 Lead 耗时，冷恢复不会把停机时间计入。
5. **一键直达真实子对话**：点击任意子代理节点左下角状态胶囊（如 `进行中 ↗` / `已完成 ↗`），客户端调用 `sidebarRight.openResource('dsh-resource://subagentchat/session/<childId>?parent=<sessionId>&mode=<mode>', { kind: 'subagentchat', preferNewPane: true })`，直接在新侧边窗格打开该子代理的真实对话记录。
6. **分组注释框与独立便签**：注释元数据通过 `/canvas-sync` 与 `.dsh/canvas/<sid>.json` 在端到端间同步（AI 侧仅读写语义字段 `id` / `title` / `body` / `color` / `fontSize` / `nodeIds`，绝不参与 DAG 执行或消耗子代理 Token）。新建注释默认蓝色；框选或点击标题可选中（蓝色描边），`Delete` 删除选中注释。

---

## 6. 会话级强上下文、Skill 与工具引导机制

为了让模型在开启画布后稳定、准确地遵循编排而又不污染其它会话或子代理，插件采用四层协同引导：
1. **会话级 `systemPrompt.context` 强注入**：仅对画布处于「`● 已启用`」的当前主会话（按 `sessionId` 严格匹配，绝不泄漏到子代理）每轮自动注入画布摘要（节点概览、受控回环条数、全局参考数、记忆/权限/断点续跑提示；若暂停在中间 Lead 则注入待拍板说明、`leadResult` / `cancel: true` / `reset: true`、下游热改 `canvas_patch` 提示与回环打回理由）。
2. **Skill 目录注册**：`index.js` 通过 `ctx.skills.registerProvider` 注册内置技能 `workflow-canvas`，摘要中包含中英触发词（`画布 / 工作流 / 预设 / 条件分支 / 回环 / 注释`）与全部 5 个 `canvas_*` 工具名；正文读取自 [skills/workflow-canvas/SKILL.md](../skills/workflow-canvas/SKILL.md)。
3. **工具说明互指**：`canvas_inspect`、`canvas_preset`、`canvas_generate`、`canvas_patch`、`canvas_workflow` 的工具描述协同引导模型按需加载 `workflow-canvas` 技能，而工具定义始终在上下文中。
4. **项目级锁定（可选）**：在项目 `AGENTS.md` 中加一行显式指令，可在任意对话中实现最高触发稳定性。

---

## 7. 工作区入口与会话任务调度

Workflow 标签的主流程按“会话”而不是“节点”组织。这里要刻意区分两个目的：会话任务管“在哪个会话里干、和别的任务并行还是串行”，原工作流画布管“Lead / 子代理 / 条件 / 回环组成的多代理图”。UI 入口复用，语义不混用。


1. **入口**：工作区卡片墙 → 工作区会话列表（默认隐藏已归档）→ 点会话进入「会话任务」；会话行右侧的「画布」与任务面板里的「高级画布」进入原来的工作流画布。原画布的节点、执行器和 Lead 语义保持不变，只是不再是主界面。每个会话头部右侧工具位还有插件快捷入口，点击直接打开/聚焦 Workflow 并锚定当前会话。左侧栏通过 `sidebar.panellist`（id `session-jobs`，order 12）注册「排队中」面板，和 `schedules` 同列；行尾数字用 `sidebar.panellist.trailing` 注册，内部 `useWfJobs()` 订阅任务 store，统计 `waiting + launching` 数量（>99 显示 `99+`，为 0 时不渲染）。中间主区域用 `main` keyed slot（同 id）打开「会话任务流程」：复用 `WorkflowCanvas`，以 `flowView` 只读载入 `wfQueueFlowGraph` 收集的全部任务/会话及依赖（包括已完成、已启动历史），`wfQueueFlowLayout` 按工作区切列；同一工作区内的多条独立流程横向并排、同一等级，链内后置任务在上、前置在下，分叉并排（`direction: 'tb'`），节点是任务或会话、箭头从等待/排入的前置指向后续，向上连线走下方卡片顶部到上方卡片底部的短路，同一对节点只画一条线；页面复用「未归档 / 全部任务 / 已归档」三段筛选。等待或排入的目标若是某个任务自己的会话，连线接回那个任务节点（同一会话取最早拥有它、且不是当前任务的任务）并在那里分叉，标签写「等任务 #N 结束后」「在任务 #N 的会话中排队」，不再另起孤立会话分支；只有找不到会话所属任务时才显示会话节点。移除的任务把当时完整记录与删除时间写入 `session-job-tombstones` 墓碑存储（保留正文、附件元数据与错误），删除卡片继续显示原任务内容、只标「已删除」：只要所在连通链还有活动任务，就以已删除蒙版保留在画布上；整条链全部移除或历史任务修剪掉最后一个活动任务时，连同墓碑一起消失。画布保留平移缩放并只读渲染这些连线，编辑控件与键盘快捷键隐藏或忽略。点等待中的任务会带 `editJobId` 定位到任务板并打开编辑器，点会话则打开该会话的会话任务板；等待中的画布节点复用同一组「接在后面新建」「在它的会话中排队」「立刻」操作。
2. **任务数据**（localStorage `dsh-workflow-canvas:v1:session-jobs`）：
   - `sessionMode: new | inherit`（界面文案：`新会话` / `在 [目标] 中排队`）；排队目标可以是某个已有会话，也可以是前面某个任务（`inheritSessionId` / `inheritJobId`）。
   - `relation`：`now`（并行）、`afterSession`（等某个会话结束）、`afterTask`（等某个任务结束；`afterTaskId` 指向前面某个任务，含仍在等待的任务）。它与 `sessionMode` 相互独立：串行排队任务同时带等待目标和排队目标。旧版的 `afterJob` 只保留读取与迁移，不再作为新建入口；编辑旧记录时会转成 `afterTask` 或 `afterSession`。
   - 界面先选**运行方式**：`立即开始`（`relation: now`，新会话立即开始）或 `等 [目标] 结束后`（先选等待目标，再选执行会话）；再选**执行会话**：`立即开始` 时只有 `新会话` 并自动选中，`等 [目标] 结束后` 时可在 `新会话` 与 `在 [目标] 中排队` 之间选。
   - 等待模式下两个限宽可搜索组合框分别嵌在各自单选项行内：`等 [目标] 结束后`（会话或前面任务，默认本会话）与 `在 [目标] 中排队`。两者并列、各自独立，不是互斥二选一。均按名称或 ID 过滤、选项显示 ID，列表通过 `useDocumentPortal` 挂到文档层，避免被右侧栏裁切。选等待中的任务就是「串一个再串一个」，新任务会在等待目标结束且其会话空闲后才进入排队目标。
   - 默认值：从会话进入任务面板时是 `等当前会话结束后` + `新会话`；工作区任务板是 `立即开始` + `新会话`（自动选中）。
   - `status: waiting | launching | launched | done | failed | cancelled`；每个任务有一个工作区内递增的序号 `seq`，供界面按 `#N` 引用；任务列表按 `seq` 倒序显示（最新在最前），不用往下滚就能看到最新任务。启动中的任务在 `sessions.create` 返回后立即记下目标 `sessionId`，所以卡片在提示发送完成前就能「打开会话」。
   - localStorage 中的任务列表与删除蒙版墓碑是界面状态的最终依据。有任务 UI 订阅时，插件每 1.2 秒比对两者的原始存储并在变化时重读、通知订阅者（任务列表变化还会唤醒调度器）；调度器每次扫描前也会先对账。写入型操作（创建、编辑、取消、移除、立刻开始）先重读最新存储再改，移除任务前还会先对账墓碑，不拿旧快照覆盖其它实例刚写的状态。
   - 任务发出提示时带上自己的 `requestId`，之后保留目标会话的事件窗口，按 `user/message.source.rpcId` 找到这条任务消息，再以它所在 `turn/end` 的原因结算：`completed` → `done`，`aborted` → `cancelled`，`error` / `blocked` / `max-tokens` / `interrupted` / `forked` → `failed`（带上具体原因）。同时保存 `promptSeq`、`turnNumber` 与 `endedAt`，刷新后可接着判断。没有 `requestId` 的旧 `launched` 记录在目标会话连续空闲 650ms 后补记为 `done`；会话已不存在则记为 `failed`。
   - 等待目标按同一份会话目录判定：目录未就绪时一律继续等，目录就绪但等待的（或前置任务所属的）会话已被删除/归档时，视为该目标已经结束，不再卡在等待状态，任务经空闲确认后继续执行。任务本身仍在等待或启动中时不受此判断影响。
   - 等待中的任务行和卡片在「接在后面新建」「在它的会话中排队」右侧提供 **立刻**：点击后把该任务的 `relation` 改回 `now` 并清空等待目标，保留执行会话（新会话或排队目标），下一次调度立即启动。若要排入的目标任务尚未启动，则只提示目标会话未准备好，不改任务记录。
   - 任务建出的新会话不能只在 Host 上挂进工作区，还必须在左侧工作区列表里看得见。`wfRefreshWorkspaceView` 把会话放进客户端工作区快照后，插件再对它调用 `uiWorkspace.pinSession` 和 `unpinSession`：左侧栏可能处于手动排序，每个工作区默认只显示前 5 个非空会话，其余藏在「展开其余 N 个会话」后面；后台新建的会话原本会被追加到手动顺序末尾。固定在 DSH 里是那个会重写手动顺序、把会话排到最前并立刻触发侧栏重绘的公开操作；随后取消固定只去掉 Host 的固定标记，保留这个位置。全程不切换当前会话。
   - 等待中的任务会出现在工作区**会话列表**的「等待中的任务」区（带等待标记），不提前创建 DSH 会话；点那一行或任务卡的等待卡片，输入区进入编辑态，保留任务 id/序号，可改内容、附件、会话来源与等待对象，保存后继续等待。依赖成环（如 A 等 B、B 等 A）会被拒绝。等待行和等待卡片还各提供「接在后面新建」与「在它的会话中排队」两个直接入口，分别预填 `afterTaskId` 和 `inheritJobId`，不用先去发现等待对象选择器；等待任务尚未创建会话，因此排队目标在它启动、拿到会话后才解析。
3. **调度**：客户端定时扫描 `waiting` 任务。
   - 新会话 + 并行：立刻 `sessions.create({ workspaceId })` 并 `prompt(..., 'queue')`。
   - `inherit` 到已有会话：直接向该会话 `prompt(..., 'queue')`；会话正在跑时由 DSH 队列排在当前回合之后。
   - `inherit` 到前面任务：等前面任务的提示被接受并拿到会话 id 后，再向同一会话排队。
   - 等任务：来源任务仍在等待、启动或运行（`launched`）时继续等；来源任务以 `done`、`failed` 或 `cancelled` 结束且有会话后，再按等会话的规则等它的会话空闲后启动。来源任务在启动前就失败或取消（没有会话）时，让依赖它的任务失败。
   - 等会话：轮询会话目录的 `running`；目标不运行并连续稳定 650ms 后启动。
   - 任何新会话任务创建会话后都调用 `wfRefreshWorkspaceView`：用工作区路径解析现有工作区（幂等）并把最新 `sessionIds` 合并进客户端工作区快照，使新会话立即出现在所属工作区下。
   - `在 [目标] 中排队` 的排队目标若是前面任务，那个目标处于 `launched` 或 `done` 且已有会话即可排队，不用等它整个结束；但任务若还设了等待目标，则先等那个目标结束、其会话空闲，再排入目标会话（排队目标本身忙没关系，提示会在 DSH 队列里排队）。
4. **并发与持久化**：任务执行包在 `navigator.locks` 的独占锁 `dsh-wfc-job:<id>` 中；多个标签页通过 `storage` 事件同步任务列表，避免同一任务被重复启动。等待中的任务在刷新页面后会继续扫描；已经发进 DSH 队列的提示由 DSH 负责执行。
5. **导航**：点击会话行会用 `uiWorkspace.openSession` 切到该会话，并在 sessionStorage 记下“打开会话任务 / 高级画布”的意图；新会话的 Workflow 标签挂载时消费该意图。目标会话挂载后重试 `sidebarRight.openTab('workflow')` 把标签带回前台。任务启动不会强制切换当前会话，目标会话可从任务卡片上的「打开会话」进入。会话列表里的等待任务行会把该工作区任务面板打开到对应任务的编辑态。会话头部的插件图标是开关：当前会话的右侧栏已展开且当前活动标签就是 Workflow 时，直接收起右侧栏（不写新的打开意图）；否则请求当前会话的 `board` 视图并调用 `sidebarRight.openTab('workflow')`；Workflow 标签已经挂载时由 `wfSubscribePanelIntent` 立即切换，尚未挂载时由新标签在挂载时消费 sessionStorage 意图。

6. **附件**：任务输入框支持粘贴截图、拖放/选择文件。图片（DSH 支持的 png/jpeg/webp/gif）与普通文件在任务创建时写入浏览器 IndexedDB（`dsh-workflow-canvas` / `job-attachments`），localStorage 的任务记录只保存文件名、大小、类型和 id。编辑等待任务时先把旧附件字节读回来，保存时替换元数据并删除被移除的附件。任务真正启动、目标会话确定后，才调用 `ctx.fileUpload.uploadImage` / `upload` 为目标会话取得 receipt，再用 `{type:'file', receiptId}` 加文本组成 prompt；图片上传服务不可用时退回 `{type:'image', mediaType, data}`。任务启动、取消、失败或删除后会清理本地二进制。等待中的任务刷新后也能带着附件继续。附件只在启动时才绑定会话，所以保留了“新会话 / 等会话”的语义，不需要提前创建目标会话。

内置的 DSH 完整输入框绑定当前会话并发送即入该会话；会话任务要先保存、再决定目标与时机，所以这里复用的是它的附件上传和 prompt 附件语义，而不是嵌入整个 composer。

限制：客户端调度器依赖 DSH 页面开着；“任务完成”按任务那条消息所在回合的 `turn/end` 判定，同一会话里排在别的回合之后的提示仍由 DSH 队列保证先后。已经进入 DSH 队列的提示，插件没有取消接口。
