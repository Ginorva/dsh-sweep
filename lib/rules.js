// lib/rules.js — 三档安全识别规则与路径保护守卫（零依赖、跨平台）。
//
// 分类语义：
//   - safe      确定缓存 / 自动化工具残留（默认勾选，移入隔离区）
//   - suspect   疑似临时物 / 未跟踪新文件（默认不勾选，需人工勾选）
//   - protected 受保护目录或疑似敏感文件（绝不勾选、绝不清理）
//
// 误报控制策略：
//   1. 跳过归档/备份目录（_archive、archive、backup、*-backup 等）与测试夹具（fixtures、testdata）。
//   2. 跳过原子写生成的受管 .bak 侧车（如 docs/变更台账.md.bak、RQ-*.md.bak、progress.json.bak 等，或同级原文件存在的 docs/*.bak）。
//   3. 支持 Git（含多项目父目录下的嵌套 Git 子仓）：已 tracked 的源码/日志/夹具绝不当作临时垃圾。
//   4. 源码目录（src/lib/app/packages/components）内不误报 debug_utils.* / debug_panel.* 等正常模块。

import { isAbsolute, normalize, parse, resolve, sep } from 'node:path'

export const QUARANTINE_DIR = '.dsh-sweep'
export const QUARANTINE_TRASH_SUBDIR = 'trash'

// 既不递归扫描、也不允许被选为清理目标的硬保护目录名（大小写不敏感匹配）
export const HARD_PROTECT_DIR_NAMES = new Set([
  '.git',
  '.hg',
  '.svn',
  '.dsh-sweep',
  '.dsh-progress',
  '.dsh-automation',
  '.dsh-alchemy',
  'node_modules',
  '.venv',
  'venv',
  '.pnpm-store',
])

// 归档/备份目录：存放历史日志与快照的地方，默认跳过扫描以消除误报（不阻断用户手动指定清理）
const ARCHIVE_OR_BACKUP_DIR_NAMES = new Set([
  '_archive',
  'archive',
  'archives',
  'backup',
  'backups',
  'profile-backup',
])

// 测试夹具目录：常含故意保留的 .tmp / .log / .bak 样例，默认跳过扫描
const FIXTURE_DIR_NAMES = new Set([
  'fixtures',
  '__fixtures__',
  'testdata',
  'test-fixtures',
])

// 确定安全清理的目录名（命中后整目录合并为一条候选，避免刷屏）
const SAFE_DIR_NAMES = new Map([
  ['__pycache__', 'Python 字节码缓存'],
  ['.pytest_cache', 'pytest 测试缓存'],
  ['.mypy_cache', 'mypy 类型检查缓存'],
  ['.ruff_cache', 'ruff 检查缓存'],
  ['.nyc_output', 'nyc 覆盖率临时目录'],
  ['test-results', 'Playwright 测试产物'],
  ['playwright-report', 'Playwright 报告产物'],
  ['.playwright-mcp', 'Playwright MCP 临时目录'],
  ['msedgedriver', 'Edge 自动化驱动残留'],
  ['chromedriver', 'Chrome 自动化驱动残留'],
  ['geckodriver', 'Firefox 自动化驱动残留'],
  ['.tmp', '临时缓存目录'],
  ['tmp_cache', '临时缓存目录'],
])

// 即使误提交到 Git 也属于纯编译缓存的目录/文件
const ALWAYS_CACHE_DIR_NAMES = new Set([
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
])

// 组合相对路径命中的确定残留目录（相对于工作区根，POSIX 斜杠小写）
const SAFE_REL_DIRS = new Map([
  ['microsoft/windows', '浏览器/系统缓存溢出目录'],
])

