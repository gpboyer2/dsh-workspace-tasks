# 贡献指南

欢迎提交 PR 修 bug、加功能或补文档。本仓库是 DeepSeek Harness 的工作区会话任务插件，原可视工作流画布保留为高级画布，改动同时涉及宿主侧与客户端。

## 开始之前

- clone 后执行 `npm run hooks:install` 启用提交前门禁。
- 先读 `AGENTS.md` 的仓库地图、DSH 宿主 API 契约与不变量；客户端源码在 `src/client/`，`client.js` 由 `npm run build` 生成，不要手改。
- 新增功能、修 bug 时同步补测试和文档。

## 可以改的内容

- `lib/`、`src/client/`、`test/`、`docs/`、`locale/`、`skills/`、`README*.md` 与 `CHANGELOG*.md`。
- 改动要过 `npm run check`、`npm test`、`npm run check:precommit`；动了客户端源码后跑 `npm run build` 一并提交生成的 `client.js`。

## 受保护文件（PR Guard 会拦）

- `.github/`、`.githooks/`、`AGENTS.md`、`LICENSE`
- `package.json`（版本号由发布流程维护）
- `client.js`（生成产物）
- `scripts/check*.mjs`、`scripts/precommit-format-staged.sh`（门禁本身）
- 删除文件（确需删除，由维护者加 label `allow-deletions`）

## 命名规范

所有对外标识共用一套 type 词表：

`feat|fix|refactor|docs|chore|test|perf|build|ci|style|hotfix|revert`

### 分支名

`<type>/<issue>-<slug>` 或 `<type>/<slug>`；历史写法 `feature-<slug>` 也放行

- type 取自上面的词表；
- slug 全小写 kebab-case（字母数字，用 `-` 连接），2–50 个字符；
- issue 号为可选前缀；
- 例：`feat/123-login-oauth`、`fix/1666-dola-conflict`、`refactor/spec-arch-lib-utils`；
- 长驻分支（main / dev / develop …）与机器人分支（release-please / dependabot / renovate）自动放行。

### PR 标题 / commit

`type(scope): 摘要`

- 合并只允许 Squash，PR 标题会成为最终 commit 消息；
- 多提交时仍用一个 type(scope)，摘要写全部改动，不能照抄其中一条 subject。

### 发布 tag

`v<semver>`，例如 `v1.4.2`。
