## 这次改了什么

## 合规确认

- [ ] 没有改受保护文件（`.github/`、`.githooks/`、`AGENTS.md`、`LICENSE`、`package.json`、`client.js`、`scripts/check*.mjs`、`scripts/precommit-format-staged.sh`）
- [ ] 没有手改 `client.js`（如需变更，来自 `npm run build`）
- [ ] 没有改版本号
- [ ] 没有删除文件（或已由维护者加 `allow-deletions` label）
- [ ] 分支名符合 `<type>/<slug>`（或历史 `feature-<slug>`）命名规范
- [ ] PR 标题符合 Conventional Commits；多提交 PR 的标题是聚合标题
- [ ] 已跑 `npm run check`、`npm test`、`npm run check:precommit`
