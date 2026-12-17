#!/usr/bin/env bash
# 提交前格式化暂存文件（前端），只处理暂存区，格式化后重新暂存。
set -uo pipefail

root="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
[ -n "$root" ] || exit 0
cd "$root" || exit 0

# 前端：项目根有 prettier 配置和本地 prettier 时才格式化。
web_files=()
web_n=0
while IFS= read -r f; do
  [ -n "$f" ] || continue
  # client.js 是构建产物，禁止格式化手改
  [ "$f" = "client.js" ] && continue
  case "${f##*.}" in
    js | jsx | ts | tsx | mjs | cjs | vue | css | scss | less | html | json)
      web_files[$web_n]="$f"
      web_n=$((web_n + 1))
      ;;
  esac
done < <(git diff --cached --name-only --diff-filter=ACMR)

if [ "$web_n" -gt 0 ]; then
  has_config=0
  for name in .prettierrc .prettierrc.json .prettierrc.yml .prettierrc.yaml .prettierrc.js .prettierrc.cjs .prettierrc.mjs prettier.config.js prettier.config.cjs prettier.config.mjs prettier.config.ts; do
    [ -e "$root/$name" ] && has_config=1
  done
  [ -f "$root/package.json" ] && grep -q '"prettier"' "$root/package.json" 2>/dev/null && has_config=1
  prettier_bin=""
  [ -x "$root/node_modules/.bin/prettier" ] && prettier_bin="$root/node_modules/.bin/prettier"
  if [ "$has_config" -eq 1 ] && [ -n "$prettier_bin" ]; then
    partial=0
    for f in "${web_files[@]}"; do
      [ -n "$(git diff --name-only -- "$f")" ] && partial=1
    done
    if [ "$partial" -eq 1 ]; then
      echo "❌ pre-commit：暂存前端文件还有未暂存改动，请先 git add 全部或 git restore --staged。" >&2
      exit 1
    fi
    echo "[pre-commit] prettier 格式化 $web_n 个暂存文件"
    if ! "$prettier_bin" --write --ignore-unknown "${web_files[@]}" >/tmp/precommit-prettier.$$ 2>&1; then
      echo "[pre-commit] ⚠️ prettier 执行失败：" >&2
      tail -5 /tmp/precommit-prettier.$$ >&2
    fi
    rm -f /tmp/precommit-prettier.$$
    for f in "${web_files[@]}"; do
      if [ -n "$(git diff --name-only -- "$f")" ]; then
        git add -- "$f"
        echo "[pre-commit] 已格式化并重新暂存：$f"
      fi
    done
  else
    echo "[pre-commit] 暂存前端文件 $web_n 个，未发现 prettier 配置或本地 prettier，跳过"
  fi
fi
exit 0
