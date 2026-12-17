#!/usr/bin/env node
/**
 * @file 单行委托函数检查器：函数体只有一行、且只是把参数原样转给另一个函数的，算垃圾包装。
 *
 * 典型：`function normalizeSentAt(v) { return toBusinessIso(v); }`。
 * 用法：node scripts/check-delegate-wrapper.mjs [--all]；退出码 0 = 合规，1 = 有违规。
 * 暂存命中时扩到全仓同族列出；豁免写法是函数上方一行 `// delegate-ok: 原因`。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { addedLineNumbers } from './git-diff-lines.mjs';

/** 仓库根：脚本固定在 <repo>/scripts/ 下，不依赖任何项目的 check-utils */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 依赖、构建产物与不入库的目录一概不查 */
const SKIP_PARTS = new Set([
  'node_modules', '.git', 'dist', 'build', 'target', 'coverage', '.venv', 'venv',
  '__pycache__', 'vendor', '.next', '.nuxt', 'out', '.husky', 'tmp', 'logs', '.agents', '.dsh',
]);

/** 统一调 git，路径不做转义 */
function git(args, opts = {}) {
  return execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
    ...opts,
  });
}

/** 本次暂存新增/修改/改名的文件 */
function stagedFiles() {
  return git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
    .split('\n').map((file) => file.trim()).filter(Boolean);
}

/** 递归收集源码文件，跳过依赖与产物目录 */
function walkCodeFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_PARTS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) walkCodeFiles(abs, out);
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

/** 参与检查的源码扩展名 */
const CODE_EXTS = new Set(['.java', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.py']);

/** 测试文件不查：测试里的辅助函数允许为了构造数据而包一层 */
const TEST_FILE = /\.(spec|test)\.[^.]+$|(Test|Tests)\.java$|^test_.*\.py$|.*_test\.py$/;

/** 不是函数声明的块关键字，避免把 if/for 当成方法 */
const BLOCK_KEYWORDS = new Set([
  'if', 'for', 'while', 'switch', 'catch', 'else', 'do', 'try', 'return', 'new',
  'function', 'synchronized', 'foreach', 'case', 'throw', 'super', 'this', 'with', 'using', 'lock',
]);

/** 豁免标记 */
const EXEMPT = /delegate-ok/;

/** 绝对路径转仓库相对路径 */
const relPath = (file) => path.relative(REPO_ROOT, file).split(path.sep).join('/');

/** 文件是否属于检查范围 */
export function isCheckedFile(file) {
  const posix = file.replaceAll('\\', '/');
  if (posix === 'client.js') return false;
  if (!CODE_EXTS.has(path.extname(posix).toLowerCase())) return false;
  if (TEST_FILE.test(path.basename(posix))) return false;
  return !posix.split('/').some((part) => SKIP_PARTS.has(part));
}

/** 这些词后面出现的斜杠是正则字面量的开头，不是除号 */
const REGEX_KEYWORDS = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void',
  'case', 'do', 'else', 'yield', 'await', 'throw',
]);

/** 这些字符后面出现的斜杠是正则字面量的开头 */
const REGEX_LEAD_CHARS = new Set('([{,;:=+-*%&|^!?~<>'.split(''));

/**
 * 从 start（指向斜杠）处读一个正则字面量，返回结束位置；不是正则则返回 -1。
 *
 * 正则里的斜杠可以出现在字符类里（`/[/]/`），要单独判；转义字符也不能当分隔符。
 */
function scanRegexLiteral(text, start) {
  let i = start + 1;
  let inClass = false;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === '\n') return -1;
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      i++;
      while (i < text.length && /[a-z]/.test(text[i])) i++;
      return i;
    }
    i++;
  }
  return -1;
}

/**
 * 把注释、正则字面量从代码里摘掉，只留结构，位置一一对应。
 * 字符串原样保留：调用方要靠实参是不是固定字面量来判断「纯转手」。
 */
