// lib/tools.js — 将 dsh-sweep 的安全能力注册为 DSH 原生 Agent 工具。
//
// 严格遵循 DSH ToolDefinition 契约（parameters + output.{schema,render} + guidance.order）。
// 仅暴露 3 个克制的工具：
//   - sweep_scan   只读扫描指定工作区的临时/缓存残留
//   - sweep_trash  只读查看隔离区批次
//   - sweep_clean  将明确指定的相对路径移入隔离区（可恢复）
//
// 注意：彻底删除（purge）刻意不暴露为 Agent 工具，仅允许用户在悬浮球面板内二次确认后执行。

import { cleanToQuarantine, listTrash } from './quarantine.js'
import { scanWorkspace } from './scanner.js'

const GUIDANCE_SECTION = 'dsh-sweep.rules'
const GUIDANCE_TEXT = [
  '临时文件清理（dsh-sweep）：',
  '1. 当用户询问工程里多了哪些临时/缓存文件时，优先调用只读的 `sweep_scan` 获取分级清单。',
  '2. 只有在用户明确要求清理时，才调用 `sweep_clean` 并传入明确的相对路径数组（绝不传通配符或猜测路径）；该操作仅将文件移入 `.dsh-sweep/trash/` 隔离区，支持一键撤销。',
  '3. 彻底删除只能由用户在悬浮球「隔离区」面板内二次确认执行，禁止直接用 shell 强删隔离区或未知未跟踪文件。',
].join('\n')

