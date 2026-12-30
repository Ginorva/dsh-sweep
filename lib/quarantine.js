// lib/quarantine.js — 隔离区管理：移入隔离区、查看批次、一键恢复、显式确认彻底删除。
//
// 安全原则：
//   1. 所有操作严格围栏在工作区根路径内，拒绝 ..、绝对路径、符号链接与硬保护目录。
//   2. 默认 cleanup 只做“移入 .dsh-sweep/trash/<batchId>/”，保留完整 manifest.json。
//   3. restore 遇原路径已存在时拒绝覆盖，报告 conflicts。
//   4. purge 必须显式传 confirm === true，且严格限制在 .dsh-sweep/trash/ 内。

import { randomBytes } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import {
  QUARANTINE_DIR,
  QUARANTINE_TRASH_SUBDIR,
  classifyDir,
  classifyFile,
  isInsideRoot,
  isWorkspaceRootAllowed,
  normalizeCmpPath,
  validateRelPath,
} from './rules.js'

const BATCH_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

export function getTrashRoot(workspaceRoot) {
  return join(resolve(workspaceRoot), QUARANTINE_DIR, QUARANTINE_TRASH_SUBDIR)
}

function makeBatchId() {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join('')
  const rand = randomBytes(2).toString('hex')
  return `${stamp}-${rand}`
}