// 确定安全清理的文件规则（basename 小写）
const SAFE_FILE_RULES = [
  { test: (name) => name.endsWith('.pyc') || name.endsWith('.pyo'), reason: 'Python 编译字节码', alwaysCache: true },
  { test: (name) => name.endsWith('.tmp') || name.endsWith('.temp'), reason: '临时文件', alwaysCache: false },
  { test: (name) => name === 'thumbs.db' || name === 'desktop.ini' || name === '.ds_store', reason: '系统缩略图/索引缓存', alwaysCache: true },
  { test: (name) => name === 'se-metadata.json', reason: 'Selenium 驱动元数据残留', alwaysCache: false },
  { test: (name) => /^npm-debug\.log/.test(name) || /^yarn-(debug|error)\.log/.test(name) || /^pnpm-debug\.log/.test(name), reason: '包管理器调试日志', alwaysCache: false },
  { test: (name) => name.endsWith('.pid'), reason: '进程 PID 残留文件', alwaysCache: false },
]

// 疑似临时目录名（不自动勾选）
const SUSPECT_DIR_NAMES = new Map([
  ['coverage', '覆盖率输出目录'],
  ['.cache', '通用缓存目录'],
  ['tmp', '临时目录'],
  ['temp', '临时目录'],
  ['_tmp', '临时目录'],
])

// 已知由工具原子写维护的 .bak 回滚侧车文件名（大小写不敏感）
const MANAGED_BAK_NAME_PATTERNS = [
  /^变更台账\.md\.bak$/i,
  /^rq-\d{8}-\d+\.md\.bak$/i,
  /^progress\.json\.bak$/i,
  /^secrets\.enc\.json\.bak$/i,
  /^roots\.json\.bak$/i,
  /^projects\.json\.bak$/i,
]

// 敏感文件守卫：命中后永远不纳入候选清理（避免误动凭据/恢复码/私钥）
const SENSITIVE_NAME_PATTERNS = [
  /^\.env($|\.)/i,
  /recovery[_-]?codes?/i,
  /credentials?/i,
  /secrets?/i,
  /password/i,
  /private[_-]?key/i,
  /id_(rsa|ed25519|ecdsa|dsa)/i,
  /\.(pem|key|pfx|p12|jks|keystore)$/i,
  /auth\.json$/i,
]

// 核心源码/文档目录名（对模糊前缀规则收紧，减少正常模块误报）
const CODE_TOP_DIRS = new Set([
  'src',
  'lib',
  'app',
  'packages',
  'components',
  'pages',
  'views',
  'docs',
  'test',
  'tests',
  'scripts',
  'locale',
  'public',
  'assets',
])

const DOCS_DIR_SEGMENT = 'docs'

export function toPosixRel(relPath) {
  return String(relPath || '').replaceAll('\\', '/').replace(/^\.\/+/, '').replace(/\/+$/, '')
}

export function normalizeCmpPath(p) {
  const n = normalize(resolve(String(p || '')))
  return process.platform === 'win32' ? n.toLowerCase() : n
}

export function isInsideRoot(rootDir, targetPath) {
  const rootCmp = normalizeCmpPath(rootDir)
  const targetCmp = normalizeCmpPath(targetPath)
  if (targetCmp === rootCmp) return false
  const withSep = rootCmp.endsWith(sep) ? rootCmp : rootCmp + sep
  return targetCmp.startsWith(withSep)
}

export function isWorkspaceRootAllowed(workspacePath) {
  if (typeof workspacePath !== 'string') return false
  const trimmed = workspacePath.trim()
  if (!trimmed || trimmed.includes('\0')) return false
  const abs = resolve(trimmed)
  const parsed = parse(abs)
  // 禁止直接对磁盘根目录（如 C:\ 或 /）执行扫描或清理
  return normalizeCmpPath(abs) !== normalizeCmpPath(parsed.root)
}

export function isHardProtectedDirName(name) {
  const n = String(name || '').toLowerCase()
  return HARD_PROTECT_DIR_NAMES.has(n) || n.startsWith('.dsh-')
}

