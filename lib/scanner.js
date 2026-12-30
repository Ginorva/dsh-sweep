// lib/scanner.js — 工作区只读扫描器（规则匹配 + 嵌套 Git 仓 tracked/untracked 识别 + 归档/夹具/侧车降噪）。
//
// 只读保证：本模块绝不创建、修改、移动或删除任何文件。

import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readdirSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import {
  classifyDir,
  classifyFile,
  isArchiveOrBackupDirName,
  isFixtureDirName,
  isHardProtectedDirName,
  isProtectedPathForSummary,
  isWorkspaceRootAllowed,
  normalizeCmpPath,
  toPosixRel,
} from './rules.js'

const DEFAULT_MAX_DEPTH = 6
const DEFAULT_MAX_ENTRIES = 25000
const DEFAULT_MAX_SIZE_FILES = 15000

function measurePath(absPath, isDir, budget) {
  if (!isDir) {
    try {
      const st = lstatSync(absPath)
      return { bytes: st.isSymbolicLink() ? 0 : st.size, fileCount: 1 }
    } catch {
      return { bytes: 0, fileCount: 0 }
    }
  }
  let bytes = 0
  let fileCount = 0
  const stack = [absPath]
  while (stack.length > 0 && budget.remaining > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (budget.remaining <= 0) break
      if (ent.isSymbolicLink()) continue
      const full = join(cur, ent.name)
      if (ent.isDirectory()) {
        stack.push(full)
      } else if (ent.isFile()) {
        budget.remaining -= 1
        fileCount += 1
        try {
          bytes += lstatSync(full).size
        } catch {
          // ignore vanished file
        }
      }
    }
  }
  return { bytes, fileCount }
}

