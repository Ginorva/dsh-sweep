// lib/auto.js — 可选「自动移入隔离区」护航引擎（默认关闭，严格仅限 safe 项，绝不彻底删除）。
//
// 配置默认存放于 ~/.dsh/dsh-sweep/config.json（可通过 DSH_SWEEP_CONFIG 覆盖，便于测试隔离）。
// 每次执行仅调用 scanWorkspace + cleanToQuarantine(仅 tier==='safe')：
//   - 若无 safe 残留，不创建任何 .dsh-sweep 目录
//   - 所有移入项保留在各项目自己的 .dsh-sweep/trash/<batchId>/，随时可一键恢复
//   - 绝不执行彻底删除（purge）

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { cleanToQuarantine } from './quarantine.js'
import { isWorkspaceRootAllowed, normalizeCmpPath } from './rules.js'
import { scanWorkspace } from './scanner.js'

export const DEFAULT_CONFIG_FILE = join(homedir(), '.dsh', 'dsh-sweep', 'config.json')
export const ALLOWED_INTERVAL_MINUTES = [15, 30, 60, 180]
const MAX_WORKSPACES = 50

export function resolveConfigFile() {
  const envFile = process.env.DSH_SWEEP_CONFIG
  if (typeof envFile === 'string' && envFile.trim().length > 0) {
    return resolve(envFile.trim())
  }
  return DEFAULT_CONFIG_FILE
}

function dedupeWorkspaces(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const raw of list) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || !isWorkspaceRootAllowed(trimmed)) continue
    const abs = resolve(trimmed)
    const key = normalizeCmpPath(abs)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(abs)
    if (out.length >= MAX_WORKSPACES) break
  }
  return out
}

function defaultConfig() {
  return {
    schema: 1,
    autoQuarantine: false,
    intervalMinutes: 30,
    workspaces: [],
    lastAutoRunAt: null,
    lastAutoResult: null,
  }
}

export function normalizeConfig(raw) {
  const base = defaultConfig()
  const src = raw && typeof raw === 'object' ? raw : {}
  const interval = Number(src.intervalMinutes)
  return {
    schema: 1,
    autoQuarantine: src.autoQuarantine === true,
    intervalMinutes: ALLOWED_INTERVAL_MINUTES.includes(interval) ? interval : base.intervalMinutes,
    workspaces: dedupeWorkspaces(src.workspaces),
    lastAutoRunAt: typeof src.lastAutoRunAt === 'string' ? src.lastAutoRunAt : null,
    lastAutoResult: src.lastAutoResult && typeof src.lastAutoResult === 'object' ? src.lastAutoResult : null,
  }
}

export function readAutoConfig(configFile = resolveConfigFile()) {
  try {
    if (!existsSync(configFile)) return defaultConfig()
    const parsed = JSON.parse(readFileSync(configFile, 'utf-8'))
    return normalizeConfig(parsed)
  } catch {
    return defaultConfig()
  }
}

export function writeAutoConfig(config, configFile = resolveConfigFile()) {
  const clean = normalizeConfig(config)
  mkdirSync(dirname(configFile), { recursive: true })
  const tmp = `${configFile}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, JSON.stringify(clean, null, 2), 'utf-8')
  renameSync(tmp, configFile)
  return clean
}

export function patchAutoConfig(patch, configFile = resolveConfigFile()) {
  const prev = readAutoConfig(configFile)
  const next = {
    ...prev,
    ...(typeof patch?.autoQuarantine === 'boolean' ? { autoQuarantine: patch.autoQuarantine } : {}),
    ...(patch?.intervalMinutes !== undefined ? { intervalMinutes: Number(patch.intervalMinutes) } : {}),
    ...(Array.isArray(patch?.workspaces) ? { workspaces: patch.workspaces } : {}),
  }
  return writeAutoConfig(next, configFile)
}

export function runAutoQuarantinePass(workspacesOverride, { configFile = resolveConfigFile(), force = false } = {}) {
  const cfg = readAutoConfig(configFile)
  if (!cfg.autoQuarantine && !force) {
    return { ok: true, skipped: true, reason: '自动移入未开启', movedProjects: 0, movedCount: 0, totalBytes: 0, batches: [] }
  }
  const targets = dedupeWorkspaces(Array.isArray(workspacesOverride) ? workspacesOverride : cfg.workspaces)
  const batches = []
  const errors = []
  let scannedProjects = 0
  let movedCount = 0
  let totalBytes = 0

  for (const ws of targets) {
    const scan = scanWorkspace(ws, { includeGit: true })
    if (!scan.ok) {
      errors.push({ workspace: ws, error: scan.error })
      continue
    }
    scannedProjects += 1
    // 绝对红线：自动护航严格仅移入 tier === 'safe' 确定缓存项，绝不碰 suspect！
    const safePaths = (scan.items || []).filter((x) => x.tier === 'safe').map((x) => x.relPath)
    if (safePaths.length === 0) continue

    const clean = cleanToQuarantine(ws, safePaths)
    if (!clean.ok) {
      errors.push({ workspace: ws, error: clean.error })
      continue
    }
    movedCount += clean.movedCount
    totalBytes += clean.totalBytes
    batches.push({
      workspace: ws,
      batchId: clean.batchId,
      movedCount: clean.movedCount,
      totalBytes: clean.totalBytes,
    })
  }

  const ranAt = new Date().toISOString()
  const result = {
    ok: true,
    skipped: false,
    ranAt,
    scannedProjects,
    movedProjects: batches.length,
    movedCount,
    totalBytes,
    batches,
    errors,
  }

  const updated = {
    ...cfg,
    ...(Array.isArray(workspacesOverride) && workspacesOverride.length > 0 ? { workspaces: targets } : {}),
    lastAutoRunAt: ranAt,
    lastAutoResult: result,
  }
  writeAutoConfig(updated, configFile)
  return result
}

export function createAutoScheduler({ configFile = resolveConfigFile(), log = () => {} } = {}) {
  let timer = null
  let running = false
  let activeIntervalMs = 0

  const stop = () => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
      activeIntervalMs = 0
    }
  }

  const tick = () => {
    if (running) return
    running = true
    try {
      const res = runAutoQuarantinePass(undefined, { configFile, force: false })
      if (!res.skipped && res.movedCount > 0) {
        log(`auto-quarantine moved ${res.movedCount} safe item(s) across ${res.movedProjects} workspace(s)`)
      }
    } catch (cause) {
      log('auto-quarantine tick failed: ' + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      running = false
    }
  }

  const sync = () => {
    const cfg = readAutoConfig(configFile)
    if (!cfg.autoQuarantine || cfg.workspaces.length === 0) {
      stop()
      return cfg
    }
    const desiredMs = cfg.intervalMinutes * 60 * 1000
    if (timer === null || activeIntervalMs !== desiredMs) {
      stop()
      activeIntervalMs = desiredMs
      timer = setInterval(tick, desiredMs)
      if (typeof timer.unref === 'function') timer.unref()
    }
    return cfg
  }

  return { sync, stop, tick }
}
