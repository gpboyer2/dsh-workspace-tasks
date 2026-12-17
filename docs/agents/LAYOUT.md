# 目录地图与文件规范

> 本文件是「文件和目录放哪里」的唯一权威清单，由根目录 [`AGENTS.md`](../../AGENTS.md) 引用。
> 冲突时以本文件为准：`AGENTS.md` 只留引用，不再重复登记。

## 一、目录地图

规则：已登记目录内部可以正常新增文件，文件名必须过下面「文件命名」那几条；树里没有的目录不许新建，确实要新建时先把条目写进这棵树。

| 想干的事 | 树里已登记的位置 | 不许出现的写法（举例） |
| --- | --- | --- |
| 写插件宿主侧逻辑 | `lib/` | `backend/` `server/` |
| 写客户端源码片段 | `src/client/` | `frontend/` `web/` |
| 放构建后的客户端单文件 | 根级 `client.js`（生成物，勿手改） | `dist/` `build/` |
| 写自动化测试 | `test/` | `tests/` `__tests__/` `spec/` |
| 放项目级文档 | `docs/` | 根级 `REPORT.md` `NOTES.md` `验收.md` |
| 放文档配图 | `docs/images/` | `docs/assets/` `docs/pic/` `docs/img/` |
| 放给 AI 的规则文档 | `docs/agents/` | `docs/rules/` |
| 放功能架构反推产物 | `docs/spec-arch/` | `docs/specs/` `docs/design/` |
| 放验收用例与规范 | `docs/verify/testcases/` | `docs/acceptance/` `testcases/` |
| 放验收当次证据 | `output/`（整目录 gitignore） | 把证据提交进 `docs/` |
| 放长期保留的检查脚本 | `scripts/` | `tools/` `ci/` |
| 放 GitHub 配置与门禁 | `.github/` | 根级 `workflow.yml` |
| 放 git 钩子 | `.githooks/` | `.husky/` |
| 放技能说明 | `skills/workflow-canvas/` | 根级 `SKILL.md` |
| 放语言包 | `locale/` | `i18n/` `lang/` |
| 放备份 / 旧版本 | 不许备份，用 git 历史 | `bak/` `backup/` `old/` `*-copy` `v2/` |

三秒判定法：先问「这个东西属于哪个已登记用途」，找到就用那一个位置；一个都找不到，才允许新建，而且必须先写进下面的目录树、再创建目录。

```
dsh-workspace-tasks/
├── AGENTS.md                    仓库开发约束与架构地图
├── README.md                    英文说明
├── README.zh.md                 中文说明
├── CHANGELOG.md                 英文变更记录
├── CHANGELOG.zh.md              中文变更记录
├── CONTRIBUTING.md              贡献说明（github-guard-kit 维护）
├── LICENSE
├── package.json                 包清单与 npm 脚本
├── index.js                     插件宿主入口
├── client.js                    构建生成的客户端单文件（勿手改）
├── icon.svg                     插件图标
├── cordis.patch.yml             DSH 插件挂载声明
├── .gitignore
├── .githooks/                   版本库自带 git 钩子，靠 npm run hooks:install 启用
│   └── pre-commit               提交前跑格式化与五项检查
├── .github/                     GitHub 配置与合并门禁
│   ├── CODEOWNERS
│   ├── pull_request_template.md
│   ├── ISSUE_TEMPLATE/
│   ├── guard/
│   │   └── guard.mjs            PR Guard 的硬门禁脚本
│   └── workflows/
│       ├── test.yml             CI：check + test
│       └── pr-guard.yml         PR Guard 工作流
├── docs/                        项目级文档
│   ├── DETAIL.md                实现细节
│   ├── MECHANISM.md             机制说明（英文）
│   ├── MECHANISM.zh.md          机制说明（中文）
│   ├── images/                  文档配图
│   ├── agents/                  给 AI 会话看的规则
│   │   ├── LAYOUT.md            本文件
│   │   ├── COMMENTS.md          注释规范
│   │   └── MD-WRITING.md        md 写作规范
│   ├── spec-arch/               功能架构反推产物
│   │   └── task-orchestration/
│   │       └── evidence/
│   └── verify/                  验收规范与测试用例
│       └── testcases/
│           └── business/        按业务线拆分的测试用例 CSV
├── lib/                         宿主侧模块：执行器、图算法、存储、工具注册等
├── src/
│   └── client/                  客户端源码片段（按 build-client.mjs 顺序拼接）
├── scripts/                     构建与检查脚本
├── test/                        Node 内置测试套件
├── locale/                      中英文语言包
└── skills/
    └── workflow-canvas/
        └── SKILL.md             运行时 DSH 插件技能说明
```

### 根目录只许有这几个文件

根级只允许：

`AGENTS.md` `README.md` `README.zh.md` `CHANGELOG.md` `CHANGELOG.zh.md` `CONTRIBUTING.md` `LICENSE` `package.json` `client.js` `index.js` `icon.svg` `cordis.patch.yml` `.env` `.env.example` `.gitignore` `.DS_Store`

根级目录同理锁死，只许目录树里登记的 `.githooks/` `.github/` `docs/` `lib/` `src/` `scripts/` `test/` `locale/` `skills/`，以及被 gitignore 的 `node_modules/` `.agents/` `.dsh/` `output/`。

### 文件命名也别乱来

1. 文件名用英文小写 + 连字符、下划线或点，不用中文、不用空格、不用拼音；`docs/verify/testcases/business/` 下的业务线测试用例 CSV 例外，用中文业务线名 + `.csv`。
2. 同一个东西别出现"第二版文件名"：`AGENTS-v2.md` `README-new.md` `xxx-final.md` `xxx-最终版.md` `xxx-副本.md`；要改就直接改原文件。
3. 文档正文放 `docs/`，不许散落在根目录和代码目录里。
4. 临时文件必须被 gitignore；不把临时文件路径写进文档或代码。
5. 图片只许放在 `docs/images/`，根级图标只允许 `icon.svg`。

### 新建目录 / 新建文件的硬流程

1. 先查上面的「想干的事 → 已登记位置」表，能对上就用已登记位置。
2. 对不上才允许新建；必须同一次改动里先把新条目写进本文件的目录树，再创建目录。
3. 新建目录里暂时没文件时放一个 `.gitkeep`，否则 git 不跟踪这个目录。
4. 目录名用英文小写 + 连字符，不用中文、不用空格、不用拼音。
5. 一个用途只有一个目录；同义目录并存时保留登记的那个，另一个清空后删掉。
6. 不许删除或改名本文件里的已登记目录；要动结构，先改本文件，再动磁盘。

### 可选自检

```bash
npm run check:layout
npm run hooks:install
npm test
```