function writeJsonAtomic(filePath, data) {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true })
  const tmp = `${filePath}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8')
  renameSync(tmp, filePath)
}

function measureEntry(absPath, isDir) {
  if (!isDir) {
    try {
      return { bytes: lstatSync(absPath).size, fileCount: 1 }
    } catch {
      return { bytes: 0, fileCount: 0 }
    }
  }
  let bytes = 0
  let fileCount = 0
  const stack = [absPath]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue
      const full = join(cur, ent.name)
      if (ent.isDirectory()) stack.push(full)
      else if (ent.isFile()) {
        fileCount += 1
        try {
          bytes += lstatSync(full).size
        } catch {
          // ignore
        }
      }
    }
  }
  return { bytes, fileCount }
}

function formatMoveError(err) {
  const code = err && typeof err === 'object' ? err.code : ''
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
    return `正被其他程序占用或无权限（${code}），请先关闭占用程序`
  }
  if (code === 'ENOENT') return '目标不存在（可能已被移除）'
  return err instanceof Error ? err.message : String(err)
}

function moveEntry(srcPath, dstPath) {
  mkdirSync(dirname(dstPath), { recursive: true })
  try {
    renameSync(srcPath, dstPath)
    return
  } catch (err) {
    if (err && err.code !== 'EXDEV') throw err
  }
  cpSync(srcPath, dstPath, { recursive: true, preserveTimestamps: true, force: false, errorOnExist: true })
  rmSync(srcPath, { recursive: true, force: false })
}

function isLinkOrJunction(absPath) {
  try {
    if (lstatSync(absPath).isSymbolicLink()) return true
  } catch {
    return false
  }
  const parent = dirname(absPath)
  const base = basename(absPath)
  const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base
  try {
    const entries = readdirSync(parent, { withFileTypes: true })
    const match = entries.find((e) => (process.platform === 'win32' ? e.name.toLowerCase() : e.name) === baseCmp)
    if (match && match.isSymbolicLink()) return true
  } catch {
    // ignore
  }
  try {
    const realTarget = realpathSync.native(absPath)
    const realParent = realpathSync.native(parent)
    const expected = join(realParent, base)
    if (normalizeCmpPath(realTarget) !== normalizeCmpPath(expected)) return true
  } catch {
    // ignore if native realpath unavailable
  }
  return false
}

function hasSymlinkAncestor(rootDir, absTarget) {
  const rootAbs = resolve(rootDir)
  let cur = resolve(absTarget)
  while (isInsideRoot(rootAbs, cur)) {
    if (isLinkOrJunction(cur)) return true
    const parent = dirname(cur)
    if (parent === cur) break
    cur = parent
  }
  return false
}

function dedupeParentChild(relPaths) {
  const sorted = [...new Set(relPaths)].sort((a, b) => a.length - b.length)
  const kept = []
  for (const p of sorted) {
    const lower = p.toLowerCase()
    const covered = kept.some((parent) => lower === parent.toLowerCase() || lower.startsWith(parent.toLowerCase() + '/'))
    if (!covered) kept.push(p)
  }
  return kept
}

function removeIfEmptyDir(dirPath) {
  try {
    if (existsSync(dirPath) && readdirSync(dirPath).length === 0) {
      rmdirSync(dirPath)
    }
  } catch {
    // ignore
  }
}

export function cleanToQuarantine(workspacePath, rawPaths) {
  if (!isWorkspaceRootAllowed(workspacePath)) {
    return { ok: false, error: '工作区路径无效或不允许操作磁盘根目录' }
  }
  const root = resolve(workspacePath.trim())
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    return { ok: false, error: '工作区目录不存在' }
  }
  if (!Array.isArray(rawPaths) || rawPaths.length === 0) {
    return { ok: false, error: '未指定要清理的文件或目录路径' }
  }

  const validRels = []
  const rejected = []
  for (const raw of rawPaths) {
    const v = validateRelPath(raw)
    if (!v.ok) {
      rejected.push({ relPath: String(raw), error: v.error })
      continue
    }
    validRels.push(v.relPath)
  }
  const targets = dedupeParentChild(validRels)
  if (targets.length === 0) {
    return { ok: false, error: '没有通过安全校验的可清理路径', rejected }
  }

  const batchId = makeBatchId()
  const trashRoot = getTrashRoot(root)
  const batchDir = join(trashRoot, batchId)
  const filesDir = join(batchDir, 'files')
  const movedItems = []
  let totalBytes = 0

  for (let i = 0; i < targets.length; i += 1) {
    const relPath = targets[i]
    const absSrc = resolve(root, relPath)
    if (!isInsideRoot(root, absSrc)) {
      rejected.push({ relPath, error: '目标越出工作区边界' })
      continue
    }
    if (!existsSync(absSrc)) {
      rejected.push({ relPath, error: '目标不存在（可能已被移除）' })
      continue
    }
    if (hasSymlinkAncestor(root, absSrc)) {
      rejected.push({ relPath, error: '拒绝操作符号链接或其子路径' })
      continue
    }

    let st
    try {
      st = lstatSync(absSrc)
    } catch (err) {
      rejected.push({ relPath, error: err instanceof Error ? err.message : String(err) })
      continue
    }
    if (isLinkOrJunction(absSrc)) {
      rejected.push({ relPath, error: '拒绝清理符号链接或目录联接（Junction）' })
      continue
    }
    const isDir = st.isDirectory()
    const baseName = basename(relPath)
    const verdict = isDir ? classifyDir(relPath, baseName) : classifyFile(relPath, baseName)
    if (verdict && verdict.tier === 'protected') {
      rejected.push({ relPath, error: verdict.reason || '命中保护规则' })
      continue
    }

    const { bytes, fileCount } = measureEntry(absSrc, isDir)
    const safeStoredName = `${i}_${baseName.replace(/[<>:"/\\|?*\0]/g, '_')}`
    const storedRel = `files/${safeStoredName}`
    const absDst = join(batchDir, storedRel)

    try {
      moveEntry(absSrc, absDst)
      totalBytes += bytes
      movedItems.push({
        relPath,
        name: baseName,
        storedRel,
        isDir,
        bytes,
        fileCount,
        tier: verdict ? verdict.tier : 'manual',
        reason: verdict ? verdict.reason : '用户手动指定',
        status: 'quarantined',
      })
    } catch (err) {
      rejected.push({ relPath, error: formatMoveError(err) })
    }
  }

  if (movedItems.length === 0) {
    // 没有真正移入任何东西时不留空批次目录
    try {
      if (existsSync(batchDir)) rmSync(batchDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
    const first = rejected[0]
    const detail = first ? `：${first.relPath}（${first.error}）` : ''
    return {
      ok: false,
      error: `所有选中项均未能移入隔离区${detail}`,
      rejected,
    }
  }

  const manifest = {
    schema: 1,
    batchId,
    workspace: root,
    createdAt: new Date().toISOString(),
    itemCount: movedItems.length,
    totalBytes,
    items: movedItems,
  }
  writeJsonAtomic(join(batchDir, 'manifest.json'), manifest)

  return {
    ok: true,
    batchId,
    workspace: root,
    quarantineDir: batchDir,
    movedCount: movedItems.length,
    totalBytes,
    items: movedItems,
    rejected,
  }
}

export function listTrash(workspacePath) {
  if (!isWorkspaceRootAllowed(workspacePath)) {
    return { ok: false, error: '工作区路径无效' }
  }
  const root = resolve(workspacePath.trim())
  const trashRoot = getTrashRoot(root)
  if (!existsSync(trashRoot)) {
    return { ok: true, workspace: root, totalBatches: 0, totalItems: 0, totalBytes: 0, batches: [] }
  }

  let entries
  try {
    entries = readdirSync(trashRoot, { withFileTypes: true })
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }

  const batches = []
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.isSymbolicLink() || !BATCH_ID_RE.test(ent.name)) continue
    const batchDir = join(trashRoot, ent.name)
    const manifestPath = join(batchDir, 'manifest.json')
    if (!existsSync(manifestPath)) continue
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
      const activeItems = (Array.isArray(manifest.items) ? manifest.items : []).filter((x) => x.status === 'quarantined')
      if (activeItems.length === 0) continue
      const remainingBytes = activeItems.reduce((sum, x) => sum + (Number(x.bytes) || 0), 0)
      batches.push({
        batchId: String(manifest.batchId || ent.name),
        createdAt: String(manifest.createdAt || ''),
        itemCount: activeItems.length,
        totalBytes: remainingBytes,
        items: activeItems.map((x) => ({
          relPath: x.relPath,
          name: x.name,
          isDir: Boolean(x.isDir),
          bytes: Number(x.bytes) || 0,
          fileCount: Number(x.fileCount) || 0,
          tier: x.tier || 'manual',
          reason: x.reason || '',
        })),
      })
    } catch {
      // skip corrupted manifest instead of failing whole listing
    }
  }

  batches.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return {
    ok: true,
    workspace: root,
    totalBatches: batches.length,
    totalItems: batches.reduce((s, b) => s + b.itemCount, 0),
    totalBytes: batches.reduce((s, b) => s + b.totalBytes, 0),
    batches,
  }
}