export function maskNonCode(text, ext) {
  const python = ext === '.py';
  let out = '';
  let i = 0;
  let lastChar = '';
  let lastWord = '';

  const push = (chunk) => {
    out += chunk;
    const trimmed = chunk.trim();
    if (trimmed === '') return;
    lastChar = trimmed[trimmed.length - 1];
    lastWord = /[A-Za-z0-9_$]/.test(lastChar) ? (lastWord + lastChar).slice(-24) : '';
    if (!/[A-Za-z0-9_$]/.test(lastChar)) lastWord = '';
  };

  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (!python && ch === '/' && next === '/') {
      let end = i;
      while (end < text.length && text[end] !== '\n') end++;
      out += ' '.repeat(end - i);
      i = end;
      continue;
    }
    if (!python && ch === '/' && next === '*') {
      let end = i + 2;
      while (end < text.length && !(text[end] === '*' && text[end + 1] === '/')) end++;
      end = Math.min(end + 2, text.length);
      out += text.slice(i, end).replace(/[^\n]/g, ' ');
      i = end;
      continue;
    }

    // 正则字面量：先判是不是除号，再整段抹掉
    if (!python && ch === '/' && (lastChar === '' || REGEX_LEAD_CHARS.has(lastChar) || REGEX_KEYWORDS.has(lastWord))) {
      const end = scanRegexLiteral(text, i);
      if (end > 0) {
        out += text.slice(i, end).replace(/[^\n]/g, ' ');
        i = end;
        lastChar = ' ';
        lastWord = '';
        continue;
      }
    }

    // 字符串：整段原样保留，交给调用方判断实参是不是固定值
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < text.length) {
        const c = text[j];
        if (c === '\\') { j += 2; continue; }
        if (c === '\n') break;
        if (c === quote) { j++; break; }
        j++;
      }
      push(text.slice(i, j));
      i = j;
      continue;
    }

    // Python 三引号字符串
    if (python && (ch === '"' || ch === "'") && text.startsWith(ch.repeat(3), i)) {
      const quote = ch.repeat(3);
      const close = text.indexOf(quote, i + 3);
      const end = close < 0 ? text.length : close + 3;
      push(text.slice(i, end));
      i = end;
      continue;
    }

    if (python && ch === '#') {
      let end = i;
      while (end < text.length && text[end] !== '\n') end++;
      out += ' '.repeat(end - i);
      i = end;
      continue;
    }

    push(ch);
    i++;
  }
  return out;
}

/** 从 open 处的 { 开始找配对的 }，跳过字符串 */
function findBodyEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i++;
      while (i < text.length) {
        if (text[i] === '\\') { i += 2; continue; }
        if (text[i] === quote) break;
        i++;
      }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return i;
  }
  return -1;
}

