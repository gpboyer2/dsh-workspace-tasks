#!/usr/bin/env node
/**
 * @file 单文件行数检查器：业务源码单个文件不超过 800 行，历史超长文件只减不增。
 *
 * 用法：node scripts/check-file-length.mjs；退出码 0 = 合规，1 = 有文件超长。
 *
 * 历史超长文件登记在 LEGACY_BASELINES 里，行数高于登记值即失败；缩到 800 行以下后删掉对应条目。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 单文件行数上限。 */
export const MAX_LINES = 800;

/** 业务代码所在目录，相对仓库根；client.js 是生成的单文件，不查。 */
export const BUSINESS_DIRS = ['lib', 'src/client', 'scripts'];

/** 根级业务入口文件。 */
export const BUSINESS_ROOT_FILES = ['index.js'];

/** 生成物，不按手写代码的行数规则检查。 */
export const GENERATED_FILES = new Set(['client.js']);

/** 历史超长文件的行数基线：只能往下拆，不许再涨。 */
export const LEGACY_BASELINES = {
  'src/client/20-workflow-canvas.js': 6387,
  'lib/graph.js': 2006,
  'lib/executor.js': 1379,
};

/** 参与检查的源码扩展名；样式表、文档、配置不属于业务代码。 */
const CODE_EXTS = new Set(['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts']);

/** 永远不进的目录：依赖、构建产物、覆盖率报告。 */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.vite', '.agents']);

/** 统计文件行数，与 `wc -l` 同口径。 */
export function countLines(text) {
  if (text.length === 0) return 0;
  const breaks = text.split('\n').length - 1;
  return text.endsWith('\n') ? breaks : breaks + 1;
}

/** 是否算参与检查的源码：排除类型声明文件。 */
export function isBusinessCodeFile(absPath) {
  const base = path.basename(absPath);
  if (base.endsWith('.d.ts')) return false;
  return CODE_EXTS.has(path.extname(base).toLowerCase());
}

/** 递归收集源码文件，返回绝对路径。 */
function collectInDir(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collectInDir(abs, out);
    } else if (entry.isFile() && isBusinessCodeFile(abs)) {
      out.push(abs);
    }
  }
  return out;
}

/** 扫描业务代码，返回已扫文件与违规清单。 */
export function scanBusinessFiles({ root = REPO_ROOT, dirs = BUSINESS_DIRS, rootFiles = BUSINESS_ROOT_FILES } = {}) {
  const absFiles = [];
  for (const dir of dirs) {
    const absDir = path.join(root, dir);
    if (fs.existsSync(absDir)) collectInDir(absDir, absFiles);
  }
  for (const file of rootFiles) {
    const abs = path.join(root, file);
    if (fs.existsSync(abs) && isBusinessCodeFile(abs)) absFiles.push(abs);
  }

  const scanned = [];
  const violations = [];
  for (const abs of absFiles) {
    const file = path.relative(root, abs).split(path.sep).join('/');
    if (GENERATED_FILES.has(file)) continue;
    const lines = countLines(fs.readFileSync(abs, 'utf8'));
    scanned.push({ file, lines });
    if (lines > MAX_LINES) {
      const baseline = LEGACY_BASELINES[file];
      if (baseline === undefined) {
        violations.push({ file, lines, over: lines - MAX_LINES, legacy: false });
      } else if (lines > baseline) {
        violations.push({ file, lines, over: lines - baseline, legacy: true, baseline });
      }
    }
  }

  scanned.sort((a, b) => a.file.localeCompare(b.file));
  violations.sort((a, b) => b.over - a.over);
  return { maxLines: MAX_LINES, scanned, violations };
}

function main() {
  const { scanned, violations } = scanBusinessFiles();

  if (scanned.length === 0) {
    console.error('❌ 一个源码文件都没扫到：检查范围配错了（应为 lib、src/client、scripts、index.js）。');
    process.exit(1);
  }

  if (violations.length === 0) {
    console.log(`行数合规：${scanned.length} 个源码文件全部不超过 ${MAX_LINES} 行（历史超长文件不得高于登记基线）`);
    process.exit(0);
  }

  console.error(`❌ 源码文件超长 ${violations.length} 个（上限 ${MAX_LINES} 行）：\n`);
  for (const v of violations) {
    if (v.legacy) {
      console.error(`  · ${v.file}  ${v.lines} 行（历史基线 ${v.baseline} 行，涨出 ${v.over} 行；该文件原本就超长，只能继续拆）`);
    } else {
      console.error(`  · ${v.file}  ${v.lines} 行（超出 ${v.over} 行）`);
    }
  }
  console.error('\n拆法：按职责把文件切成几个模块，每个文件只留一件事；不要靠压缩排版过关。');
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