export function validateRelPath(relPath, { allowDshPluginData = false } = {}) {
  if (typeof relPath !== 'string') return { ok: false, error: '路径必须为字符串' }
  if (relPath.includes('\0')) return { ok: false, error: '路径包含非法空字节' }
  const cleaned = toPosixRel(relPath.trim())
  if (!cleaned || cleaned === '.') return { ok: false, error: '不允许操作工作区根目录' }
  if (isAbsolute(relPath) || /^[a-zA-Z]:/.test(relPath) || cleaned.startsWith('/')) {
    return { ok: false, error: '不允许使用绝对路径' }
  }
  const parts = cleaned.split('/')
  if (parts.some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return { ok: false, error: '路径包含非法跳转段' }
  }
  const topLower = parts[0].toLowerCase()
  if (topLower === QUARANTINE_DIR.toLowerCase()) {
    return { ok: false, error: '不允许将隔离区自身加入清理' }
  }
  if (parts.some((seg) => {
    const s = seg.toLowerCase()
    if (allowDshPluginData && s.startsWith('.dsh-') && s !== QUARANTINE_DIR.toLowerCase()) return false
    return HARD_PROTECT_DIR_NAMES.has(s) || s.startsWith('.dsh-')
  })) {
    return { ok: false, error: '命中硬保护目录，拒绝操作' }
  }
  const baseName = parts[parts.length - 1]
  if (isSensitiveName(baseName)) {
    return { ok: false, error: '疑似敏感文件，已硬拦截' }
  }
  return { ok: true, relPath: cleaned, parts, baseName }
}

export function isArchiveOrBackupDirName(name) {
  const n = String(name || '').toLowerCase()
  if (ARCHIVE_OR_BACKUP_DIR_NAMES.has(n)) return true
  if (n.endsWith('-backup') || n.endsWith('_backup') || n.endsWith('.bak')) return true
  return false
}

export function isFixtureDirName(name) {
  return FIXTURE_DIR_NAMES.has(String(name || '').toLowerCase())
}

export function isSensitiveName(name) {
  const n = String(name || '')
  return SENSITIVE_NAME_PATTERNS.some((re) => re.test(n))
}

export function isManagedBakSidecar(relPath, fileName, siblingExists = false) {
  const lower = String(fileName || '').toLowerCase()
  if (!lower.endsWith('.bak')) return false
  if (MANAGED_BAK_NAME_PATTERNS.some((re) => re.test(lower))) {
    return true
  }
  const parts = toPosixRel(relPath).toLowerCase().split('/')
  // docs/ 目录内只要原文件仍存在，视作原子写回滚侧车（例如台账/验收 JSON 的 .bak）
  if (siblingExists && parts.includes(DOCS_DIR_SEGMENT)) {
    return true
  }
  return false
}

export function classifyDir(relPath, dirName, { tracked = false } = {}) {
  const posixLower = toPosixRel(relPath).toLowerCase()
  const nameLower = String(dirName || '').toLowerCase()
  if (HARD_PROTECT_DIR_NAMES.has(nameLower)) {
    return { tier: 'protected', reason: '受保护目录' }
  }
  if (tracked && !ALWAYS_CACHE_DIR_NAMES.has(nameLower)) {
    return null
  }
  if (SAFE_REL_DIRS.has(posixLower)) {
    return { tier: 'safe', reason: SAFE_REL_DIRS.get(posixLower) }
  }
  if (SAFE_DIR_NAMES.has(nameLower)) {
    return { tier: 'safe', reason: SAFE_DIR_NAMES.get(nameLower) }
  }
  if (SUSPECT_DIR_NAMES.has(nameLower)) {
    return { tier: 'suspect', reason: SUSPECT_DIR_NAMES.get(nameLower) }
  }
  return null
}