/** 建行号索引：给定字符偏移返回 1 基行号 */
function lineIndex(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') starts.push(i + 1);
  return (offset) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

/** 参数是否无计算：裸标识符、成员链与固定字面量；带插值的模板串、嵌套调用、运算不算。 */
function isBareArg(raw) {
  const arg = raw.trim();
  if (arg === '') return true;
  if (/^(?:true|false|null|undefined|NaN|Infinity)$/.test(arg)) return true;
  // 字符串（单/双/反引号，反引号排除 ${ 插值）、数字（含负数与科学计数）
  if (/^(?:'[^']*'|"[^"]*"|`(?:[^`$]|\$(?!\{))*`)$/.test(arg)) return true;
  if (/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(arg)) return true;
  return /^(?:this|[A-Za-z_$][\w$]*)(?:\s*\.\s*[A-Za-z_$][\w$]*)*$/.test(arg);
}

/** 表达式是否「只调用一个函数，且实参都是裸值」 */
export function asSingleCall(expr) {
  let text = expr.trim().replace(/;\s*$/, '').trim();
  // `return (g(v));` 里的括号是多余的，剥掉后再判断，别漏报
  while (text.startsWith('(') && text.endsWith(')')) {
    let depth = 0;
    let wraps = true;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')' && --depth === 0 && i < text.length - 1) { wraps = false; break; }
    }
    if (!wraps) break;
    text = text.slice(1, -1).trim();
  }
  const m = text.match(/^(?:await\s+)?((?:this|[A-Za-z_$][\w$]*)(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*\(([\s\S]*)\)$/);
  if (!m) return null;
  const callee = m[1].replace(/\s+/g, '');
  const args = m[2].trim() === '' ? [] : m[2].split(',');
  if (!args.every(isBareArg)) return null;
  return { callee, args };
}

/** 函数体是否只有一条 return 调用语句 */
function singleReturnCall(body) {
  const trimmed = body.trim();
  if (trimmed === '') return null;
  if (trimmed.includes(';') && !trimmed.endsWith(';')) return null;
  if (trimmed.slice(0, -1).includes(';')) return null;
  const withoutSemi = trimmed.replace(/;\s*$/, '').trim();
  if (!/^return\b/.test(withoutSemi)) return null;
  return asSingleCall(withoutSemi.replace(/^return\b/, ''));
}

/** 只认紧挨函数头的注释/注解块；中间隔了代码就停，避免豁免误伤下一个函数 */
function hasExemption(rawText, startLine) {
  const lines = rawText.split('\n');
  for (let i = startLine - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (EXEMPT.test(line)) return true;
    if (line === '' || /^(\/\/|\/\*|\*|#|@)/.test(line)) continue;
    break;
  }
  return false;
}

/** 收集花括号语言（Java / TS / JS / Vue）里的单行委托函数 */
function scanBraceLanguage(rawText, ext) {
  const text = maskNonCode(rawText, ext);
  const lineOf = lineIndex(text);
  const found = [];
  const seen = new Set();

  const consider = (name, headIndex, bodyStart, bodyEnd, expression) => {
    if (!name || BLOCK_KEYWORDS.has(name)) return;
    if (bodyEnd < 0) return;
    const body = expression ?? text.slice(bodyStart + 1, bodyEnd);
    const call = expression ? asSingleCall(expression) : singleReturnCall(body);
    if (!call) return;
    // 挡掉真递归（自己调自己），但 a.load() 调 b.load() 是委托，照报
    if (call.callee === name || call.callee === `this.${name}`) return;
    const line = lineOf(headIndex);
    // 同一个函数会被 function 与方法两条正则各命中一次，按函数体起点去重
    const key = String(bodyStart);
    if (seen.has(key)) return;
    seen.add(key);
    found.push({
      line,
      endLine: lineOf(Math.max(bodyStart, bodyEnd)),
      name,
      callee: call.callee,
      body: body.trim().replace(/\s+/g, ' ').slice(0, 80),
    });
  };

  // 形态一：function 声明 / 函数表达式
  for (const m of text.matchAll(/\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g)) {
    const open = text.indexOf('{', m.index + m[0].length);
    const close = open < 0 ? -1 : findBodyEnd(text, open);
    consider(m[1], m.index, open, close);
  }

  // 形态二：具名箭头函数，含 `const f = async (v) => toIso(v)` 与块体写法
  const arrow = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::\s*[^=]+)?=\s*(?:async\s*)?(?:<[^>\n]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]*?)?\s*=>/g;
  for (const m of text.matchAll(arrow)) {
    let i = m.index + m[0].length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '{') {
      const close = findBodyEnd(text, i);
      consider(m[1], m.index, i, close);
      continue;
    }
    const end = text.indexOf(';', i);
    const expression = text.slice(i, end < 0 ? text.length : end);
    consider(m[1], m.index, i, i, expression);
  }

  // 形态三：对象属性箭头，如 `const api = { f: (v) => g(v) }`
  const propArrow = /(?:^|[,{])\s*([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?(?:<[^>\n]+>\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::\s*[^=]*?)?\s*=>/g;
  for (const m of text.matchAll(propArrow)) {
    let i = m.index + m[0].length;
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text[i] === '{') {
      const close = findBodyEnd(text, i);
      consider(m[1], m.index, i, close);
      continue;
    }
    // 对象属性箭头没有分号收尾，截到行尾或对象结束的 }，别把 } 算进表达式
    const lineEnd = text.indexOf('\n', i);
    const brace = text.indexOf('}', i);
    const end = Math.min(...[lineEnd, brace].filter((x) => x >= 0), text.length);
    consider(m[1], m.index, i, i, text.slice(i, end));
  }

  // 形态四：类方法 / 对象方法 / Java 方法，签名必须在同一行内闭合
  const method = /^(?!\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\b)[ \t]*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|protected|private|static|final|abstract|synchronized|native|default|strictfp|async|override|readonly|virtual|internal)\s+)*(?:<[^>{}\n]+>\s+)?(?:[A-Za-z_$][\w$<>[\],.? ]*\s+)?([A-Za-z_$][\w$]*)\s*\(([^;{}]*)\)\s*(?:throws\s+[\w$.,<>\\[\]?\s]+)?(?::\s*[^{}\n]+)?\{/gm;
  for (const m of text.matchAll(method)) {
    const open = m.index + m[0].length - 1;
    const close = findBodyEnd(text, open);
    consider(m[1], m.index, open, close);
  }

  return found;
}

/** 收集 Python 里的单行委托函数，按缩进切函数体 */
function scanPython(rawText) {
  const text = maskNonCode(rawText, '.py');
  const lines = text.split('\n');
  const found = [];
  const def = /^([ \t]*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(([\s\S]*?)\)\s*(?:->\s*[^:]+)?\s*:/;

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(def);
    if (!m) continue;
    const indent = m[1].length;
    const name = m[2];
    const inline = lines[i].slice(m[0].length).trim();
    let body;
    if (inline !== '') {
      body = inline;
    } else {
      const statementLines = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() === '') continue;
        const lead = lines[j].match(/^[ \t]*/)[0].length;
        if (lead <= indent) break;
        statementLines.push(lines[j].trim());
        if (statementLines.length > 1) break;
      }
      if (statementLines.length !== 1) continue;
      body = statementLines[0];
    }
    const call = singleReturnCall(body);
    if (!call) continue;
    if (call.callee === name || call.callee === `this.${name}`) continue;
    if (hasExemption(rawText, i)) continue;
    found.push({
      line: i + 1,
      endLine: inline !== '' ? i + 1 : i + 2,
      name,
      callee: call.callee,
      body: body.trim().replace(/\s+/g, ' ').slice(0, 80),
    });
  }
  return found;
}

