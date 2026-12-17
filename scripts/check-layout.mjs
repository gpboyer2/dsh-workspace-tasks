#!/usr/bin/env node
/**
 * @file 目录布局检查器：目录树取自 docs/agents/LAYOUT.md，磁盘与登记不一致即失败。
 *
 * 检查：未登记目录、根目录越界、同义目录名、图片散落、文件名不规范五类。
 * 用法：node scripts/check-layout.mjs；退出码 0 = 合规，1 = 有违规。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** 目录地图的唯一权威文档（根目录 AGENTS.md 只引用它） */
const LAYOUT_MD = path.join(REPO_ROOT, 'docs', 'agents', 'LAYOUT.md');

/** 这些目录永远不参与检查：版本库内部、依赖、构建产物 */
const ALWAYS_SKIP_DIRS = new Set(['.git', 'node_modules']);

/** 同义目录黑名单：命中即违规，登记过的目录除外。 */
const SYNONYM_DIRS = new Set([
  // 截图 / 图片
  'screen', 'screens', 'screenshot', 'captures', 'capture', 'snapshots', 'snapshot',
  'shots', 'shot', 'photo', 'photos', 'pic', 'pics', 'picture', 'pictures',
  'image', 'images', 'img', 'imgs', 'png', 'jpg', 'figure', 'figures',
  // 资源
  'media', 'res', 'resource', 'resources', 'static', 'asset',
  // 产物 / 输出
  'output', 'outputs', 'out', 'export', 'exports', 'result', 'results',
  'dump', 'dumps', 'dist2', 'build2',
  // 临时
  'temp', 'tmp2', 'scratch', 'playground', 'sandbox', 'experiment', 'experiments',
  'misc', 'others', 'miscellaneous', 'stuff', 'junk', 'trash',
  // 备份 / 旧版本
  'bak', 'backup', 'backups', 'old', 'old2', 'legacy', 'copy', 'copies',
  'archive', 'archives', 'v2', 'new', 'final',
  // 文档
  'doc', 'docs2', 'document', 'documents', 'notes', 'reports', 'report',
  // 测试
  'test', 'tests2', '__tests__', 'spec', 'specs', 'e2e', 'cypress',
  // 日志
  'log', 'logs2', 'debug', 'trace',
]);

/** 根目录允许出现的文件（目录另由目录树校验） */
const ROOT_ALLOWED_FILES = new Set([
  'AGENTS.md', 'README.md', 'README.zh.md', 'CHANGELOG.md', 'CHANGELOG.zh.md',
  'LICENSE', 'package.json', 'client.js', 'index.js', 'icon.svg', 'cordis.patch.yml', 'CONTRIBUTING.md',
  '.env', '.env.example', '.gitignore', '.DS_Store',
]);

/** 图片只许待在这几个登记过的资源目录里；根级图标 icon.svg 单独放行。 */
const IMAGE_ALLOWED_DIRS = ['docs/images/'];

/** 图片扩展名 */
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp', '.ico']);

/** 业务线测试用例 CSV 按约定使用中文业务线名（docs/verify/testcases/README.md）。 */
const TESTCASE_CSV_DIR = 'docs/verify/testcases/business/';
const isTestCaseCsv = (p) => p.startsWith(TESTCASE_CSV_DIR) && /\.csv$/i.test(p);

/** 文件名里出现这些，就是"第二版 / 备份"命名（带分隔符与裸词两种形态都算）。 */
const VERSION_SUFFIX = /([-_.](v\d+|new|old|final|final2|copy|bak|backup|orig|tmp|temp|draft|副本|备份|最终版?|新版|旧版))(\.[a-z0-9]+)?$/i;
const VERSION_BARE = /^(v\d+|new|old|final|final2|copy|bak|backup|orig|draft|副本|备份|最终版?|新版|旧版)(\.[a-z0-9]+)?$/i;