export function classifyFile(
  relPath,
  fileName,
  { untracked = false, tracked = false, siblingExists = false, repoRelPath = '' } = {},
) {
  const base = String(fileName || '')
  const lower = base.toLowerCase()
  const posix = toPosixRel(relPath)
  const parts = posix.split('/')
  const effPosix = repoRelPath ? toPosixRel(repoRelPath) : posix
  const effParts = effPosix.split('/')
  const inCodeDir = effParts.length > 1 && CODE_TOP_DIRS.has(effParts[0].toLowerCase())
  const inDocsDir = parts.some((seg) => seg.toLowerCase() === DOCS_DIR_SEGMENT)

  if (isSensitiveName(base)) {
    return { tier: 'protected', reason: '疑似敏感文件（永不自动清理）' }
  }

  // 1. 确定缓存规则
  for (const rule of SAFE_FILE_RULES) {
    if (rule.test(lower)) {
      if (tracked && !rule.alwaysCache) return { tier: 'ignored', reason: 'Git 已跟踪文件' }
      return { tier: 'safe', reason: rule.reason }
    }
  }

  // 2. Git 已跟踪文件一律不标为 suspect（避免误删正式源码/配置/测试样例）
  if (tracked) {
    return { tier: 'ignored', reason: 'Git 已跟踪文件' }
  }

  // 3. 备份 / 交换 / 冲突文件
  if (lower.endsWith('.bak')) {
    if (isManagedBakSidecar(relPath, base, siblingExists)) {
      return { tier: 'ignored', reason: '受管原子写回滚备份' }
    }
    return { tier: 'suspect', reason: '备份文件（无对应受管原件）' }
  }
  if (lower.endsWith('.orig') || lower.endsWith('.rej')) {
    return { tier: 'suspect', reason: '合并冲突残留文件' }
  }
  if (lower.endsWith('.swp') || lower.endsWith('.swo') || lower.endsWith('~')) {
    return { tier: 'suspect', reason: '编辑器交换/临时文件' }
  }

  // 4. 调试截图（需命中明确临时词）
  if (/\.(png|jpe?g|webp)$/i.test(lower) && /(debug|tmp|temp|shot|capture|verify)/i.test(lower)) {
    return { tier: 'suspect', reason: '疑似调试截图' }
  }

  // 5. 临时前缀文件：源码目录内忽略 debug_* 等常见正式模块命名，仅报明确的 tmp/temp/_tmp/scratch 或未跟踪脚本
  if (/^(tmp|temp|_tmp|scratch)[_-]/i.test(lower)) {
    return { tier: 'suspect', reason: '疑似临时脚本/产物' }
  }
  if (/^debug[_-]/i.test(lower)) {
    if (!inCodeDir) {
      return { tier: 'suspect', reason: '疑似调试脚本/产物' }
    }
    if (untracked && !/\.(tsx?|jsx?|vue|svelte|css|scss|less)$/i.test(lower)) {
      return { tier: 'suspect', reason: 'Git 未跟踪调试产物' }
    }
  }

  // 6. 普通日志文件（跳过 docs/ 内的说明性附件）
  if (lower.endsWith('.log') && !inDocsDir) {
    return { tier: 'suspect', reason: '日志文件' }
  }

  // 7. Git 未跟踪且带强临时特征的文件
  if (untracked) {
    if (effParts.length === 1 && /\.(txt|json|csv|md|out|dump|patch|diff)$/i.test(lower)) {
      if (/(tmp|temp|draft|scratch|dump|output|result)/i.test(lower)) {
        return { tier: 'suspect', reason: 'Git 未跟踪临时数据文件' }
      }
      return null
    }
    if (effParts.length === 1 && /^(verify|check)[_-].+\.(mjs|cjs|js|py|ps1|sh)$/i.test(lower)) {
      return { tier: 'suspect', reason: 'Git 未跟踪疑似临时排查脚本' }
    }
    if (!inCodeDir && /(tmp|temp|scratch)/i.test(effPosix)) {
      return { tier: 'suspect', reason: 'Git 未跟踪疑似临时物' }
    }
  }

  return null
}

export function isProtectedPathForSummary(relPath) {
  const parts = toPosixRel(relPath).split('/')
  if (parts.some((seg) => HARD_PROTECT_DIR_NAMES.has(seg.toLowerCase()))) return true
  if (isSensitiveName(parts[parts.length - 1])) return true
  return false
}