/** 包装名与被委托名是否近名：去常见前缀后相同或包含，或编辑距离 ≤2。 */
export function isNearAlias(name, callee) {
  if (callee.includes('.')) return false;
  const strip = (s) => {
    const lower = s.toLowerCase();
    const prefixes = ['get','set','is','has','can','to','build','create','update','delete','list','query','find','parse','format','resolve','load','fetch','handle','on','ensure','compute','convert','normalize'];
    const hit = prefixes.find((p) => lower.startsWith(p) && lower.length > p.length + 1);
    return hit ? lower.slice(hit.length) : lower;
  };
  const a = strip(name);
  const b = strip(callee);
  // 单字母的通用工具（t、f）跟任何名字都「包含」，那不是近名，是撞名
  if (a.length >= 3 && b.length >= 3 && (a === b || a.includes(b) || b.includes(a))) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev.splice(0, prev.length, ...cur);
  }
  return prev[b.length] <= 2;
}

/** 从源码找单行委托：仅直接函数调用且包装名与被委托名近名，跨对象调用不算。 */
export function findDelegatingWrappers(rawText, ext) {
  const found = ext === '.py' ? scanPython(rawText) : scanBraceLanguage(rawText, ext);
  return found.filter(
    (item) => !hasExemption(rawText, item.line - 1) && !item.callee.includes('.') && isNearAlias(item.name, item.callee)
  );
}

