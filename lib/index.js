// lib/index.js — dsh-sweep 宿主入口。
//
// 单项目 HTTP 路由（均围栏在目标工作区内）：
//   GET  /api/sweep/scan?session=<id>&path=<dir>   只读扫描临时/缓存文件
//   POST /api/sweep/clean                          移入隔离区 .dsh-sweep/trash/<batchId>/
//   GET  /api/sweep/trash?session=<id>&path=<dir>  查询隔离区批次
//   POST /api/sweep/restore                        从隔离区恢复指定批次（不覆盖已有文件）
//   POST /api/sweep/purge                          彻底删除隔离区批次或清空（必须 confirm: true）
//
// 全部项目批量 HTTP 路由：
//   POST /api/sweep/scan-all                       批量只读扫描多个工作区
//   POST /api/sweep/clean-all                      按项目批量移入各自隔离区
//   POST /api/sweep/trash-all                      汇总多个工作区的隔离区
//   POST /api/sweep/purge-all                      清空多个工作区隔离区（必须 confirm: true）
//
// 自动移入隔离区（默认关闭，严格仅限 safe 确定项）：
//   GET  /api/sweep/auto                           读取自动护航配置与最近执行结果
//   POST /api/sweep/auto                           更新开关 / 间隔 / 纳管工作区
//   POST /api/sweep/auto/run                       立即执行一次自动移入隔离区（仅 safe）
//
// 原生 Agent 工具：sweep_scan / sweep_trash / sweep_clean（彻底删除仅开放给 UI 二次确认）。

import { resolve } from 'node:path'
import {
  ALLOWED_INTERVAL_MINUTES,
  createAutoScheduler,
  patchAutoConfig,
  readAutoConfig,
  resolveConfigFile,
  runAutoQuarantinePass,
} from './auto.js'
import {
  cleanMultipleToQuarantine,
  cleanToQuarantine,
  listTrash,
  listTrashMultiple,
  purgeTrash,
  purgeTrashMultiple,
  restoreBatch,
} from './quarantine.js'
import { scanWorkspace, scanWorkspaces } from './scanner.js'
import { registerSweepTools } from './tools.js'

export const name = 'dsh-sweep'

const MAX_BODY_BYTES = 512 * 1024

export const SCAN_PATH = '/api/sweep/scan'
export const CLEAN_PATH = '/api/sweep/clean'
export const TRASH_PATH = '/api/sweep/trash'
export const RESTORE_PATH = '/api/sweep/restore'
export const PURGE_PATH = '/api/sweep/purge'

export const SCAN_ALL_PATH = '/api/sweep/scan-all'
export const CLEAN_ALL_PATH = '/api/sweep/clean-all'
export const TRASH_ALL_PATH = '/api/sweep/trash-all'
export const PURGE_ALL_PATH = '/api/sweep/purge-all'

export const AUTO_PATH = '/api/sweep/auto'
export const AUTO_RUN_PATH = '/api/sweep/auto/run'

function headerCwd(sessionObj) {
  const cwd = sessionObj?.header?.cwd
  return typeof cwd === 'string' && cwd.trim().length > 0 ? resolve(cwd.trim()) : undefined
}

function liveSessionCwd(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const sessions = ctx.get?.('sessions', false)
    if (!sessions || typeof sessions.get !== 'function') return undefined
    return headerCwd(sessions.get(sessionId))
  } catch {
    return undefined
  }
}

async function restoredSessionCwd(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
  try {
    const query = ctx.get?.('sessionQuery', false)
    if (query && typeof query.readSession === 'function') {
      const cwd = headerCwd(await query.readSession(sessionId))
      if (cwd !== undefined) return cwd
    }
  } catch {
    // ignore
  }
  return undefined
}

async function resolveTargetPath(ctx, { pathParam, sessionId } = {}, deps = {}) {
  if (typeof pathParam === 'string' && pathParam.trim().length > 0 && !pathParam.includes('\0')) {
    return resolve(pathParam.trim())
  }
  if (typeof deps.resolveSessionCwd === 'function') {
    const custom = await deps.resolveSessionCwd(sessionId || '')
    if (custom) return resolve(custom)
  }
  return liveSessionCwd(ctx, sessionId) ?? (await restoredSessionCwd(ctx, sessionId)) ?? undefined
}