export function restoreBatch(workspacePath, batchId) {
  if (!isWorkspaceRootAllowed(workspacePath)) {
    return { ok: false, error: '工作区路径无效' }
  }
  if (typeof batchId !== 'string' || !BATCH_ID_RE.test(batchId)) {
    return { ok: false, error: '无效的隔离批次 ID' }
  }
  const root = resolve(workspacePath.trim())
  const trashRoot = getTrashRoot(root)
  const batchDir = resolve(trashRoot, batchId)
  if (!isInsideRoot(trashRoot, batchDir) || !existsSync(batchDir)) {
    return { ok: false, error: `未找到隔离批次：${batchId}` }
  }

  const manifestPath = join(batchDir, 'manifest.json')
  if (!existsSync(manifestPath)) {
    return { ok: false, error: '隔离批次缺少清单 manifest.json' }
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
  const restored = []
  const conflicts = []
  const errors = []

  for (const item of manifest.items || []) {
    if (item.status !== 'quarantined') continue
    const v = validateRelPath(item.relPath, { allowDshPluginData: true })
    if (!v.ok) {
      errors.push({ relPath: item.relPath, error: v.error })
      continue
    }
    const storedAbs = resolve(batchDir, String(item.storedRel || ''))
    if (!isInsideRoot(batchDir, storedAbs) || !existsSync(storedAbs)) {
      errors.push({ relPath: item.relPath, error: '隔离区文件缺失' })
      continue
    }
    const targetAbs = resolve(root, v.relPath)
    if (!isInsideRoot(root, targetAbs)) {
      errors.push({ relPath: item.relPath, error: '恢复目标越出工作区边界' })
      continue
    }
    if (existsSync(targetAbs)) {
      conflicts.push({ relPath: v.relPath, error: '原位置已存在同名文件或目录，已保留在隔离区避免覆盖' })
      continue
    }
    try {
      moveEntry(storedAbs, targetAbs)
      item.status = 'restored'
      item.restoredAt = new Date().toISOString()
      restored.push({ relPath: v.relPath, bytes: Number(item.bytes) || 0 })
    } catch (err) {
      errors.push({ relPath: v.relPath, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const stillQuarantined = (manifest.items || []).filter((x) => x.status === 'quarantined')
  if (stillQuarantined.length === 0) {
    rmSync(batchDir, { recursive: true, force: true })
    removeIfEmptyDir(trashRoot)
    removeIfEmptyDir(join(root, QUARANTINE_DIR))
  } else {
    writeJsonAtomic(manifestPath, manifest)
  }

  return {
    ok: restored.length > 0 && conflicts.length === 0 && errors.length === 0
      ? true
      : restored.length > 0,
    partial: restored.length > 0 && (conflicts.length > 0 || errors.length > 0),
    batchId,
    restoredCount: restored.length,
    restoredBytes: restored.reduce((s, x) => s + x.bytes, 0),
    restored,
    conflicts,
    errors,
    remainingInBatch: stillQuarantined.length,
  }
}

export function purgeTrash(workspacePath, { batchId, all = false, confirm = false } = {}) {
  if (confirm !== true) {
    return { ok: false, error: '彻底删除不可逆，必须显式传入 confirm: true 确认' }
  }
  if (!isWorkspaceRootAllowed(workspacePath)) {
    return { ok: false, error: '工作区路径无效' }
  }
  const root = resolve(workspacePath.trim())
  const trashRoot = getTrashRoot(root)
  if (!existsSync(trashRoot)) {
    return { ok: true, workspace: root, purgedBatches: 0, purgedItems: 0, freedBytes: 0 }
  }

  const targetBatchIds = []
  if (all === true) {
    for (const ent of readdirSync(trashRoot, { withFileTypes: true })) {
      if (ent.isDirectory() && !ent.isSymbolicLink() && BATCH_ID_RE.test(ent.name)) {
        targetBatchIds.push(ent.name)
      }
    }
  } else if (typeof batchId === 'string' && BATCH_ID_RE.test(batchId)) {
    targetBatchIds.push(batchId)
  } else {
    return { ok: false, error: '请指定要彻底删除的 batchId 或传 all: true' }
  }

  let purgedBatches = 0
  let purgedItems = 0
  let freedBytes = 0

  for (const id of targetBatchIds) {
    const batchDir = resolve(trashRoot, id)
    if (!isInsideRoot(trashRoot, batchDir) || !existsSync(batchDir)) continue
    try {
      const manifestPath = join(batchDir, 'manifest.json')
      if (existsSync(manifestPath)) {
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
        const activeItems = (Array.isArray(manifest.items) ? manifest.items : []).filter((x) => x.status === 'quarantined')
        purgedItems += activeItems.length
        freedBytes += activeItems.reduce((s, x) => s + (Number(x.bytes) || 0), 0)
      }
    } catch {
      // still proceed to remove verified batch dir inside trashRoot
    }
    rmSync(batchDir, { recursive: true, force: true })
    purgedBatches += 1
  }

  removeIfEmptyDir(trashRoot)
  removeIfEmptyDir(join(root, QUARANTINE_DIR))

  return {
    ok: true,
    workspace: root,
    purgedBatches,
    purgedItems,
    freedBytes,
  }
}

export function cleanMultipleToQuarantine(targets) {
  if (!Array.isArray(targets) || targets.length === 0) {
    return { ok: false, error: '未指定要批量清理的项目' }
  }
  const results = []
  const rejected = []
  let movedProjects = 0
  let movedCount = 0
  let totalBytes = 0

  for (const entry of targets) {
    const wsPath = entry?.path
    const paths = entry?.paths
    if (typeof wsPath !== 'string' || !Array.isArray(paths) || paths.length === 0) continue
    const res = cleanToQuarantine(wsPath, paths)
    const name = basename(resolve(wsPath)) || wsPath
    if (res.ok) {
      movedProjects += 1
      movedCount += res.movedCount
      totalBytes += res.totalBytes
    }
    if (Array.isArray(res.rejected)) {
      for (const r of res.rejected) {
        rejected.push({ project: name, relPath: r.relPath, error: r.error })
      }
    }
    results.push({ path: resolve(wsPath), name, ...res })
  }

  let error = ''
  if (movedProjects === 0) {
    const first = rejected[0]
    error = first
      ? `未能移入隔离区：${first.project}/${first.relPath} — ${first.error}`
      : '所有选中项均未能移入隔离区'
  }

  return {
    ok: movedProjects > 0,
    ...(error ? { error } : {}),
    movedProjects,
    movedCount,
    totalBytes,
    rejectedCount: rejected.length,
    rejected,
    results,
  }
}

export function listTrashMultiple(workspacePaths) {
  if (!Array.isArray(workspacePaths)) {
    return { ok: false, error: 'paths 必须为数组' }
  }
  const seen = new Set()
  const projects = []
  let totalBatches = 0
  let totalItems = 0
  let totalBytes = 0

  for (const raw of workspacePaths) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const abs = resolve(raw.trim())
    const key = normalizeCmpPath(abs)
    if (seen.has(key)) continue
    seen.add(key)
    const res = listTrash(abs)
    if (!res.ok || res.totalBatches === 0) continue
    totalBatches += res.totalBatches
    totalItems += res.totalItems
    totalBytes += res.totalBytes
    projects.push({
      path: res.workspace,
      name: basename(res.workspace) || res.workspace,
      totalBatches: res.totalBatches,
      totalItems: res.totalItems,
      totalBytes: res.totalBytes,
      batches: res.batches,
    })
  }

  return {
    ok: true,
    projectCount: projects.length,
    totalBatches,
    totalItems,
    totalBytes,
    projects,
  }
}

export function purgeTrashMultiple(workspacePaths, { confirm = false } = {}) {
  if (confirm !== true) {
    return { ok: false, error: '彻底删除不可逆，必须显式传入 confirm: true 确认' }
  }
  if (!Array.isArray(workspacePaths)) {
    return { ok: false, error: 'paths 必须为数组' }
  }
  const seen = new Set()
  let purgedProjects = 0
  let purgedBatches = 0
  let purgedItems = 0
  let freedBytes = 0

  for (const raw of workspacePaths) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    const abs = resolve(raw.trim())
    const key = normalizeCmpPath(abs)
    if (seen.has(key)) continue
    seen.add(key)
    const res = purgeTrash(abs, { all: true, confirm: true })
    if (res.ok && res.purgedBatches > 0) {
      purgedProjects += 1
      purgedBatches += res.purgedBatches
      purgedItems += res.purgedItems
      freedBytes += res.freedBytes
    }
  }

  return {
    ok: true,
    purgedProjects,
    purgedBatches,
    purgedItems,
    freedBytes,
  }
}