/** 新增行与函数声明区间是否有交集：函数头、函数体任一行被本次改动碰到都算 */
function stagedAddedLines(file) {
  return addedLineNumbers(git(['diff', '--cached', '-U0', '--', file]));
}

/** 从违规函数提取名字与委托目标，全仓把同名或委托到同目标的散落实现一并揪出 */
export function collectFamily(stagedViolations, wholeRepo) {
  if (stagedViolations.length === 0) return [];
  const names = new Set(stagedViolations.flatMap((v) => [v.name, v.callee]).filter(Boolean));
  const seen = new Set();
  const family = [];
  const stagedKeys = new Set(stagedViolations.map((v) => `${v.file}:${v.line}`));
  for (const item of wholeRepo) {
    if (!names.has(item.name) && !names.has(item.callee)) continue;
    const key = `${item.file}:${item.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    family.push({ ...item, fromStaged: stagedKeys.has(key) });
  }
  return family;
}

function report(violations, scope, limit = Infinity) {
  if (violations.length === 0) {
    console.log(`委托函数合规：${scope}，没有单行转手函数`);
    process.exit(0);
  }
  console.error(`❌ 发现单行委托函数 ${violations.length} 个（函数体只有一行，且只是把参数原样转给另一个函数）：\n`);
  for (const v of violations.slice(0, limit)) {
    const tag = v.fromStaged === true ? '本次命中' : v.fromStaged === false ? '同族扩散' : '存量';
    console.error(`  · [${tag}] ${v.file}:${v.line}  ${v.name}() → ${v.callee}()`);
    console.error(`      函数体：「${v.body}」`);
  }
  if (violations.length > limit) console.error(`  …… 另有 ${violations.length - limit} 个未列出，按同一规则处理。`);
  console.error('\n改法：删掉包装函数，调用方直接调被委托的函数；被委托的函数名太专用（如 toBusinessIso），');
  console.error('      就把名字改成通用语义（如 formatDateTime），让所有调用方共用一处实现，别再各造一层壳。');
  console.error('      确属接口实现、框架固定签名等必须保留的，在函数上方写一行 `// delegate-ok: 原因`。');
  process.exit(1);
}

/** 扫全仓源码，收集所有单行委托函数 */
function scanWholeRepo() {
  const violations = [];
  for (const abs of walkCodeFiles(REPO_ROOT)) {
    const file = relPath(abs);
    if (!isCheckedFile(file)) continue;
    for (const item of findDelegatingWrappers(fs.readFileSync(abs, 'utf8'), path.extname(file).toLowerCase())) {
      violations.push({ ...item, file });
    }
  }
  violations.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
  return violations;
}

function main() {
  if (process.argv.includes('--all')) {
    const violations = scanWholeRepo();
    report(violations, '全仓库业务源码（存量盘点）');
    return;
  }

  const files = stagedFiles().filter((file) => isCheckedFile(file));
  const stagedViolations = [];
  for (const file of files) {
    const added = stagedAddedLines(file);
    if (added.size === 0) continue;
    // 读暂存区的版本：暂存区才是这次提交要落库的内容，工作区可能有还没暂存的改动
    const raw = git(['show', `:${file}`]);
    for (const item of findDelegatingWrappers(raw, path.extname(file).toLowerCase())) {
      const touched = [...added].some((no) => no >= item.line && no <= item.endLine);
      if (touched) stagedViolations.push({ ...item, file });
    }
  }
  if (stagedViolations.length > 0) {
    const family = collectFamily(stagedViolations, scanWholeRepo());
    report(family, `本次暂存 ${files.length} 个业务源码文件（已扩大到全仓同族）`);
    return;
  }
  report([], `本次暂存 ${files.length} 个业务源码文件`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