/**
 * 本地密钥文件豁免命名检查：.env 系列本来就不入库（.gitignore 挡着），
 * 本机上叫什么后缀都不会污染仓库，只有 .env.example 会提交。
 */
const isEnvFile = (base) => base === '.env' || base.startsWith('.env.');

const problems = [];
const rel = (abs) => path.relative(REPO_ROOT, abs) || '.';

/** 解析 docs/agents/LAYOUT.md 里第一棵以 dsh-workspace-tasks/ 开头的目录树 */
function parseAgentTree() {
  if (!fs.existsSync(LAYOUT_MD)) {
    problems.push('找不到 docs/agents/LAYOUT.md，无法校验目录布局');
    return { dirs: new Set(), files: new Set(), rootFiles: new Set() };
  }

  const lines = fs.readFileSync(LAYOUT_MD, 'utf8').split('\n');
  const start = lines.findIndex(
    (line, i) => line.trim().startsWith('```') && lines.slice(i + 1, i + 4).join('\n').includes('dsh-workspace-tasks/'),
  );
  if (start === -1) {
    problems.push('docs/agents/LAYOUT.md 里找不到目录树代码块（应包含 dsh-workspace-tasks/）');
    return { dirs: new Set(), files: new Set(), rootFiles: new Set() };
  }

  const dirs = new Set();
  const files = new Set();
  const rootFiles = new Set();
  const stack = [];

  for (const line of lines.slice(start + 1)) {
    if (line.trim().startsWith('```')) break;

    // 每级缩进 4 个字符：要么是 "│   " 要么是 "    "
    const match = line.match(/^((?:│   |    )*)[├└]── (.+)$/);
    if (!match) continue;

    const depth = match[1].length / 4;
    const token = match[2].trim().split(/\s+/)[0];
    const isDir = token.endsWith('/');
    const name = token.replace(/\/$/, '');

    stack.length = depth;
    stack.push(name);
    const full = stack.join('/');

    if (isDir) {
      dirs.add(full);
    } else {
      files.add(full);
      if (depth === 0) rootFiles.add(name);
    }
  }

  return { dirs, files, rootFiles };
}

/** 递归收集磁盘上的目录（跳过版本库、依赖、构建产物） */
function collectDirs(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (ALWAYS_SKIP_DIRS.has(entry.name)) continue;
    const abs = path.join(dir, entry.name);
    out.push(abs);
    collectDirs(abs, out);
  }
  return out;
}

/** 递归收集磁盘上的文件（跳过版本库、依赖、构建产物） */
function collectFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(abs, out);
    else if (entry.isFile()) out.push(abs);
  }
  return out;
}

