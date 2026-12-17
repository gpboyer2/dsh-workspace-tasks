#!/usr/bin/env node
/**
 * @file 从 `git diff -U0` 的文本里解出本次新增的行，供两个提交前检查器共用。
 */

/** 返回 [{ no, text }]，no 是暂存区版本里的行号。 */
export function parseAddedLines(diffText) {
  const added = [];
  let no = 0;
  for (const line of diffText.split('\n')) {
    const m = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/);
    if (m) { no = Number(m[1]); continue; }
    if (no && line.startsWith('+') && !line.startsWith('+++')) { added.push({ no, text: line.slice(1) }); no++; }
  }
  return added;
}

/** 只要行号集合的调用方用这个。 */
export function addedLineNumbers(diffText) {
  return new Set(parseAddedLines(diffText).map((l) => l.no));
}
