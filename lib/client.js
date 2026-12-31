// lib/client.js — DSH Web GUI Client: dsh-sweep（可拖动悬浮球临时文件清理）
//
// 挂载于 shell.overlay（全局悬浮层，默认鼠标穿透，仅球体与弹窗接收指针事件）。
// 支持：自由拖动 + 左右贴边吸附 + 视口限位 + localStorage 持久化 + 反向展开迷你卡 +
//       单项目 & 全部项目批量模式 + 确定/疑似双档独立全选 + 移入隔离区 + 一键恢复 +
//       彻底删除二次确认 + 可选自动移入隔离区（默认关闭，仅限 safe）+ 右键菜单隐藏/唤回。

window.__ModuleLoader__.load({
  id: 'dsh-sweep-orb',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const STORAGE_KEY = 'dsh-sweep:ui:v1'
    const ALL_MODE = '__ALL__'
    const KEY_SEP = '\0'
    const ORB_SIZE = 42
    const EDGE_MARGIN = 14
    const POPOVER_W = 392
    const POPOVER_MAX_H = 510
    const DRAG_THRESHOLD = 5

    const STYLES = [
      '.dswp-root { pointer-events: none; position: fixed; inset: 0; z-index: 1200; font-family: inherit; }',
      '.dswp-orb {',
      '  pointer-events: auto; position: fixed; width: 42px; height: 42px; border-radius: 999px;',
      '  display: flex; align-items: center; justify-content: center; padding: 0; cursor: grab;',
      '  background: var(--dsw-alias-bg-overlay, rgba(24, 24, 27, 0.92));',
      '  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.35));',
      '  color: var(--dsw-alias-label-primary, #f4f4f5);',
      '  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28), 0 1px 3px rgba(0, 0, 0, 0.18);',
      '  backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);',
      '  user-select: none; touch-action: none;',
      '  transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease, left 0.18s ease, right 0.18s ease;',
      '}',
      '.dswp-orb:hover { transform: scale(1.06); border-color: var(--dsw-alias-brand-primary, #0ea5e9); }',
      '.dswp-orb.dswp-dragging { cursor: grabbing; transform: scale(1.08); transition: none; }',
      '.dswp-orb.dswp-has-safe { border-color: var(--dsw-alias-state-success-primary, #10b981); }',
      '.dswp-orb.dswp-open { border-color: var(--dsw-alias-brand-primary, #0ea5e9); box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.28), 0 10px 26px rgba(0, 0, 0, 0.32); }',
      '.dswp-badge {',
      '  position: absolute; top: -4px; right: -4px; min-width: 17px; height: 17px; padding: 0 4px;',
      '  border-radius: 999px; font-size: 10px; font-weight: 700; line-height: 17px; text-align: center;',
      '  color: #ffffff; background: var(--dsw-alias-state-success-primary, #10b981);',
      '  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3); pointer-events: none;',
      '}',
      '.dswp-badge.dswp-badge-warn { background: var(--dsw-alias-state-warn-primary, #f59e0b); min-width: 10px; width: 10px; height: 10px; padding: 0; top: 1px; right: 1px; }',
      '.dswp-auto-dot {',
      '  position: absolute; bottom: 0; left: 0; width: 10px; height: 10px; border-radius: 999px;',
      '  background: var(--dsw-alias-brand-primary, #0ea5e9); border: 2px solid var(--dsw-alias-bg-overlay, #18181b); pointer-events: none;',
      '}',
      '.dswp-edge-tab {',
      '  pointer-events: auto; position: fixed; width: 10px; height: 42px; padding: 0; border: 0;',
      '  background: var(--dsw-alias-brand-primary, #0ea5e9); opacity: 0.38; cursor: pointer;',
      '  transition: opacity 0.15s ease, width 0.15s ease; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);',
      '}',
      '.dswp-edge-tab:hover { opacity: 0.92; width: 15px; }',
      '.dswp-edge-tab.left { left: 0; border-radius: 0 8px 8px 0; }',
      '.dswp-edge-tab.right { right: 0; border-radius: 8px 0 0 8px; }',
      '.dswp-panel {',
      '  pointer-events: auto; position: fixed; z-index: 1210; width: 392px; max-width: calc(100vw - 24px);',
      '  max-height: min(510px, calc(100vh - 28px)); display: flex; flex-direction: column;',
      '  border-radius: 14px; overflow: hidden;',
      '  background: var(--dsw-alias-bg-overlay, #18181b);',
      '  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.28));',
      '  color: var(--dsw-alias-label-primary, #f4f4f5);',
      '  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.36), 0 2px 8px rgba(0, 0, 0, 0.18);',
      '  backdrop-filter: blur(16px); -webkit-backdrop-filter: blur(16px);',
      '  font-size: 12px; line-height: 1.45;',
      '}',
      '.dswp-header {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px;',
      '  padding: 10px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.18));',
      '  background: var(--dsw-alias-bg-layer-1, rgba(255, 255, 255, 0.02));',
      '}',
      '.dswp-title { display: flex; align-items: center; gap: 7px; font-weight: 600; font-size: 13px; }',
      '.dswp-icon-btn {',
      '  width: 26px; height: 26px; border-radius: 7px; border: 1px solid transparent; padding: 0;',
      '  display: inline-flex; align-items: center; justify-content: center; cursor: pointer;',
      '  background: transparent; color: var(--dsw-alias-label-secondary, #a1a1aa);',
      '}',
      '.dswp-icon-btn:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(148, 163, 184, 0.14)); color: var(--dsw-alias-label-primary, #f4f4f5); }',
      '.dswp-ws-bar {',
      '  display: flex; align-items: center; gap: 6px; padding: 8px 12px;',
      '  border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.14));',
      '}',
      '.dswp-select, .dswp-input {',
      '  flex: 1; min-width: 0; height: 28px; padding: 0 8px; border-radius: 7px; font-size: 12px;',
      '  background: var(--dsw-alias-bg-layer-2, rgba(148, 163, 184, 0.1));',
      '  border: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.22));',
      '  color: var(--dsw-alias-label-primary, #f4f4f5); outline: none;',
      '}',
      '.dswp-select:focus, .dswp-input:focus { border-color: var(--dsw-alias-brand-primary, #0ea5e9); }',
      '.dswp-tabs { display: flex; gap: 4px; padding: 6px 12px 0; border-bottom: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.14)); }',
      '.dswp-tab {',
      '  padding: 5px 10px 7px; border: 0; border-bottom: 2px solid transparent; background: transparent;',
      '  color: var(--dsw-alias-label-secondary, #a1a1aa); font-size: 12px; font-weight: 500; cursor: pointer;',
      '}',
      '.dswp-tab:hover { color: var(--dsw-alias-label-primary, #f4f4f5); }',
      '.dswp-tab.active { color: var(--dsw-alias-brand-primary, #0ea5e9); border-bottom-color: var(--dsw-alias-brand-primary, #0ea5e9); font-weight: 600; }',
      '.dswp-body { flex: 1; overflow-y: auto; padding: 8px 12px; min-height: 130px; }',
      '.dswp-notice {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px;',
      '  margin-bottom: 8px; padding: 7px 10px; border-radius: 8px; font-size: 11.5px;',
      '  background: var(--dsw-alias-bg-layer-2, rgba(16, 185, 129, 0.12));',
      '  border: 1px solid var(--dsw-alias-border-l1, rgba(16, 185, 129, 0.28));',
      '}',
      '.dswp-notice.err { border-color: var(--dsw-alias-state-error-primary, #ef4444); color: var(--dsw-alias-state-error-primary, #ef4444); }',
      '.dswp-toolbar {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;',
      '  padding: 4px 2px 8px; border-bottom: 1px dashed var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.16)); margin-bottom: 6px;',
      '}',
      '.dswp-section-hd {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px;',
      '  margin: 8px 0 4px; font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary, #a1a1aa);',
      '}',
      '.dswp-section-hd:first-child { margin-top: 2px; }',
      '.dswp-proj-card {',
      '  margin-bottom: 8px; border-radius: 10px; overflow: hidden;',
      '  border: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.18));',
      '  background: var(--dsw-alias-bg-layer-1, rgba(148, 163, 184, 0.04));',
      '}',
      '.dswp-proj-hd {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 6px;',
      '  padding: 7px 9px; cursor: pointer; background: var(--dsw-alias-bg-layer-2, rgba(148, 163, 184, 0.06));',
      '}',
      '.dswp-proj-hd:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(148, 163, 184, 0.12)); }',
      '.dswp-proj-name { font-weight: 600; font-size: 12px; display: flex; align-items: center; gap: 5px; min-width: 0; }',
      '.dswp-proj-body { padding: 4px 6px 6px; }',
      '.dswp-row {',
      '  display: flex; align-items: flex-start; gap: 8px; padding: 5px 7px; border-radius: 7px; cursor: pointer;',
      '  border: 1px solid transparent;',
      '}',
      '.dswp-row:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(148, 163, 184, 0.1)); }',
      '.dswp-row input[type="checkbox"] { margin-top: 2px; cursor: pointer; accent-color: var(--dsw-alias-brand-primary, #0ea5e9); }',
      '.dswp-row-main { flex: 1; min-width: 0; }',
      '.dswp-row-path { font-size: 11.8px; font-weight: 500; word-break: break-all; color: var(--dsw-alias-label-primary, #f4f4f5); }',
      '.dswp-row-meta { font-size: 10.8px; color: var(--dsw-alias-label-tertiary, #71717a); display: flex; flex-wrap: wrap; gap: 5px; margin-top: 1px; }',
      '.dswp-row-size { font-size: 11px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary, #a1a1aa); white-space: nowrap; }',
      '.dswp-batch {',
      '  padding: 8px 10px; border-radius: 10px; margin-bottom: 8px;',
      '  background: var(--dsw-alias-bg-layer-1, rgba(148, 163, 184, 0.06));',
      '  border: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.18));',
      '}',
      '.dswp-batch-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
      '.dswp-batch-id { font-size: 11.5px; font-weight: 600; font-variant-numeric: tabular-nums; }',
      '.dswp-batch-meta { font-size: 11px; color: var(--dsw-alias-label-tertiary, #71717a); margin-top: 2px; }',
      '.dswp-batch-actions { display: flex; align-items: center; gap: 6px; margin-top: 7px; flex-wrap: wrap; }',
      '.dswp-batch-files { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.2)); font-size: 11px; color: var(--dsw-alias-label-secondary, #a1a1aa); max-height: 110px; overflow-y: auto; }',
      '.dswp-confirm-box {',
      '  margin-top: 8px; padding: 8px 10px; border-radius: 8px; font-size: 11.5px;',
      '  background: rgba(239, 68, 68, 0.1); border: 1px solid rgba(239, 68, 68, 0.42);',
      '  color: var(--dsw-alias-label-primary, #f4f4f5);',
      '}',
      '.dswp-confirm-actions { display: flex; justify-content: flex-end; gap: 6px; margin-top: 7px; }',
      '.dswp-card {',
      '  padding: 10px 12px; border-radius: 10px; margin-bottom: 9px;',
      '  background: var(--dsw-alias-bg-layer-1, rgba(148, 163, 184, 0.06));',
      '  border: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.18));',
      '}',
      '.dswp-switch-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; }',
      '.dswp-switch {',
      '  width: 38px; height: 22px; border-radius: 999px; border: 0; padding: 2px; cursor: pointer;',
      '  background: var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.45)); position: relative; transition: background 0.15s ease; flex-shrink: 0;',
      '}',
      '.dswp-switch.on { background: var(--dsw-alias-state-success-primary, #10b981); }',
      '.dswp-switch-knob {',
      '  display: block; width: 18px; height: 18px; border-radius: 999px; background: #ffffff;',
      '  transition: transform 0.15s ease; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);',
      '}',
      '.dswp-switch.on .dswp-switch-knob { transform: translateX(16px); }',
      '.dswp-pill {',
      '  display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 10px; font-weight: 600;',
      '  background: rgba(16, 185, 129, 0.14); color: var(--dsw-alias-state-success-primary, #10b981);',
      '}',
      '.dswp-footer {',
      '  display: flex; align-items: center; justify-content: space-between; gap: 8px;',
      '  padding: 9px 12px; border-top: 1px solid var(--dsw-alias-border-l1, rgba(148, 163, 184, 0.18));',
      '  background: var(--dsw-alias-bg-layer-1, rgba(255, 255, 255, 0.02));',
      '}',
      '.dswp-btn {',
      '  height: 28px; padding: 0 11px; border-radius: 7px; font-size: 12px; font-weight: 500; cursor: pointer;',
      '  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.28));',
      '  background: var(--dsw-alias-bg-layer-2, rgba(148, 163, 184, 0.12));',
      '  color: var(--dsw-alias-label-primary, #f4f4f5); white-space: nowrap;',
      '}',
      '.dswp-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover, rgba(148, 163, 184, 0.22)); }',
      '.dswp-btn:disabled { opacity: 0.45; cursor: not-allowed; }',
      '.dswp-btn-sm { height: 24px; padding: 0 8px; font-size: 11px; border-radius: 6px; }',
      '.dswp-btn-primary { background: var(--dsw-alias-brand-primary, #0ea5e9); border-color: transparent; color: #ffffff; }',
      '.dswp-btn-primary:hover:not(:disabled) { filter: brightness(1.08); background: var(--dsw-alias-brand-primary, #0ea5e9); }',
      '.dswp-btn-danger { background: transparent; border-color: rgba(239, 68, 68, 0.45); color: var(--dsw-alias-state-error-primary, #ef4444); }',
      '.dswp-btn-danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.12); }',
      '.dswp-btn-danger-solid { background: var(--dsw-alias-state-error-primary, #ef4444); border-color: transparent; color: #ffffff; }',
      '.dswp-btn-danger-solid:hover:not(:disabled) { filter: brightness(1.06); background: var(--dsw-alias-state-error-primary, #ef4444); }',
      '.dswp-link-btn { border: 0; background: transparent; padding: 0 3px; font-size: 11px; cursor: pointer; color: var(--dsw-alias-brand-primary, #0ea5e9); }',
      '.dswp-link-btn:hover { text-decoration: underline; }',
      '.dswp-empty { text-align: center; padding: 24px 12px; color: var(--dsw-alias-label-tertiary, #71717a); font-size: 12px; }',
      '.dswp-ctx-menu {',
      '  pointer-events: auto; position: fixed; z-index: 1220; min-width: 156px; padding: 5px;',
      '  border-radius: 10px; background: var(--dsw-alias-bg-overlay, #18181b);',
      '  border: 1px solid var(--dsw-alias-border-l2, rgba(148, 163, 184, 0.28));',
      '  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);',
      '}',
      '.dswp-ctx-item {',
      '  width: 100%; text-align: left; border: 0; background: transparent; padding: 6px 10px;',
      '  border-radius: 6px; font-size: 12px; cursor: pointer; color: var(--dsw-alias-label-primary, #f4f4f5);',
      '}',
      '.dswp-ctx-item:hover { background: var(--dsw-alias-interactive-bg-hover, rgba(148, 163, 184, 0.16)); }',
      '.dswp-muted { color: var(--dsw-alias-label-tertiary, #71717a); font-size: 11px; }',
    ].join('\n')

    function formatBytes(bytes) {
      const n = Number(bytes) || 0
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB'
      return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
    }

    function formatTimeShort(iso) {
      if (!iso) return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return String(iso)
      const p = (n) => String(n).padStart(2, '0')
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    function itemKey(projectPath, relPath) {
      return `${projectPath}${KEY_SEP}${relPath}`
    }

    function readViewport(vpProp) {
      if (vpProp && Number.isFinite(vpProp.width) && Number.isFinite(vpProp.height) && vpProp.width > 0 && vpProp.height > 0) {
        return { w: vpProp.width, h: vpProp.height }
      }
      if (typeof window !== 'undefined') {
        return { w: window.innerWidth || 1280, h: window.innerHeight || 720 }
      }
      return { w: 1280, h: 720 }
    }

    function clampY(y, vh) {
      const maxY = Math.max(16, vh - ORB_SIZE - 16)
      return Math.min(maxY, Math.max(16, Number.isFinite(y) ? y : Math.round(vh * 0.72)))
    }

    function loadUiPrefs(vh) {
      const fallback = { edge: 'left', y: clampY(Math.round(vh * 0.78), vh), hidden: false, selectedPath: '' }
      try {
        if (typeof localStorage === 'undefined') return fallback
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return fallback
        const parsed = JSON.parse(raw)
        return {
          edge: parsed?.edge === 'right' ? 'right' : 'left',
          y: clampY(Number(parsed?.y), vh),
          hidden: parsed?.hidden === true,
          selectedPath: typeof parsed?.selectedPath === 'string' ? parsed.selectedPath : '',
        }
      } catch {
        return fallback
      }
    }

    function saveUiPrefs(prefs) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs))
        }
      } catch {
        // ignore quota errors
      }
    }

    function BroomIcon({ size = 20 }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.9,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M18 3l-6.2 8.1' }),
      h('path', { d: 'M9.2 10.2l4.4 3.3' }),
      h('path', { d: 'M9 10.8L4.8 17.3c1.6 1.7 3.8 2.8 6.4 2.7l2.2-6.2z', fill: 'currentColor', fillOpacity: 0.16 }),
      h('path', { d: 'M19 10.5l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z', fill: 'currentColor', stroke: 'none' }),
      )
    }

    function extractWorkspaces(wsSnap) {
      const list = Array.isArray(wsSnap?.items) ? wsSnap.items : []
      const seen = new Set()
      const out = []
      for (const item of list) {
        const p = typeof item?.path === 'string' ? item.path.trim() : ''
        if (!p) continue
        const key = p.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({
          path: p,
          title: (typeof item?.title === 'string' && item.title.trim()) || p.split(/[\\/]/).filter(Boolean).pop() || p,
        })
      }
      return out
    }

    async function apiFetchJson(url, opts) {
      const res = await fetch(url, opts)
      const data = await res.json().catch(() => ({ ok: false, error: '响应解析失败' }))
      return { status: res.status, data }
    }

    function SweepOrbOverlay(props) {
      const useWorkspacesHook = props?.useWorkspaces
      const useViewportHook = props?.useDocumentViewport
      const wsSnap = typeof useWorkspacesHook === 'function' ? useWorkspacesHook((s) => s) : null
      const vpSnap = typeof useViewportHook === 'function' ? useViewportHook() : null
      const workspaces = useMemo(() => extractWorkspaces(wsSnap), [wsSnap])
      const allWsPaths = useMemo(() => workspaces.map((w) => w.path), [workspaces])

      const [viewport, setViewport] = useState(() => readViewport(vpSnap))
      const [prefs, setPrefs] = useState(() => loadUiPrefs(readViewport(vpSnap).h))
      const [open, setOpen] = useState(false)
      const [tab, setTab] = useState('scan') // 'scan' | 'trash' | 'auto'
      const [ctxMenu, setCtxMenu] = useState(null)
      const [dragPos, setDragPos] = useState(null)
      const dragRef = useRef(null)

      const [customPathMode, setCustomPathMode] = useState(false)
      const [customPathDraft, setCustomPathDraft] = useState('')

      const [scanLoading, setScanLoading] = useState(false)
      const [scanProjects, setScanProjects] = useState([]) // [{ path, name, ok, error?, stats, items }]
      const [scanError, setScanError] = useState('')
      const [selected, setSelected] = useState(() => new Set())
      const [collapsedProjects, setCollapsedProjects] = useState(() => new Set())

      const [trashLoading, setTrashLoading] = useState(false)
      const [trashProjects, setTrashProjects] = useState([]) // [{ path, name, totalBatches, totalItems, totalBytes, batches }]
      const [expandedBatch, setExpandedBatch] = useState('')
      const [confirmPurge, setConfirmPurge] = useState(null) // { mode: 'batch'|'all'|'all-projects', path?, batchId?, projectCount?, batchCount?, itemCount, totalBytes }

      const [autoCfg, setAutoCfg] = useState(null)
      const [autoLoading, setAutoLoading] = useState(false)

      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null) // { kind, text, undoBatches?: [{ path, batchId }] }

      const isAllMode = prefs.selectedPath === ALL_MODE
      const activePath = useMemo(() => {
        if (prefs.selectedPath === ALL_MODE) return ALL_MODE
        if (prefs.selectedPath) return prefs.selectedPath
        return workspaces[0]?.path || ''
      }, [prefs.selectedPath, workspaces])

      const updatePrefs = useCallback((patch) => {
        setPrefs((prev) => {
          const next = { ...prev, ...patch }
          saveUiPrefs(next)
          return next
        })
      }, [])

      useEffect(() => {
        const update = () => {
          const next = readViewport(vpSnap)
          setViewport(next)
          setPrefs((prev) => ({ ...prev, y: clampY(prev.y, next.h) }))
        }
        update()
        if (typeof window !== 'undefined') {
          window.addEventListener('resize', update)
          return () => window.removeEventListener('resize', update)
        }
      }, [vpSnap?.width, vpSnap?.height])

      useEffect(() => {
        if (typeof window === 'undefined') return undefined
        const onKey = (e) => {
          if (e.key === 'Escape') {
            if (ctxMenu) setCtxMenu(null)
            else if (confirmPurge) setConfirmPurge(null)
            else if (open) setOpen(false)
            return
          }
          if (e.ctrlKey && e.shiftKey && e.altKey && (e.key === 'k' || e.key === 'K')) {
            e.preventDefault()
            setPrefs((prev) => {
              const next = { ...prev, hidden: false }
              saveUiPrefs(next)
              return next
            })
            setOpen((v) => !v)
          }
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [open, ctxMenu, confirmPurge])

      useEffect(() => {
        if (!ctxMenu || typeof window === 'undefined') return undefined
        const onDown = () => setCtxMenu(null)
        window.addEventListener('pointerdown', onDown)
        return () => window.removeEventListener('pointerdown', onDown)
      }, [ctxMenu])

      const loadAutoConfig = useCallback(async () => {
        setAutoLoading(true)
        try {
          const { data } = await apiFetchJson('/api/sweep/auto')
          if (data?.ok && data.config) setAutoCfg(data.config)
        } catch {
          // ignore
        } finally {
          setAutoLoading(false)
        }
      }, [])

      const runScan = useCallback(async (target = activePath) => {
        if (!target) {
          setScanProjects([])
          setScanError('请先选择或输入一个工作区目录')
          return
        }
        setScanLoading(true)
        setScanError('')
        try {
          if (target === ALL_MODE) {
            if (allWsPaths.length === 0) {
              setScanProjects([])
              setScanError('暂未检测到已打开的工作区')
              return
            }
            const { data } = await apiFetchJson('/api/sweep/scan-all', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ paths: allWsPaths }),
            })
            if (!data?.ok) {
              setScanError(data?.error || '批量扫描失败')
              setScanProjects([])
              return
            }
            const projs = data.projects || []
            setScanProjects(projs)
            const safeSet = new Set()
            for (const p of projs) {
              for (const item of p.items || []) {
                if (item.tier === 'safe') safeSet.add(itemKey(p.path, item.relPath))
              }
            }
            setSelected(safeSet)
          } else {
            const { data } = await apiFetchJson('/api/sweep/scan?path=' + encodeURIComponent(target))
            if (!data?.ok) {
              setScanError(data?.error || '扫描失败')
              setScanProjects([])
              return
            }
            const proj = {
              path: data.workspace,
              name: data.workspace.split(/[\\/]/).filter(Boolean).pop() || data.workspace,
              ok: true,
              stats: data.stats,
              items: data.items || [],
            }
            setScanProjects([proj])
            const safeSet = new Set()
            for (const item of proj.items) {
              if (item.tier === 'safe') safeSet.add(itemKey(proj.path, item.relPath))
            }
            setSelected(safeSet)
          }
        } catch (err) {
          setScanError(err instanceof Error ? err.message : String(err))
        } finally {
          setScanLoading(false)
        }
      }, [activePath, allWsPaths])

      const runListTrash = useCallback(async (target = activePath) => {
        if (!target) {
          setTrashProjects([])
          return
        }
        setTrashLoading(true)
        try {
          if (target === ALL_MODE) {
            if (allWsPaths.length === 0) {
              setTrashProjects([])
              return
            }
            const { data } = await apiFetchJson('/api/sweep/trash-all', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ paths: allWsPaths }),
            })
            if (data?.ok) setTrashProjects(data.projects || [])
          } else {
            const { data } = await apiFetchJson('/api/sweep/trash?path=' + encodeURIComponent(target))
            if (data?.ok) {
              setTrashProjects(data.totalBatches > 0 ? [{
                path: data.workspace,
                name: data.workspace.split(/[\\/]/).filter(Boolean).pop() || data.workspace,
                totalBatches: data.totalBatches,
                totalItems: data.totalItems,
                totalBytes: data.totalBytes,
                batches: data.batches || [],
              }] : [])
            }
          }
        } catch {
          // ignore
        } finally {
          setTrashLoading(false)
        }
      }, [activePath, allWsPaths])

      useEffect(() => {
        loadAutoConfig()
      }, [])

      useEffect(() => {
        if (!activePath) return
        runScan(activePath)
        runListTrash(activePath)
      }, [activePath, allWsPaths.length])

      const handleOpenToggle = useCallback(() => {
        setCtxMenu(null)
        setOpen((prev) => {
          const next = !prev
          if (next) {
            loadAutoConfig()
            if (activePath) {
              runScan(activePath)
              runListTrash(activePath)
            }
          }
          return next
        })
      }, [activePath, loadAutoConfig, runScan, runListTrash])

      const onOrbPointerDown = (e) => {
        if (e.button !== 0) return
        setCtxMenu(null)
        const startX = e.clientX
        const startY = e.clientY
        const originLeft = prefs.edge === 'right' ? (viewport.w - EDGE_MARGIN - ORB_SIZE) : EDGE_MARGIN
        const originTop = clampY(prefs.y, viewport.h)
        dragRef.current = { pointerId: e.pointerId, startX, startY, originLeft, originTop, moved: false }
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ignore */ }
      }

      const onOrbPointerMove = (e) => {
        const st = dragRef.current
        if (!st || st.pointerId !== e.pointerId) return
        const dx = e.clientX - st.startX
        const dy = e.clientY - st.startY
        if (!st.moved && Math.hypot(dx, dy) >= DRAG_THRESHOLD) st.moved = true
        if (st.moved) {
          const nextLeft = Math.min(viewport.w - ORB_SIZE - 8, Math.max(8, st.originLeft + dx))
          const nextTop = clampY(st.originTop + dy, viewport.h)
          setDragPos({ left: nextLeft, top: nextTop })
        }
      }

      const onOrbPointerUp = (e) => {
        const st = dragRef.current
        if (!st || st.pointerId !== e.pointerId) return
        dragRef.current = null
        try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* ignore */ }
        if (st.moved) {
          const finalLeft = dragPos ? dragPos.left : st.originLeft
          const finalTop = dragPos ? dragPos.top : st.originTop
          const nextEdge = (finalLeft + ORB_SIZE / 2) > (viewport.w / 2) ? 'right' : 'left'
          setDragPos(null)
          updatePrefs({ edge: nextEdge, y: clampY(finalTop, viewport.h) })
          return
        }
        setDragPos(null)
        handleOpenToggle()
      }

      const onOrbContextMenu = (e) => {
        e.preventDefault()
        e.stopPropagation()
        const left = Math.min(viewport.w - 168, Math.max(8, e.clientX))
        const top = Math.min(viewport.h - 170, Math.max(8, e.clientY))
        setCtxMenu({ left, top })
      }

      // 统计汇总
      const totals = useMemo(() => {
        const t = { safeCount: 0, suspectCount: 0, totalCount: 0, protectedSkipped: 0, ignoredNoise: 0, trackedSkipped: 0 }
        for (const p of scanProjects) {
          if (!p.ok || !p.stats) continue
          t.safeCount += p.stats.safeCount || 0
          t.suspectCount += p.stats.suspectCount || 0
          t.totalCount += p.stats.totalCount || 0
          t.protectedSkipped += p.stats.protectedSkipped || 0
          t.ignoredNoise += p.stats.ignoredNoise || 0
          t.trackedSkipped += p.stats.trackedSkipped || 0
        }
        return t
      }, [scanProjects])

      const allFlatItems = useMemo(() => {
        const list = []
        for (const p of scanProjects) {
          if (!p.ok) continue
          for (const item of p.items || []) {
            list.push({ projectPath: p.path, item, key: itemKey(p.path, item.relPath) })
          }
        }
        return list
      }, [scanProjects])

      const trashSummary = useMemo(() => {
        let projectCount = 0
        let totalBatches = 0
        let totalItems = 0
        let totalBytes = 0
        for (const p of trashProjects) {
          projectCount += 1
          totalBatches += p.totalBatches || 0
          totalItems += p.totalItems || 0
          totalBytes += p.totalBytes || 0
        }
        return { projectCount, totalBatches, totalItems, totalBytes }
      }, [trashProjects])

      const selectedBytes = useMemo(() => {
        let sum = 0
        for (const entry of allFlatItems) {
          if (selected.has(entry.key)) sum += Number(entry.item.bytes) || 0
        }
        return sum
      }, [allFlatItems, selected])

      const toggleOne = (key) => {
        setSelected((prev) => {
          const next = new Set(prev)
          if (next.has(key)) next.delete(key)
          else next.add(key)
          return next
        })
      }

      const selectEntries = (entries, checked) => {
        setSelected((prev) => {
          const next = new Set(prev)
          for (const entry of entries) {
            if (checked) next.add(entry.key)
            else next.delete(entry.key)
          }
          return next
        })
      }

      const allChecked = (entries) => entries.length > 0 && entries.every((e) => selected.has(e.key))

      const toggleCollapse = (path) => {
        setCollapsedProjects((prev) => {
          const next = new Set(prev)
          if (next.has(path)) next.delete(path)
          else next.add(path)
          return next
        })
      }

      const handleClean = async () => {
        if (selected.size === 0 || busy) return
        const byProject = new Map()
        for (const entry of allFlatItems) {
          if (!selected.has(entry.key)) continue
          const arr = byProject.get(entry.projectPath) || []
          arr.push(entry.item.relPath)
          byProject.set(entry.projectPath, arr)
        }
        const targets = Array.from(byProject.entries()).map(([path, paths]) => ({ path, paths }))
        if (targets.length === 0) return

        setBusy(true)
        setNotice(null)
        try {
          if (targets.length === 1 && !isAllMode) {
            const { data } = await apiFetchJson('/api/sweep/clean', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(targets[0]),
            })
            if (!data?.ok) {
              const first = data?.rejected?.[0]
              const detail = first ? `${first.relPath}（${first.error}）` : ''
              setNotice({ kind: 'err', text: data?.error || (detail ? `移入隔离区失败：${detail}` : '移入隔离区失败') })
              return
            }
            const skipped = Array.isArray(data.rejected) ? data.rejected.length : 0
            setNotice({
              kind: 'ok',
              text: `已移入隔离区 ${data.movedCount} 项（${formatBytes(data.totalBytes)}）`
                + (skipped > 0 ? ` · ${skipped} 项被占用或跳过` : ''),
              undoBatches: [{ path: targets[0].path, batchId: data.batchId }],
            })
          } else {
            const { data } = await apiFetchJson('/api/sweep/clean-all', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ targets }),
            })
            if (!data?.ok) {
              const first = data?.rejected?.[0]
              const detail = first ? `${first.project ? first.project + '/' : ''}${first.relPath}（${first.error}）` : ''
              setNotice({ kind: 'err', text: data?.error || (detail ? `批量移入失败：${detail}` : '批量移入隔离区失败') })
              return
            }
            const undoBatches = (data.results || [])
              .filter((r) => r.ok && r.batchId)
              .map((r) => ({ path: r.path, batchId: r.batchId }))
            const skipped = Number(data.rejectedCount) || 0
            const firstSkip = data.rejected?.[0]
            setNotice({
              kind: 'ok',
              text: `已从 ${data.movedProjects} 个项目移入 ${data.movedCount} 项（${formatBytes(data.totalBytes)}）`
                + (skipped > 0 ? ` · ${skipped} 项跳过${firstSkip ? `（如 ${firstSkip.project}/${firstSkip.relPath}：${firstSkip.error}）` : ''}` : ''),
              undoBatches,
            })
          }
          await Promise.all([runScan(activePath), runListTrash(activePath)])
        } catch (err) {
          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const handleRestoreBatches = async (batchRefs) => {
        if (!Array.isArray(batchRefs) || batchRefs.length === 0 || busy) return
        setBusy(true)
        setNotice(null)
        let restoredCount = 0
        let restoredBytes = 0
        let conflicts = 0
        let lastErr = ''
        try {
          for (const ref of batchRefs) {
            const { data } = await apiFetchJson('/api/sweep/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: ref.path, batchId: ref.batchId }),
            })
            if (data?.ok) {
              restoredCount += data.restoredCount || 0
              restoredBytes += data.restoredBytes || 0
              if (Array.isArray(data.conflicts)) conflicts += data.conflicts.length
            } else {
              lastErr = data?.conflicts?.[0]?.error || data?.error || '恢复失败'
            }
          }
          if (restoredCount === 0 && lastErr) {
            setNotice({ kind: 'err', text: lastErr })
          } else {
            const suffix = conflicts > 0 ? `（另有 ${conflicts} 项因原位冲突保留）` : ''
            setNotice({ kind: 'ok', text: `已恢复 ${restoredCount} 项（${formatBytes(restoredBytes)}）${suffix}` })
          }
          setConfirmPurge(null)
          await Promise.all([runScan(activePath), runListTrash(activePath)])
        } catch (err) {
          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const handleConfirmPurge = async () => {
        if (!confirmPurge || busy) return
        setBusy(true)
        setNotice(null)
        try {
          let resp
          if (confirmPurge.mode === 'all-projects') {
            resp = await apiFetchJson('/api/sweep/purge-all', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ paths: trashProjects.map((p) => p.path), confirm: true }),
            })
          } else if (confirmPurge.mode === 'all') {
            resp = await apiFetchJson('/api/sweep/purge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: confirmPurge.path, all: true, confirm: true }),
            })
          } else {
            resp = await apiFetchJson('/api/sweep/purge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: confirmPurge.path, batchId: confirmPurge.batchId, confirm: true }),
            })
          }
          const data = resp.data
          if (!data?.ok) {
            setNotice({ kind: 'err', text: data?.error || '彻底删除失败' })
            return
          }
          setConfirmPurge(null)
          setNotice({ kind: 'ok', text: `已彻底删除 ${data.purgedItems} 项，释放 ${formatBytes(data.freedBytes)}` })
          await runListTrash(activePath)
        } catch (err) {
          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const normPathKey = (p) => String(p || '').trim().replace(/[\\/]+$/, '').toLowerCase()

      const autoWsKeySet = useMemo(() => {
        const s = new Set()
        for (const p of autoCfg?.workspaces || []) s.add(normPathKey(p))
        return s
      }, [autoCfg?.workspaces])

      const autoWsOptions = useMemo(() => {
        const seen = new Set()
        const out = []
        for (const ws of workspaces) {
          const k = normPathKey(ws.path)
          if (!k || seen.has(k)) continue
          seen.add(k)
          out.push({ path: ws.path, title: ws.title })
        }
        for (const saved of autoCfg?.workspaces || []) {
          const k = normPathKey(saved)
          if (!k || seen.has(k)) continue
          seen.add(k)
          out.push({ path: saved, title: saved.split(/[\\/]/).filter(Boolean).pop() || saved })
        }
        return out
      }, [workspaces, autoCfg?.workspaces])

      const handleUpdateAuto = async (patch, messageText) => {
        setBusy(true)
        setNotice(null)
        try {
          const { data } = await apiFetchJson('/api/sweep/auto', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          })
          if (data?.ok && data.config) {
            setAutoCfg(data.config)
            if (messageText) {
              setNotice({ kind: 'ok', text: messageText(data.config) })
            }
          } else {
            setNotice({ kind: 'err', text: data?.error || '保存设置失败' })
          }
        } catch (err) {
          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const toggleAutoWorkspace = (targetPath) => {
        const current = Array.isArray(autoCfg?.workspaces) ? autoCfg.workspaces : []
        const key = normPathKey(targetPath)
        const exists = current.some((p) => normPathKey(p) === key)
        const next = exists
          ? current.filter((p) => normPathKey(p) !== key)
          : [...current, targetPath]
        handleUpdateAuto({ workspaces: next })
      }

      const handleRunAutoNow = async () => {
        const paths = Array.isArray(autoCfg?.workspaces) ? autoCfg.workspaces : []
        if (paths.length === 0 || busy) return
        setBusy(true)
        setNotice(null)
        try {
          const { data } = await apiFetchJson('/api/sweep/auto/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ paths }),
          })
          if (data?.ok) {
            setAutoCfg(data.config)
            const r = data.result || {}
            setNotice({
              kind: 'ok',
              text: r.movedCount > 0
                ? `巡检完成：从 ${r.movedProjects} 个项目移入 ${r.movedCount} 项确定残留（${formatBytes(r.totalBytes)}）`
                : `巡检完成：扫描 ${r.scannedProjects || 0} 个项目，无确定残留`,
              undoBatches: (r.batches || []).map((b) => ({ path: b.workspace, batchId: b.batchId })),
            })
            await Promise.all([runScan(activePath), runListTrash(activePath)])
          } else {
            setNotice({ kind: 'err', text: data?.error || '巡检失败' })
          }
        } catch (err) {
          setNotice({ kind: 'err', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const orbTop = dragPos ? dragPos.top : clampY(prefs.y, viewport.h)
      const orbStyle = dragPos
        ? { left: `${dragPos.left}px`, top: `${orbTop}px` }
        : prefs.edge === 'right'
          ? { right: `${EDGE_MARGIN}px`, top: `${orbTop}px` }
          : { left: `${EDGE_MARGIN}px`, top: `${orbTop}px` }

      const panelWidth = Math.min(POPOVER_W, Math.max(270, viewport.w - 24))
      const maxPanelH = Math.min(POPOVER_MAX_H, viewport.h - 28)
      const panelTop = Math.min(
        Math.max(14, viewport.h - maxPanelH - 14),
        Math.max(14, orbTop + ORB_SIZE / 2 > viewport.h / 2 ? orbTop + ORB_SIZE - maxPanelH : orbTop),
      )
      const panelStyle = prefs.edge === 'right'
        ? { right: `${EDGE_MARGIN + ORB_SIZE + 10}px`, top: `${panelTop}px`, width: `${panelWidth}px` }
        : { left: `${EDGE_MARGIN + ORB_SIZE + 10}px`, top: `${panelTop}px`, width: `${panelWidth}px` }

      const renderScanRow = (projectPath, item) => {
        const key = itemKey(projectPath, item.relPath)
        return h('label', { key, className: 'dswp-row' },
          h('input', {
            type: 'checkbox',
            checked: selected.has(key),
            onChange: () => toggleOne(key),
          }),
          h('div', { className: 'dswp-row-main' },
            h('div', { className: 'dswp-row-path', title: item.relPath }, item.relPath + (item.isDir ? '/' : '')),
            h('div', { className: 'dswp-row-meta' },
              h('span', null, item.reason),
              item.isDir ? h('span', null, `${item.fileCount || 0} 个文件`) : null,
              item.untracked ? h('span', null, '未跟踪') : null,
            ),
          ),
          h('div', { className: 'dswp-row-size' }, formatBytes(item.bytes)),
        )
      }

      const renderSingleProjectScan = (proj) => {
        const safeEntries = (proj.items || []).filter((x) => x.tier === 'safe').map((item) => ({ key: itemKey(proj.path, item.relPath), item }))
        const suspectEntries = (proj.items || []).filter((x) => x.tier !== 'safe').map((item) => ({ key: itemKey(proj.path, item.relPath), item }))
        return h(React.Fragment, null,
          h('div', { className: 'dswp-section-hd' },
            h('span', null, `🟢 确定缓存 / 残留 (${safeEntries.length})`),
            safeEntries.length > 0 && h('button', {
              type: 'button',
              className: 'dswp-link-btn',
              onClick: () => selectEntries(safeEntries, !allChecked(safeEntries)),
            }, allChecked(safeEntries) ? '清空' : '全选'),
          ),
          safeEntries.length === 0
            ? h('div', { className: 'dswp-muted', style: { padding: '4px 8px' } }, '无确定缓存残留')
            : safeEntries.map((e) => renderScanRow(proj.path, e.item)),

          suspectEntries.length > 0 && h(React.Fragment, null,
            h('div', { className: 'dswp-section-hd', style: { marginTop: '10px' } },
              h('span', null, `🟡 疑似临时物 / 未跟踪 (${suspectEntries.length}，默认不选)`),
              h('button', {
                type: 'button',
                className: 'dswp-link-btn',
                onClick: () => selectEntries(suspectEntries, !allChecked(suspectEntries)),
              }, allChecked(suspectEntries) ? '清空' : '全选'),
            ),
            suspectEntries.map((e) => renderScanRow(proj.path, e.item)),
          ),
        )
      }

      const renderAllProjectsScan = () => {
        const safeAll = allFlatItems.filter((e) => e.item.tier === 'safe')
        const suspectAll = allFlatItems.filter((e) => e.item.tier !== 'safe')
        const dirtyProjects = scanProjects.filter((p) => p.ok && (p.items || []).length > 0)
        const cleanProjects = scanProjects.filter((p) => p.ok && (p.items || []).length === 0)
        const failedProjects = scanProjects.filter((p) => !p.ok)

        return h(React.Fragment, null,
          h('div', { className: 'dswp-toolbar' },
            h('span', { className: 'dswp-muted' }, `已扫 ${scanProjects.length} 个项目 · ${dirtyProjects.length} 个有残留`),
            h('div', { style: { display: 'flex', gap: '8px' } },
              safeAll.length > 0 && h('button', {
                type: 'button',
                className: 'dswp-link-btn',
                onClick: () => selectEntries(safeAll, !allChecked(safeAll)),
              }, allChecked(safeAll) ? '清空确定' : `确定全选(${safeAll.length})`),
              suspectAll.length > 0 && h('button', {
                type: 'button',
                className: 'dswp-link-btn',
                onClick: () => selectEntries(suspectAll, !allChecked(suspectAll)),
              }, allChecked(suspectAll) ? '清空疑似' : `疑似全选(${suspectAll.length})`),
            ),
          ),
          dirtyProjects.map((proj) => {
            const isCollapsed = collapsedProjects.has(proj.path)
            const pEntries = (proj.items || []).map((item) => ({ key: itemKey(proj.path, item.relPath), item }))
            const pSafe = pEntries.filter((e) => e.item.tier === 'safe')
            const pSuspect = pEntries.filter((e) => e.item.tier !== 'safe')
            return h('div', { key: proj.path, className: 'dswp-proj-card' },
              h('div', { className: 'dswp-proj-hd', onClick: () => toggleCollapse(proj.path) },
                h('div', { className: 'dswp-proj-name', title: proj.path },
                  h('span', { style: { fontSize: '10px', opacity: 0.7 } }, isCollapsed ? '▸' : '▾'),
                  h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, proj.name),
                  pSafe.length > 0 && h('span', { className: 'dswp-muted' }, `🟢${pSafe.length}`),
                  pSuspect.length > 0 && h('span', { className: 'dswp-muted' }, `🟡${pSuspect.length}`),
                ),
                h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' }, onClick: (ev) => ev.stopPropagation() },
                  h('button', {
                    type: 'button',
                    className: 'dswp-link-btn',
                    onClick: () => selectEntries(pEntries, !allChecked(pEntries)),
                  }, allChecked(pEntries) ? '清空' : '全选'),
                  h('span', { className: 'dswp-row-size' }, formatBytes(proj.stats?.totalBytes || 0)),
                ),
              ),
              !isCollapsed && h('div', { className: 'dswp-proj-body' },
                pSafe.map((e) => renderScanRow(proj.path, e.item)),
                pSuspect.map((e) => renderScanRow(proj.path, e.item)),
              ),
            )
          }),
          cleanProjects.length > 0 && h('div', { className: 'dswp-muted', style: { padding: '4px 4px 0' } },
            `✨ 另有 ${cleanProjects.length} 个项目很干净：${cleanProjects.map((p) => p.name).slice(0, 6).join('、')}${cleanProjects.length > 6 ? ' 等' : ''}`,
          ),
          failedProjects.length > 0 && h('div', { className: 'dswp-muted', style: { padding: '4px 4px 0', color: 'var(--dsw-alias-state-warn-primary, #f59e0b)' } },
            `⚠ ${failedProjects.length} 个目录无法扫描：${failedProjects.map((p) => p.name).join('、')}`,
          ),
        )
      }

      const renderBatchCard = (projPath, batch) => {
        const expKey = `${projPath}${KEY_SEP}${batch.batchId}`
        const isExpanded = expandedBatch === expKey
        const isConfirmingThis = confirmPurge?.mode === 'batch' && confirmPurge.path === projPath && confirmPurge.batchId === batch.batchId
        return h('div', { key: expKey, className: 'dswp-batch' },
          h('div', { className: 'dswp-batch-top' },
            h('div', { className: 'dswp-batch-id' }, batch.batchId),
            h('div', { className: 'dswp-row-size' }, formatBytes(batch.totalBytes)),
          ),
          h('div', { className: 'dswp-batch-meta' },
            `${formatTimeShort(batch.createdAt)} · ${batch.itemCount} 项`,
            ' · ',
            h('button', {
              type: 'button',
              className: 'dswp-link-btn',
              onClick: () => setExpandedBatch(isExpanded ? '' : expKey),
            }, isExpanded ? '收起明细' : '查看明细'),
          ),
          isExpanded && h('div', { className: 'dswp-batch-files' },
            batch.items.map((it) => h('div', { key: it.relPath, style: { display: 'flex', justifyContent: 'space-between', gap: '8px', padding: '2px 0' } },
              h('span', { style: { wordBreak: 'break-all' } }, it.relPath + (it.isDir ? '/' : '')),
              h('span', { style: { whiteSpace: 'nowrap' } }, formatBytes(it.bytes)),
            )),
          ),
          h('div', { className: 'dswp-batch-actions' },
            h('button', {
              type: 'button',
              className: 'dswp-btn dswp-btn-sm',
              disabled: busy,
              onClick: () => handleRestoreBatches([{ path: projPath, batchId: batch.batchId }]),
            }, '恢复到原位'),
            h('button', {
              type: 'button',
              className: 'dswp-btn dswp-btn-sm dswp-btn-danger',
              disabled: busy,
              onClick: () => setConfirmPurge({
                mode: 'batch',
                path: projPath,
                batchId: batch.batchId,
                itemCount: batch.itemCount,
                totalBytes: batch.totalBytes,
              }),
            }, '彻底删除…'),
          ),
          isConfirmingThis && h('div', { className: 'dswp-confirm-box' },
            h('div', null, `确定彻底删除此批次的 ${batch.itemCount} 项（${formatBytes(batch.totalBytes)}）？彻底删除后无法恢复。`),
            h('div', { className: 'dswp-confirm-actions' },
              h('button', { type: 'button', className: 'dswp-btn dswp-btn-sm', disabled: busy, onClick: () => setConfirmPurge(null) }, '取消'),
              h('button', { type: 'button', className: 'dswp-btn dswp-btn-sm dswp-btn-danger-solid', disabled: busy, onClick: handleConfirmPurge }, '确认彻底删除'),
            ),
          ),
        )
      }

      const noiseTotal = totals.ignoredNoise + totals.trackedSkipped

      return h('div', { className: 'dswp-root' },
        prefs.hidden && !open && h('button', {
          type: 'button',
          className: 'dswp-edge-tab ' + prefs.edge,
          style: { top: `${orbTop}px` },
          title: '恢复临时文件清理悬浮球（Ctrl+Shift+Alt+K）',
          'aria-label': '恢复临时文件清理悬浮球',
          onClick: () => updatePrefs({ hidden: false }),
        }),

        !prefs.hidden && h('button', {
          type: 'button',
          className: 'dswp-orb'
            + (dragPos ? ' dswp-dragging' : '')
            + (totals.safeCount > 0 ? ' dswp-has-safe' : '')
            + (open ? ' dswp-open' : ''),
          style: orbStyle,
          title: (autoCfg?.autoQuarantine ? '【自动护航中】' : '')
            + (totals.safeCount > 0
              ? `临时文件清理：发现 ${totals.safeCount} 项确定残留（拖动移动，右键菜单）`
              : '临时文件清理（点击打开，拖动移动，右键菜单）'),
          'aria-label': '临时文件清理',
          onPointerDown: onOrbPointerDown,
          onPointerMove: onOrbPointerMove,
          onPointerUp: onOrbPointerUp,
          onPointerCancel: onOrbPointerUp,
          onContextMenu: onOrbContextMenu,
        },
        h(BroomIcon, { size: 20 }),
        totals.safeCount > 0
          ? h('span', { className: 'dswp-badge' }, totals.safeCount > 99 ? '99+' : String(totals.safeCount))
          : totals.suspectCount > 0
            ? h('span', { className: 'dswp-badge dswp-badge-warn', title: `${totals.suspectCount} 项疑似临时文件` })
            : null,
        autoCfg?.autoQuarantine && h('span', { className: 'dswp-auto-dot', title: '自动移入隔离区已开启' }),
        ),

        ctxMenu && h('div', {
          className: 'dswp-ctx-menu',
          style: { left: `${ctxMenu.left}px`, top: `${ctxMenu.top}px` },
          onPointerDown: (e) => e.stopPropagation(),
        },
        h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); setOpen(true); setTab('scan'); runScan(activePath) },
        }, '立即重新扫描'),
        workspaces.length > 1 && h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); setOpen(true); setTab('scan'); updatePrefs({ selectedPath: ALL_MODE }) },
        }, `扫描全部项目 (${workspaces.length})`),
        h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); setOpen(true); setTab('trash'); runListTrash(activePath) },
        }, `打开隔离区${trashSummary.totalItems > 0 ? ` (${trashSummary.totalItems})` : ''}`),
        h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); setOpen(true); setTab('auto'); loadAutoConfig() },
        }, autoCfg?.autoQuarantine ? '自动护航设置（开）' : '自动护航设置（关）'),
        h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); updatePrefs({ edge: prefs.edge === 'right' ? 'left' : 'right' }) },
        }, prefs.edge === 'right' ? '停靠到左侧' : '停靠到右侧'),
        h('button', {
          type: 'button',
          className: 'dswp-ctx-item',
          onClick: () => { setCtxMenu(null); setOpen(false); updatePrefs({ hidden: true }) },
        }, '隐藏悬浮球（保留边缘条）'),
        ),

        open && h('div', { className: 'dswp-panel', style: panelStyle },
          h('div', { className: 'dswp-header' },
            h('div', { className: 'dswp-title' },
              h(BroomIcon, { size: 17 }),
              h('span', null, '临时文件清理'),
              autoCfg?.autoQuarantine && h('span', { className: 'dswp-pill' }, '自动护航'),
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: '4px' } },
              h('button', {
                type: 'button',
                className: 'dswp-icon-btn',
                title: '刷新扫描',
                disabled: scanLoading || trashLoading,
                onClick: () => { runScan(activePath); runListTrash(activePath); loadAutoConfig() },
              }, '↻'),
              h('button', {
                type: 'button',
                className: 'dswp-icon-btn',
                title: '关闭（Esc）',
                onClick: () => { setConfirmPurge(null); setOpen(false) },
              }, '×'),
            ),
          ),

          h('div', { className: 'dswp-ws-bar' },
            !customPathMode
              ? h('select', {
                className: 'dswp-select',
                value: activePath,
                onChange: (e) => {
                  setNotice(null)
                  setConfirmPurge(null)
                  updatePrefs({ selectedPath: e.target.value })
                },
              },
              workspaces.length > 0 && h('option', { value: ALL_MODE }, `🌐 全部项目 (${workspaces.length})`),
              workspaces.length === 0 && !activePath && h('option', { value: '' }, '未检测到工作区，点右侧输入'),
              ...workspaces.map((ws) => h('option', { key: ws.path, value: ws.path, title: ws.path }, `${ws.title} — ${ws.path}`)),
              activePath && activePath !== ALL_MODE && !workspaces.some((ws) => ws.path === activePath) && h('option', { value: activePath }, activePath),
              )
              : h('input', {
                className: 'dswp-input',
                placeholder: '输入工作区绝对路径，回车扫描',
                value: customPathDraft,
                onChange: (e) => setCustomPathDraft(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && customPathDraft.trim()) {
                    setCustomPathMode(false)
                    setNotice(null)
                    updatePrefs({ selectedPath: customPathDraft.trim() })
                  }
                },
              }),
            h('button', {
              type: 'button',
              className: 'dswp-btn dswp-btn-sm',
              onClick: () => {
                if (!customPathMode) {
                  setCustomPathDraft(activePath === ALL_MODE ? '' : activePath)
                  setCustomPathMode(true)
                } else if (customPathDraft.trim()) {
                  setCustomPathMode(false)
                  setNotice(null)
                  updatePrefs({ selectedPath: customPathDraft.trim() })
                } else {
                  setCustomPathMode(false)
                }
              },
            }, customPathMode ? '确定' : '路径'),
          ),

          h('div', { className: 'dswp-tabs' },
            h('button', {
              type: 'button',
              className: 'dswp-tab' + (tab === 'scan' ? ' active' : ''),
              onClick: () => { setConfirmPurge(null); setTab('scan') },
            }, `待清理 (${totals.totalCount})`),
            h('button', {
              type: 'button',
              className: 'dswp-tab' + (tab === 'trash' ? ' active' : ''),
              onClick: () => { setTab('trash'); runListTrash(activePath) },
            }, `隔离区 (${trashSummary.totalItems})`),
            h('button', {
              type: 'button',
              className: 'dswp-tab' + (tab === 'auto' ? ' active' : ''),
              onClick: () => { setConfirmPurge(null); setTab('auto'); loadAutoConfig() },
            }, autoCfg?.autoQuarantine ? '自动 ●' : '自动'),
          ),

          h('div', { className: 'dswp-body' },
            notice && h('div', { className: 'dswp-notice' + (notice.kind === 'err' ? ' err' : '') },
              h('span', null, notice.text),
              notice.undoBatches && notice.undoBatches.length > 0 && h('button', {
                type: 'button',
                className: 'dswp-link-btn',
                disabled: busy,
                onClick: () => handleRestoreBatches(notice.undoBatches),
              }, notice.undoBatches.length > 1 ? '全部撤销' : '撤销'),
            ),

            tab === 'scan' && h(React.Fragment, null,
              scanError && h('div', { className: 'dswp-notice err' }, scanError),
              scanLoading && h('div', { className: 'dswp-empty' }, isAllMode ? `正在只读扫描全部 ${allWsPaths.length} 个项目…` : '正在只读扫描工作区…'),
              !scanLoading && !scanError && scanProjects.length > 0 && totals.totalCount === 0 && h('div', { className: 'dswp-empty' },
                isAllMode ? `已扫描 ${scanProjects.length} 个项目，全部都很干净。` : '很干净，未发现多余临时或缓存文件。',
                (totals.protectedSkipped > 0 || noiseTotal > 0) && h('div', { className: 'dswp-muted', style: { marginTop: '6px' } },
                  `🔒 保护 ${totals.protectedSkipped} 项 · 已降噪忽略 ${noiseTotal} 项`,
                ),
              ),
              !scanLoading && !scanError && totals.totalCount > 0 && h(React.Fragment, null,
                isAllMode ? renderAllProjectsScan() : renderSingleProjectScan(scanProjects[0]),
                (totals.protectedSkipped > 0 || noiseTotal > 0) && h('div', { className: 'dswp-muted', style: { marginTop: '10px', padding: '0 4px' } },
                  `🔒 保护 ${totals.protectedSkipped} 项核心/敏感`
                  + (noiseTotal > 0 ? ` · 已降噪忽略 ${noiseTotal} 项归档/夹具/侧车/已跟踪` : ''),
                ),
              ),
            ),

            tab === 'trash' && h(React.Fragment, null,
              trashLoading && h('div', { className: 'dswp-empty' }, '正在读取隔离区…'),
              !trashLoading && trashProjects.length === 0 && h('div', { className: 'dswp-empty' },
                '隔离区为空。移入隔离区的文件暂存在各项目 .dsh-sweep/trash/，随时可一键恢复或二次确认彻底删除。',
              ),
              !trashLoading && trashProjects.map((proj) => h('div', { key: proj.path, style: { marginBottom: '10px' } },
                isAllMode && h('div', { className: 'dswp-section-hd' },
                  h('span', { title: proj.path }, `📁 ${proj.name} (${proj.totalItems} 项)`),
                  h('span', { className: 'dswp-row-size' }, formatBytes(proj.totalBytes)),
                ),
                proj.batches.map((batch) => renderBatchCard(proj.path, batch)),
              )),
              (confirmPurge?.mode === 'all' || confirmPurge?.mode === 'all-projects') && h('div', { className: 'dswp-confirm-box' },
                h('div', null, confirmPurge.mode === 'all-projects'
                  ? `确定清空全部 ${confirmPurge.projectCount} 个项目的隔离区（${confirmPurge.batchCount} 个批次 · ${confirmPurge.itemCount} 项 · ${formatBytes(confirmPurge.totalBytes)}）？彻底删除后无法恢复。`
                  : `确定清空当前项目隔离区（${confirmPurge.batchCount} 个批次 · ${confirmPurge.itemCount} 项 · ${formatBytes(confirmPurge.totalBytes)}）？彻底删除后无法恢复。`),
                h('div', { className: 'dswp-confirm-actions' },
                  h('button', { type: 'button', className: 'dswp-btn dswp-btn-sm', disabled: busy, onClick: () => setConfirmPurge(null) }, '取消'),
                  h('button', { type: 'button', className: 'dswp-btn dswp-btn-sm dswp-btn-danger-solid', disabled: busy, onClick: handleConfirmPurge }, '确认彻底删除'),
                ),
              ),
            ),

            tab === 'auto' && h(React.Fragment, null,
              autoLoading && !autoCfg && h('div', { className: 'dswp-empty' }, '正在读取自动护航设置…'),
              autoCfg && h(React.Fragment, null,
                h('div', { className: 'dswp-card' },
                  h('div', { className: 'dswp-switch-row' },
                    h('div', null,
                      h('div', { style: { fontWeight: 600, fontSize: '12.5px' } }, '自动将确定残留移入隔离区'),
                      h('div', { className: 'dswp-muted', style: { marginTop: '2px' } }, '仅限 🟢 确定缓存 · 绝不碰疑似项 · 绝不彻底删除'),
                    ),
                    h('button', {
                      type: 'button',
                      role: 'switch',
                      'aria-checked': autoCfg.autoQuarantine,
                      className: 'dswp-switch' + (autoCfg.autoQuarantine ? ' on' : ''),
                      disabled: busy,
                      onClick: () => handleUpdateAuto(
                        { autoQuarantine: !autoCfg.autoQuarantine },
                        (cfg) => cfg.autoQuarantine
                          ? (cfg.workspaces.length > 0
                            ? `已开启自动移入隔离区（每 ${cfg.intervalMinutes} 分钟 · ${cfg.workspaces.length} 个工作区）`
                            : '已开启自动移入隔离区，请在下方勾选要巡检的工作区')
                          : '已关闭自动移入隔离区',
                      ),
                    }, h('span', { className: 'dswp-switch-knob' })),
                  ),
                ),

                h('div', { className: 'dswp-card' },
                  h('div', { className: 'dswp-switch-row', style: { marginBottom: '8px' } },
                    h('span', { style: { fontWeight: 500 } }, '巡检间隔'),
                    h('select', {
                      className: 'dswp-select',
                      style: { maxWidth: '130px' },
                      value: String(autoCfg.intervalMinutes),
                      disabled: busy,
                      onChange: (e) => handleUpdateAuto(
                        { intervalMinutes: Number(e.target.value) },
                        (cfg) => `已更新巡检间隔：每 ${cfg.intervalMinutes} 分钟`,
                      ),
                    },
                    h('option', { value: '15' }, '每 15 分钟'),
                    h('option', { value: '30' }, '每 30 分钟'),
                    h('option', { value: '60' }, '每 1 小时'),
                    h('option', { value: '180' }, '每 3 小时'),
                    ),
                  ),
                  h('div', { className: 'dswp-section-hd', style: { margin: '4px 0 4px' } },
                    h('span', null, `巡检范围（已选 ${autoCfg.workspaces.length} / ${autoWsOptions.length}）`),
                    autoWsOptions.length > 0 && h('div', { style: { display: 'flex', gap: '8px' } },
                      h('button', {
                        type: 'button',
                        className: 'dswp-link-btn',
                        disabled: busy,
                        onClick: () => handleUpdateAuto({
                          workspaces: autoCfg.workspaces.length === autoWsOptions.length
                            ? []
                            : autoWsOptions.map((o) => o.path),
                        }),
                      }, autoCfg.workspaces.length === autoWsOptions.length ? '清空' : '全选'),
                    ),
                  ),
                  autoWsOptions.length === 0
                    ? h('div', { className: 'dswp-muted' }, '未检测到工作区')
                    : h('div', { style: { maxHeight: '132px', overflowY: 'auto' } },
                      autoWsOptions.map((opt) => h('label', { key: opt.path, className: 'dswp-row', style: { padding: '4px 6px' } },
                        h('input', {
                          type: 'checkbox',
                          checked: autoWsKeySet.has(normPathKey(opt.path)),
                          disabled: busy,
                          onChange: () => toggleAutoWorkspace(opt.path),
                        }),
                        h('div', { className: 'dswp-row-main' },
                          h('div', { className: 'dswp-row-path', title: opt.path, style: { fontSize: '11.5px' } }, opt.title),
                        ),
                      )),
                    ),
                  autoCfg.workspaces.length === 0 && h('div', { className: 'dswp-muted', style: { marginTop: '4px', color: 'var(--dsw-alias-state-warn-primary, #f59e0b)' } },
                    '请至少勾选一个要巡检的工作区',
                  ),
                ),

                h('div', { className: 'dswp-card' },
                  h('div', { style: { fontWeight: 500, marginBottom: '4px' } }, '最近一次自动巡检'),
                  autoCfg.lastAutoRunAt
                    ? h('div', { className: 'dswp-muted' },
                      `${formatTimeShort(autoCfg.lastAutoRunAt)} · 扫描 ${autoCfg.lastAutoResult?.scannedProjects || 0} 个项目 · `
                      + (autoCfg.lastAutoResult?.movedCount > 0
                        ? `移入 ${autoCfg.lastAutoResult.movedCount} 项（${formatBytes(autoCfg.lastAutoResult.totalBytes)}）`
                        : '无确定残留'),
                    )
                    : h('div', { className: 'dswp-muted' }, '尚未执行过自动巡检'),
                  h('div', { style: { marginTop: '8px', display: 'flex', gap: '8px', alignItems: 'center' } },
                    h('button', {
                      type: 'button',
                      className: 'dswp-btn dswp-btn-sm dswp-btn-primary',
                      disabled: busy || autoCfg.workspaces.length === 0,
                      onClick: handleRunAutoNow,
                    }, busy ? '巡检中…' : '立即巡检一次'),
                  ),
                ),
              ),
            ),
          ),

          h('div', { className: 'dswp-footer' },
            tab === 'scan' && h(React.Fragment, null,
              h('span', { className: 'dswp-muted' }, `已选 ${selected.size} 项 · ${formatBytes(selectedBytes)}`),
              h('button', {
                type: 'button',
                className: 'dswp-btn dswp-btn-primary',
                disabled: busy || selected.size === 0,
                onClick: handleClean,
              }, busy ? '处理中…' : (isAllMode ? `批量移入隔离区 (${selected.size})` : `移入隔离区 (${selected.size})`)),
            ),
            tab === 'trash' && h(React.Fragment, null,
              h('span', { className: 'dswp-muted' }, trashSummary.totalBatches > 0 ? `共 ${trashSummary.totalItems} 项 · ${formatBytes(trashSummary.totalBytes)}` : '默认可逆暂存'),
              h('button', {
                type: 'button',
                className: 'dswp-btn dswp-btn-danger',
                disabled: busy || trashSummary.totalBatches === 0,
                onClick: () => setConfirmPurge(isAllMode
                  ? {
                    mode: 'all-projects',
                    projectCount: trashSummary.projectCount,
                    batchCount: trashSummary.totalBatches,
                    itemCount: trashSummary.totalItems,
                    totalBytes: trashSummary.totalBytes,
                  }
                  : {
                    mode: 'all',
                    path: trashProjects[0]?.path || activePath,
                    batchCount: trashSummary.totalBatches,
                    itemCount: trashSummary.totalItems,
                    totalBytes: trashSummary.totalBytes,
                  }),
              }, isAllMode ? '清空全部隔离区…' : '清空隔离区…'),
            ),
            tab === 'auto' && h(React.Fragment, null,
              h('span', { className: 'dswp-muted' }, autoCfg?.autoQuarantine ? `每 ${autoCfg.intervalMinutes} 分钟静默移入隔离区` : '默认关闭，手动可控'),
              h('button', {
                type: 'button',
                className: 'dswp-btn',
                onClick: () => setTab('scan'),
              }, '返回清单'),
            ),
          ),
        ),
      )
    }

    function insertStyles() {
      if (typeof document === 'undefined') return () => {}
      const id = 'dsh-sweep-styles'
      const prev = document.getElementById(id)
      if (prev) prev.remove()
      const el = document.createElement('style')
      el.id = id
      el.textContent = STYLES
      document.head.appendChild(el)
      return () => {
        try { el.remove() } catch { /* ignore */ }
      }
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(insertStyles)
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-sweep-orb',
          order: 1002,
          label: '临时文件清理',
        }, SweepOrbOverlay))
      },
    }
  },
})