/** 该路径是否被 .gitignore 覆盖（覆盖到说明是运行期/构建产物，不要求登记） */
function isIgnored(abs) {
  try {
    execFileSync('git', ['check-ignore', '-q', abs], { cwd: REPO_ROOT, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** 批量判断哪些路径被 .gitignore 覆盖；必须带 -c core.quotePath=false，否则中文路径会变成八进制转义。 */
function ignoredSet(absPaths) {
  const out = new Set();
  if (absPaths.length === 0) return out;
  try {
    const res = execFileSync('git', ['-c', 'core.quotePath=false', 'check-ignore', '--stdin'], {
      cwd: REPO_ROOT,
      input: absPaths.map((p) => rel(p)).join('\n'),
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    for (const line of res.split('\n')) {
      if (line.trim()) out.add(path.resolve(REPO_ROOT, line.trim()));
    }
  } catch {
    /* 一条都没被忽略时 git 退出码为 1，按空集合处理 */
  }
  return out;
}

/**
 * 是否属于「可以完全放开」的运行期产物：被 .gitignore 覆盖即可。
 *
 * 没有例外。被忽略的东西不会进版本库，管它的命名没有收益，只会让日常开发反复被拦。
 */
function isExempt(abs, ignored) {
  return ignored ? ignored.has(abs) : isIgnored(abs);
}

function main() {
  const { dirs: knownDirs, rootFiles: knownRootFiles } = parseAgentTree();

  // 一次性把所有目录与文件的忽略状态查出来，后面三项检查共用
  const diskDirs = collectDirs(REPO_ROOT);
  const diskFiles = collectFiles(REPO_ROOT);
  const ignored = ignoredSet([...diskDirs, ...diskFiles]);

  // ---- 检查 1：未登记目录 ----
  const unregistered = diskDirs
    .filter((abs) => !ignored.has(abs))
    .map(rel)
    .filter((p) => !knownDirs.has(p));

  // ---- 检查 2：根目录越界 ----
  const rootIntruders = fs
    .readdirSync(REPO_ROOT, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name !== '.git' && !ROOT_ALLOWED_FILES.has(e.name))
    .map((e) => e.name);

  // ---- 检查 3：同义目录名（被 gitignore 覆盖的运行期产物放行）----
  const synonyms = diskDirs
    .filter((abs) => SYNONYM_DIRS.has(path.basename(abs).toLowerCase()))
    .filter((abs) => !isExempt(abs, ignored))
    .map(rel)
    .filter((p) => !knownDirs.has(p));

  // ---- 检查 4 / 5：图片散落 + 文件名不规范 ----
  const misplacedImages = [];
  const badNames = [];
  for (const abs of diskFiles) {
    const p = rel(abs);
    // 被 gitignore 覆盖的文件不参与检查（临时产物、日志、构建输出、验收截图）
    if (isExempt(abs, ignored)) continue;
    const base = path.basename(abs);

    if (p === 'icon.svg') continue;
    if (IMAGE_EXTS.has(path.extname(base).toLowerCase())) {
      const inAllowed = IMAGE_ALLOWED_DIRS.some((dir) => p.startsWith(dir));
      if (!inAllowed) misplacedImages.push(p);
    }

    if (isEnvFile(base)) continue;
    const stem = base.replace(/\.[^.]+$/, '');
    if (
      VERSION_SUFFIX.test(base) ||
      VERSION_BARE.test(base) ||
      VERSION_BARE.test(stem) ||
      (!isTestCaseCsv(p) && /[\u4e00-\u9fa5]/.test(base)) ||
      /\s/.test(base)
    ) {
      badNames.push(p);
    }
  }

  for (const p of unregistered) {
    problems.push(`未登记目录：${p}\n     → 先查 docs/agents/LAYOUT.md「想干的事 → 已登记位置」表，能对上就放过去；确实要新建，先把条目写进目录树。`);
  }
  for (const name of rootIntruders) {
    problems.push(`根目录越界文件：${name}\n     → 根级只允许 ${[...ROOT_ALLOWED_FILES].filter((f) => f !== '.DS_Store').join(' / ')}；文档放 docs/，脚本放 scripts/。`);
  }
  for (const p of synonyms) {
    problems.push(`同义目录名：${p}\n     → 这个用途在 docs/agents/LAYOUT.md 里已有登记位置，换名字另造一份同样是违规；清空后删掉它。`);
  }
  for (const p of misplacedImages) {
    problems.push(`图片放错位置：${p}\n     → 文档配图放 docs/images/；根级图标只允许 icon.svg。`);
  }
  for (const p of badNames) {
    problems.push(`文件名不规范：${p}\n     → 英文小写 + 连字符，不用中文、不用空格、不许出现 v2/new/final/copy/副本 这类"第二版"命名；docs/verify/testcases/business/ 下的 CSV 例外用中文业务线名。`);
  }

  if (problems.length === 0) {
    console.log(`布局合规：${diskDirs.length} 个目录全部在 docs/agents/LAYOUT.md 目录树登记范围内`);
    process.exit(0);
  }

  console.error(`❌ 目录布局违规 ${problems.length} 处：\n`);
  for (const problem of problems) console.error(`  · ${problem}\n`);
  console.error('规则见 docs/agents/LAYOUT.md「一、目录地图（唯一权威 · 闭集白名单）」。');
  process.exit(1);
}

main();