function sendJson(response, status, payload) {
  const text = JSON.stringify(payload)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': Buffer.byteLength(text),
  })
  response.end(text)
}

function readJsonBody(request) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = []
    let bytes = 0
    request.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes > MAX_BODY_BYTES) {
        rejectBody(new Error('request body too large'))
        try { request.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf-8')
        resolveBody(text.length > 0 ? JSON.parse(text) : {})
      } catch {
        rejectBody(new Error('invalid JSON body'))
      }
    })
    request.on('error', rejectBody)
  })
}

export function registerSweepRoutes(ctx, deps = {}) {
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  const configFile = deps.configFile || resolveConfigFile()
  const scheduler = deps.scheduler || null
  let webServer
  try {
    webServer = ctx.get?.('webServer', false)
  } catch {
    webServer = undefined
  }
  if (!webServer || typeof webServer.register !== 'function') {
    log('webServer not available; dsh-sweep routes skipped')
    return false
  }
  if (typeof ctx.effect !== 'function') {
    log('effect service absent; skipping dsh-sweep route registration')
    return false
  }

  const registerJson = (path, label, fn) => {
    ctx.effect(() => webServer.register({
      kind: 'exact',
      path,
      handler: async (request, response) => {
        try {
          await fn(request, response)
        } catch (cause) {
          const msg = cause instanceof Error ? cause.message : String(cause)
          const code = msg === 'invalid JSON body' || msg === 'request body too large' ? 400 : 500
          sendJson(response, code, { ok: false, error: msg })
        }
      },
    }), `dsh-sweep: ${label}`)
  }

  registerJson(SCAN_PATH, 'scan route', async (request, response) => {
    if (String(request.method || 'GET').toUpperCase() !== 'GET') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const url = new URL(request.url ?? SCAN_PATH, 'http://127.0.0.1')
    const target = await resolveTargetPath(ctx, {
      pathParam: url.searchParams.get('path'),
      sessionId: url.searchParams.get('session') || '',
    }, deps)
    if (!target) {
      sendJson(response, 400, { ok: false, error: '无法解析目标工作区，请先选择工作区目录' })
      return
    }
    const includeGit = url.searchParams.get('git') !== '0'
    const res = scanWorkspace(target, { includeGit })
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(TRASH_PATH, 'trash route', async (request, response) => {
    if (String(request.method || 'GET').toUpperCase() !== 'GET') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const url = new URL(request.url ?? TRASH_PATH, 'http://127.0.0.1')
    const target = await resolveTargetPath(ctx, {
      pathParam: url.searchParams.get('path'),
      sessionId: url.searchParams.get('session') || '',
    }, deps)
    if (!target) {
      sendJson(response, 400, { ok: false, error: '无法解析目标工作区' })
      return
    }
    const res = listTrash(target)
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(CLEAN_PATH, 'clean route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const target = await resolveTargetPath(ctx, {
      pathParam: body?.path,
      sessionId: body?.session || '',
    }, deps)
    if (!target) {
      sendJson(response, 400, { ok: false, error: '无法解析目标工作区' })
      return
    }
    const res = cleanToQuarantine(target, body?.paths)
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(RESTORE_PATH, 'restore route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const target = await resolveTargetPath(ctx, {
      pathParam: body?.path,
      sessionId: body?.session || '',
    }, deps)
    if (!target) {
      sendJson(response, 400, { ok: false, error: '无法解析目标工作区' })
      return
    }
    const res = restoreBatch(target, body?.batchId)
    sendJson(response, res.ok ? 200 : 409, res)
  })

  registerJson(PURGE_PATH, 'purge route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    if (body?.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '彻底删除不可逆，必须显式确认 confirm: true' })
      return
    }
    const target = await resolveTargetPath(ctx, {
      pathParam: body?.path,
      sessionId: body?.session || '',
    }, deps)
    if (!target) {
      sendJson(response, 400, { ok: false, error: '无法解析目标工作区' })
      return
    }
    const res = purgeTrash(target, {
      batchId: body?.batchId,
      all: body?.all === true,
      confirm: body?.confirm === true,
    })
    sendJson(response, res.ok ? 200 : 400, res)
  })

  // --- 多项目批量路由 ---
  registerJson(SCAN_ALL_PATH, 'scan-all route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const res = scanWorkspaces(body?.paths, { includeGit: body?.includeGit !== false })
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(CLEAN_ALL_PATH, 'clean-all route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const res = cleanMultipleToQuarantine(body?.targets)
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(TRASH_ALL_PATH, 'trash-all route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const res = listTrashMultiple(body?.paths)
    sendJson(response, res.ok ? 200 : 400, res)
  })

  registerJson(PURGE_ALL_PATH, 'purge-all route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    if (body?.confirm !== true) {
      sendJson(response, 400, { ok: false, error: '彻底删除不可逆，必须显式确认 confirm: true' })
      return
    }
    const res = purgeTrashMultiple(body?.paths, { confirm: true })
    sendJson(response, res.ok ? 200 : 400, res)
  })

  // --- 自动移入隔离区路由（仅限 safe 确定项，绝不彻底删除）---
  registerJson(AUTO_PATH, 'auto config route', async (request, response) => {
    const method = String(request.method || 'GET').toUpperCase()
    if (method === 'GET') {
      const config = readAutoConfig(configFile)
      sendJson(response, 200, { ok: true, config, allowedIntervals: ALLOWED_INTERVAL_MINUTES })
      return
    }
    if (method === 'POST') {
      const body = await readJsonBody(request)
      const config = patchAutoConfig(body || {}, configFile)
      if (scheduler && typeof scheduler.sync === 'function') scheduler.sync()
      sendJson(response, 200, { ok: true, config, allowedIntervals: ALLOWED_INTERVAL_MINUTES })
      return
    }
    sendJson(response, 405, { ok: false, error: 'method not allowed' })
  })

  registerJson(AUTO_RUN_PATH, 'auto run route', async (request, response) => {
    if (String(request.method || 'POST').toUpperCase() !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'method not allowed' })
      return
    }
    const body = await readJsonBody(request)
    const wsOverride = Array.isArray(body?.paths) && body.paths.length > 0 ? body.paths : undefined
    const res = runAutoQuarantinePass(wsOverride, { configFile, force: true })
    sendJson(response, 200, {
      ok: true,
      result: res,
      config: readAutoConfig(configFile),
    })
  })

  return true
}