function readGitContext(repoRoot, repoRelPrefix) {
  try {
    // 先探测是否真的是 Git 工作树（避免对非 Git 目录误耗超时）
    if (!existsSync(join(repoRoot, '.git'))) {
      return null
    }
    const untrackedRaw = execFileSync(
      'git',
      ['status', '--porcelain=v1', '-z', '-uall'],
      {
        cwd: repoRoot,
        encoding: 'utf-8',
        timeout: 4000,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    const untracked = new Set()
    for (const rec of untrackedRaw.split('\0')) {
      if (!rec || rec.length < 4) continue
      if (rec.startsWith('?? ')) {
        const rel = toPosixRel(rec.slice(3))
        if (rel) untracked.add(rel.toLowerCase())
      }
    }

    const trackedRaw = execFileSync(
      'git',
      ['ls-files', '-z'],
      {
        cwd: repoRoot,
        encoding: 'utf-8',
        timeout: 4000,
        maxBuffer: 8 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    )
    const tracked = new Set()
    const trackedDirs = new Set()
    for (const rec of trackedRaw.split('\0')) {
      const rel = toPosixRel(rec).toLowerCase()
      if (!rel) continue
      tracked.add(rel)
      let idx = rel.indexOf('/')
      while (idx !== -1) {
        trackedDirs.add(rel.slice(0, idx))
        idx = rel.indexOf('/', idx + 1)
      }
    }

    return {
      repoRoot,
      repoRelPrefix: toPosixRel(repoRelPrefix),
      tracked,
      trackedDirs,
      untracked,
    }
  } catch {
    return null
  }
}

function repoRelative(gitCtx, workspaceRelPath) {
  const rel = toPosixRel(workspaceRelPath)
  if (!gitCtx.repoRelPrefix) return rel.toLowerCase()
  const prefix = gitCtx.repoRelPrefix.toLowerCase() + '/'
  const lower = rel.toLowerCase()
  return lower.startsWith(prefix) ? lower.slice(prefix.length) : lower
}

export function scanWorkspace(workspacePath, options = {}) {
  if (!isWorkspaceRootAllowed(workspacePath)) {
    return { ok: false, error: '工作区路径无效或不允许直接扫描磁盘根目录' }
  }
  const root = resolve(workspacePath.trim())
  let rootStat
  try {
    rootStat = statSync(root)
  } catch {
    return { ok: false, error: '工作区目录不存在或无法访问' }
  }
  if (!rootStat.isDirectory()) {
    return { ok: false, error: '指定路径不是目录' }
  }

  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0 ? options.maxDepth : DEFAULT_MAX_DEPTH
  const maxEntries = Number.isInteger(options.maxEntries) && options.maxEntries > 0 ? options.maxEntries : DEFAULT_MAX_ENTRIES
  const includeGit = options.includeGit !== false
  const rootGitCtx = includeGit ? readGitContext(root, '') : null
  let gitRepoCount = rootGitCtx ? 1 : 0

  const items = []
  const sizeBudget = { remaining: DEFAULT_MAX_SIZE_FILES }
  let seenEntries = 0
  let protectedSkipped = 0
  let ignoredNoise = 0
  let trackedSkipped = 0
  let truncated = false

  const walk = (absDir, relPrefix, depth, activeGit) => {
    if (depth > maxDepth || seenEntries >= maxEntries) {
      truncated = true
      return
    }
    // 支持多项目父目录：遇到嵌套 Git 子仓时自动切换为子仓的 tracked/untracked 上下文
    let gitCtx = activeGit
    if (includeGit && relPrefix && !activeGit) {
      const nested = readGitContext(absDir, relPrefix)
      if (nested) {
        gitCtx = nested
        gitRepoCount += 1
      }
    } else if (includeGit && relPrefix && activeGit && existsSync(join(absDir, '.git'))) {
      const nested = readGitContext(absDir, relPrefix)
      if (nested) {
        gitCtx = nested
        gitRepoCount += 1
      }
    }

    let entries
    try {
      entries = readdirSync(absDir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      if (seenEntries >= maxEntries) {
        truncated = true
        break
      }
      seenEntries += 1
      if (ent.isSymbolicLink()) continue

      const name = ent.name
      const relPath = relPrefix ? `${relPrefix}/${name}` : name
      const absPath = join(absDir, name)

      if (ent.isDirectory()) {
        if (isHardProtectedDirName(name)) {
          protectedSkipped += 1
          continue
        }
        if (isArchiveOrBackupDirName(name) || isFixtureDirName(name)) {
          ignoredNoise += 1
          continue
        }
        const repoRel = gitCtx ? repoRelative(gitCtx, relPath) : ''
        const isTrackedDir = gitCtx ? gitCtx.trackedDirs.has(repoRel) : false
        const verdict = classifyDir(relPath, name, { tracked: isTrackedDir })
        if (verdict && verdict.tier === 'protected') {
          protectedSkipped += 1
          continue
        }
        if (verdict && (verdict.tier === 'safe' || verdict.tier === 'suspect')) {
          const { bytes, fileCount } = measurePath(absPath, true, sizeBudget)
          let mtimeMs = 0
          try {
            mtimeMs = lstatSync(absPath).mtimeMs
          } catch {
            // ignore
          }
          items.push({
            relPath,
            name,
            isDir: true,
            tier: verdict.tier,
            reason: verdict.reason,
            bytes,
            fileCount,
            mtimeMs: Math.round(mtimeMs),
            untracked: gitCtx ? gitCtx.untracked.has(repoRel) : false,
          })
          // 命中目录本身后不再向下拆分子项，避免刷屏与重复勾选
          continue
        }
        walk(absPath, relPath, depth + 1, gitCtx)
      } else if (ent.isFile()) {
        const repoRel = gitCtx ? repoRelative(gitCtx, relPath) : ''
        const tracked = gitCtx ? gitCtx.tracked.has(repoRel) : false
        const untracked = gitCtx ? gitCtx.untracked.has(repoRel) : false
        const siblingExists = name.toLowerCase().endsWith('.bak')
          ? existsSync(absPath.slice(0, -4))
          : false
        const verdict = classifyFile(relPath, name, { untracked, tracked, siblingExists, repoRelPath: repoRel })
        if (!verdict) continue
        if (verdict.tier === 'protected') {
          protectedSkipped += 1
          continue
        }
        if (verdict.tier === 'ignored') {
          if (tracked) trackedSkipped += 1
          else ignoredNoise += 1
          continue
        }
        const { bytes, fileCount } = measurePath(absPath, false, sizeBudget)
        let mtimeMs = 0
        try {
          mtimeMs = lstatSync(absPath).mtimeMs
        } catch {
          // ignore
        }
        items.push({
          relPath,
          name,
          isDir: false,
          tier: verdict.tier,
          reason: verdict.reason,
          bytes,
          fileCount,
          mtimeMs: Math.round(mtimeMs),
          untracked,
        })
      }
    }
  }

  walk(root, '', 0, rootGitCtx)

  // 排序：safe 优先 -> 体积降序 -> 路径升序
  items.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'safe' ? -1 : 1
    if (b.bytes !== a.bytes) return b.bytes - a.bytes
    return a.relPath.localeCompare(b.relPath)
  })

  let safeCount = 0
  let safeBytes = 0
  let suspectCount = 0
  let suspectBytes = 0
  for (const item of items) {
    if (isProtectedPathForSummary(item.relPath)) continue
    if (item.tier === 'safe') {
      safeCount += 1
      safeBytes += item.bytes
    } else {
      suspectCount += 1
      suspectBytes += item.bytes
    }
  }

  return {
    ok: true,
    workspace: root,
    scannedAt: new Date().toISOString(),
    gitAvailable: gitRepoCount > 0,
    gitRepoCount,
    truncated,
    stats: {
      safeCount,
      safeBytes,
      suspectCount,
      suspectBytes,
      protectedSkipped,
      ignoredNoise,
      trackedSkipped,
      totalCount: safeCount + suspectCount,
      totalBytes: safeBytes + suspectBytes,
    },
    items,
  }
}

const MAX_BATCH_WORKSPACES = 50

export function scanWorkspaces(workspacePaths, options = {}) {
  if (!Array.isArray(workspacePaths)) {
    return { ok: false, error: 'paths 必须为数组' }
  }
  const seen = new Set()
  const uniquePaths = []
  for (const raw of workspacePaths) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const abs = resolve(raw.trim())
    const key = normalizeCmpPath(abs)
    if (seen.has(key)) continue
    seen.add(key)
    uniquePaths.push(abs)
    if (uniquePaths.length >= MAX_BATCH_WORKSPACES) break
  }

  const projects = []
  const totals = {
    safeCount: 0,
    safeBytes: 0,
    suspectCount: 0,
    suspectBytes: 0,
    protectedSkipped: 0,
    ignoredNoise: 0,
    trackedSkipped: 0,
    totalCount: 0,
    totalBytes: 0,
  }

  for (const wsPath of uniquePaths) {
    const res = scanWorkspace(wsPath, options)
    const name = basename(wsPath) || wsPath
    if (!res.ok) {
      projects.push({ path: wsPath, name, ok: false, error: res.error, stats: null, items: [] })
      continue
    }
    totals.safeCount += res.stats.safeCount
    totals.safeBytes += res.stats.safeBytes
    totals.suspectCount += res.stats.suspectCount
    totals.suspectBytes += res.stats.suspectBytes
    totals.protectedSkipped += res.stats.protectedSkipped
    totals.ignoredNoise += res.stats.ignoredNoise
    totals.trackedSkipped += res.stats.trackedSkipped
    totals.totalCount += res.stats.totalCount
    totals.totalBytes += res.stats.totalBytes
    projects.push({
      path: res.workspace,
      name,
      ok: true,
      gitAvailable: res.gitAvailable,
      gitRepoCount: res.gitRepoCount,
      stats: res.stats,
      items: res.items,
    })
  }

  // 有残留的项目排前面
  projects.sort((a, b) => {
    const aCount = a.ok ? (a.stats?.totalCount || 0) : -1
    const bCount = b.ok ? (b.stats?.totalCount || 0) : -1
    if (bCount !== aCount) return bCount - aCount
    return a.name.localeCompare(b.name)
  })

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    projectCount: projects.length,
    totals,
    projects,
  }
}