function formatBytes(bytes) {
  const n = Number(bytes) || 0
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function textBlock(text) {
  return [{ type: 'text', text }]
}

export function buildSweepToolSpecs() {
  const scanSpec = {
    name: 'sweep_scan',
    description: '只读扫描工作区内多余的临时文件与缓存残留，返回 safe（确定缓存）和 suspect（疑似临时/未跟踪）分级清单，不会修改任何文件。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标工作区绝对路径' },
        includeGit: { type: 'boolean', description: '是否结合 git status 识别未跟踪疑似临时文件，默认 true' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    guidance: {
      section: GUIDANCE_SECTION,
      order: 'TEAM_POLICY',
      text: GUIDANCE_TEXT,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          workspace: { type: 'string' },
          scannedAt: { type: 'string' },
          gitAvailable: { type: 'boolean' },
          gitRepoCount: { type: 'number' },
          truncated: { type: 'boolean' },
          stats: { type: 'object' },
          items: { type: 'array', items: { type: 'object' } },
        },
        required: ['ok', 'workspace', 'stats', 'items'],
        additionalProperties: false,
      },
      render(_args, value) {
        const res = value || {}
        const stats = res.stats || {}
        const items = Array.isArray(res.items) ? res.items : []
        const extraNoise = (stats.ignoredNoise || 0) + (stats.trackedSkipped || 0)
        const noisePart = extraNoise > 0 ? ` | 已降噪忽略(归档/夹具/侧车/已跟踪)：${extraNoise}` : ''
        const lines = [
          `扫描完成：${res.workspace || ''}`,
          `确定残留(safe)：${stats.safeCount || 0} 项（${formatBytes(stats.safeBytes)}） | 疑似临时(suspect)：${stats.suspectCount || 0} 项（${formatBytes(stats.suspectBytes)}） | 跳过受保护：${stats.protectedSkipped || 0}${noisePart}`,
        ]
        for (const item of items.slice(0, 40)) {
          const tag = item.tier === 'safe' ? '[safe]' : '[suspect]'
          const kind = item.isDir ? '/' : ''
          lines.push(`- ${tag} ${item.relPath}${kind} (${formatBytes(item.bytes)}) — ${item.reason}`)
        }
        if (items.length > 40) {
          lines.push(`…另有 ${items.length - 40} 项未展开，可在悬浮球面板查看全量清单。`)
        }
        return textBlock(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const res = scanWorkspace(a.path, { includeGit: a.includeGit !== false })
      if (!res.ok) {
        throw new Error(`扫描失败：${res.error}`)
      }
      return res
    },
  }

  const trashSpec = {
    name: 'sweep_trash',
    description: '只读查看工作区 `.dsh-sweep/trash/` 隔离区内的历史清理批次与可恢复文件。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标工作区绝对路径' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          workspace: { type: 'string' },
          totalBatches: { type: 'number' },
          totalItems: { type: 'number' },
          totalBytes: { type: 'number' },
          batches: { type: 'array', items: { type: 'object' } },
        },
        required: ['ok', 'workspace', 'totalBatches', 'totalItems', 'totalBytes', 'batches'],
        additionalProperties: false,
      },
      render(_args, value) {
        const res = value || {}
        if (!res.totalBatches) {
          return textBlock(`隔离区为空（${res.workspace || ''}）`)
        }
        const lines = [
          `隔离区共 ${res.totalBatches} 个批次 · ${res.totalItems} 项 · ${formatBytes(res.totalBytes)}`,
        ]
        for (const b of res.batches || []) {
          lines.push(`- ${b.batchId} (${b.createdAt})：${b.itemCount} 项 / ${formatBytes(b.totalBytes)}`)
        }
        lines.push('如需恢复或确认彻底删除，请在悬浮球的「隔离区」页签中操作。')
        return textBlock(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => true,
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const res = listTrash(a.path)
      if (!res.ok) {
        throw new Error(`查询隔离区失败：${res.error}`)
      }
      return res
    },
  }

  const cleanSpec = {
    name: 'sweep_clean',
    description: '将明确列出的工作区相对路径移入 `.dsh-sweep/trash/<batchId>/` 隔离区（可逆、支持一键撤销恢复；绝不永久删除）。',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '目标工作区绝对路径' },
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: '明确要移入隔离区的相对路径列表（禁止通配符或绝对路径）',
        },
      },
      required: ['path', 'paths'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          batchId: { type: 'string' },
          workspace: { type: 'string' },
          quarantineDir: { type: 'string' },
          movedCount: { type: 'number' },
          totalBytes: { type: 'number' },
          items: { type: 'array', items: { type: 'object' } },
          rejected: { type: 'array', items: { type: 'object' } },
        },
        required: ['ok', 'batchId', 'workspace', 'movedCount', 'totalBytes', 'items', 'rejected'],
        additionalProperties: false,
      },
      render(_args, value) {
        const res = value || {}
        const lines = [
          `已移入隔离区批次 ${res.batchId}：${res.movedCount} 项（${formatBytes(res.totalBytes)}）`,
          '如需撤销恢复或二次确认彻底删除，请打开 DSH 悬浮球「隔离区」页签。',
        ]
        if (Array.isArray(res.rejected) && res.rejected.length > 0) {
          lines.push(`已安全拦截/跳过 ${res.rejected.length} 项：${res.rejected.map((r) => `${r.relPath}(${r.error})`).join('、')}`)
        }
        return textBlock(lines.join('\n'))
      },
    },
    isConcurrencySafe: () => false,
    async execute(args) {
      const a = args && typeof args === 'object' ? args : {}
      const res = cleanToQuarantine(a.path, a.paths)
      if (!res.ok) {
        throw new Error(`清理未执行：${res.error}`)
      }
      return res
    },
  }

  return [scanSpec, trashSpec, cleanSpec]
}

export function registerSweepTools(ctx, deps = {}) {
  let tools
  try {
    tools = ctx.get?.('tools', false)
  } catch {
    tools = undefined
  }
  const log = typeof deps.log === 'function' ? deps.log : () => {}
  if (!tools || typeof tools.register !== 'function') {
    log('tools service not available; dsh-sweep tools skipped')
    return { ok: false, registered: 0 }
  }
  if (typeof ctx.effect !== 'function') {
    log('effect service absent; skipping dsh-sweep tool registration')
    return { ok: false, registered: 0 }
  }
  const specs = buildSweepToolSpecs()
  let registered = 0
  for (const spec of specs) {
    try {
      ctx.effect(() => tools.register(spec), `dsh-sweep: ${spec.name}`)
      registered += 1
    } catch (cause) {
      log(`failed to register tool ${spec.name}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  return { ok: registered === specs.length, registered }
}