export function apply(ctx) {
  const log = (message) => {
    try {
      ctx.logger?.('dsh-sweep')?.warn?.(message)
    } catch {
      // ignore
    }
  }
  const configFile = resolveConfigFile()
  const scheduler = createAutoScheduler({ configFile, log })
  const deps = { log, configFile, scheduler }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      scheduler.sync()
      return () => scheduler.stop()
    }, 'dsh-sweep: auto scheduler')
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['webServer'], () => registerSweepRoutes(ctx, deps))
    } else {
      registerSweepRoutes(ctx, deps)
    }
  } catch (cause) {
    log('routes failed to mount: ' + (cause instanceof Error ? cause.message : String(cause)))
  }

  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['tools'], () => registerSweepTools(ctx, deps))
    } else {
      registerSweepTools(ctx, deps)
    }
  } catch (cause) {
    log('tools failed to mount: ' + (cause instanceof Error ? cause.message : String(cause)))
  }
}

export {
  cleanMultipleToQuarantine,
  cleanToQuarantine,
  listTrash,
  listTrashMultiple,
  purgeTrash,
  purgeTrashMultiple,
  restoreBatch,
} from './quarantine.js'
export { scanWorkspace, scanWorkspaces } from './scanner.js'
export { buildSweepToolSpecs, registerSweepTools } from './tools.js'
export {
  ALLOWED_INTERVAL_MINUTES,
  createAutoScheduler,
  patchAutoConfig,
  readAutoConfig,
  runAutoQuarantinePass,
  writeAutoConfig,
} from './auto.js'
