// test/sweep-smoke.mjs — dsh-sweep 完整冒烟与安全围栏测试。
//
// 覆盖：
//   1. 三档识别规则（safe / suspect / protected / sensitive / 路径穿越 / 符号链接）
//   2. 真实临时工作区扫描（含 Microsoft/Windows、msedgedriver、se-metadata.json、__pycache__、*.tmp、tmp_debug.mjs、敏感文件）
//   3. 移入隔离区 + 父子路径去重 + 敏感/保护路径拦截 + manifest 记录
//   4. 隔离区列表 + 一键恢复（含原位冲突拒绝覆盖）
//   5. 彻底删除（未传 confirm:true 必须拒绝；confirm:true 才彻底删除并清掉空目录）
//   6. HTTP 路由注册与端到端调用 + Agent 工具注册与执行
//   7. 客户端模块加载与 shell.overlay 注册检查

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import {
  buildSweepToolSpecs,
  cleanMultipleToQuarantine,
  cleanToQuarantine,
  createAutoScheduler,
  listTrash,
  listTrashMultiple,
  patchAutoConfig,
  purgeTrash,
  purgeTrashMultiple,
  readAutoConfig,
  registerSweepRoutes,
  registerSweepTools,
  restoreBatch,
  runAutoQuarantinePass,
  scanWorkspace,
  scanWorkspaces,
} from '../lib/index.js'
import { validateRelPath } from '../lib/rules.js'

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TEST_BASE = join(PKG_DIR, '.test-tmp-parent')

function makeTempRoot(prefix) {
  mkdirSync(TEST_BASE, { recursive: true })
  return mkdtempSync(join(TEST_BASE, prefix))
}

function makeFixture() {
  const dir = makeTempRoot('dsh-sweep-test-')
  // safe items
  mkdirSync(join(dir, 'Microsoft', 'Windows', 'Caches'), { recursive: true })
  writeFileSync(join(dir, 'Microsoft', 'Windows', 'Caches', 'c.dat'), 'cachedata')
  mkdirSync(join(dir, 'msedgedriver', 'win64'), { recursive: true })
  writeFileSync(join(dir, 'msedgedriver', 'win64', 'msedgedriver.exe'), 'drv')
  writeFileSync(join(dir, 'se-metadata.json'), '{"ok":true}')
  mkdirSync(join(dir, 'src', '__pycache__'), { recursive: true })
  writeFileSync(join(dir, 'src', '__pycache__', 'mod.cpython-312.pyc'), 'pyc')
  writeFileSync(join(dir, 'draft.tmp'), 'temporary')

  // suspect items
  writeFileSync(join(dir, 'tmp_probe.mjs'), 'console.log(1)')
  writeFileSync(join(dir, 'config.json.bak'), '{}')

  // false-positive noise fixtures (must NOT be flagged)
  mkdirSync(join(dir, '_archive', 'old-logs'), { recursive: true })
  writeFileSync(join(dir, '_archive', 'old-logs', 'repair.log'), 'historical')
  writeFileSync(join(dir, '_archive', 'old-logs', 'cfg.yml.bak'), 'backup')
  mkdirSync(join(dir, 'docs', '验收'), { recursive: true })
  writeFileSync(join(dir, 'docs', '变更台账.md'), '# ledger')
  writeFileSync(join(dir, 'docs', '变更台账.md.bak'), '# ledger bak')
  writeFileSync(join(dir, 'docs', '验收', 'demo.json'), '{}')
  writeFileSync(join(dir, 'docs', '验收', 'demo.json.bak'), '{}')
  mkdirSync(join(dir, 'test', 'fixtures'), { recursive: true })
  writeFileSync(join(dir, 'test', 'fixtures', 'sample.tmp'), 'fixture')
  writeFileSync(join(dir, 'test', 'fixtures', 'sample.log'), 'fixture')
  writeFileSync(join(dir, 'src', 'debug_panel.tsx'), 'export function DebugPanel() {}')

  // protected / sensitive items
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(dir, 'node_modules', 'pkg', 'index.js'), '')
  writeFileSync(join(dir, 'src', 'index.js'), 'export const ok = true\n')
  writeFileSync(join(dir, '.env'), 'SECRET=123\n')
  writeFileSync(join(dir, 'npm_recovery_codes.txt'), 'dummy-test-only\n')
  return dir
}

function makeFakeResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers || {}
    },
    end(chunk) {
      this.body += chunk ? String(chunk) : ''
    },
  }
}

function makeFakeRequest(method, url, bodyObj) {
  const payload = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
  const req = Readable.from(payload ? [Buffer.from(payload)] : [])
  req.method = method
  req.url = url
  return req
}

let passed = 0
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1
      console.log(`PASS ${name}`)
    })
}

await test('validateRelPath blocks traversal, absolute, protected, quarantine, and sensitive names', () => {
  assert.equal(validateRelPath('../etc/passwd').ok, false)
  assert.equal(validateRelPath('C:\\Windows\\Temp\\a').ok, false)
  assert.equal(validateRelPath('/etc/hosts').ok, false)
  assert.equal(validateRelPath('.git/config').ok, false)
  assert.equal(validateRelPath('.dsh-sweep/trash/batch1').ok, false)
  assert.equal(validateRelPath('.dsh-alchemy/runs/r1/train.log').ok, false)
  assert.equal(validateRelPath('.dsh-custom/state.json').ok, false)
  assert.equal(validateRelPath('.dsh-alchemy/runs/r1/train.log', { allowDshPluginData: true }).ok, true)
  assert.equal(validateRelPath('.dsh-sweep/trash/batch1', { allowDshPluginData: true }).ok, false)
  assert.equal(validateRelPath('node_modules/a/b.js').ok, false)
  assert.equal(validateRelPath('.env').ok, false)
  assert.equal(validateRelPath('npm_recovery_codes.txt').ok, false)
  assert.equal(validateRelPath('secrets.json').ok, false)
  assert.equal(validateRelPath('msedgedriver').ok, true)
  assert.equal(validateRelPath('Microsoft/Windows').ok, true)
})

const fx = makeFixture()
try {
  await test('scanWorkspace classifies safe/suspect and skips protected/sensitive', () => {
    const res = scanWorkspace(fx, { includeGit: false })
    assert.equal(res.ok, true)
    const safePaths = res.items.filter((x) => x.tier === 'safe').map((x) => x.relPath).sort()
    const suspectPaths = res.items.filter((x) => x.tier === 'suspect').map((x) => x.relPath).sort()

    assert.deepEqual(safePaths, [
      'Microsoft/Windows',
      'draft.tmp',
      'msedgedriver',
      'se-metadata.json',
      'src/__pycache__',
    ])
    assert.deepEqual(suspectPaths, [
      'config.json.bak',
      'tmp_probe.mjs',
    ])
    const allPaths = res.items.map((x) => x.relPath)
    assert.equal(allPaths.includes('.env'), false)
    assert.equal(allPaths.includes('npm_recovery_codes.txt'), false)
    assert.equal(allPaths.includes('src/index.js'), false)
    assert.equal(allPaths.includes('src/debug_panel.tsx'), false)
    assert.equal(allPaths.includes('.git'), false)
    assert.equal(allPaths.includes('node_modules'), false)
    assert.equal(allPaths.some((p) => p.startsWith('_archive/')), false)
    assert.equal(allPaths.some((p) => p.endsWith('变更台账.md.bak') || p.endsWith('demo.json.bak')), false)
    assert.equal(allPaths.some((p) => p.startsWith('test/fixtures/')), false)
    assert.ok(res.stats.ignoredNoise >= 4)
  })

  await test('nested git repo tracked files are suppressed while untracked temp files are caught', () => {
    const subRepo = join(fx, 'nested-repo')
    mkdirSync(subRepo, { recursive: true })
    writeFileSync(join(subRepo, 'tracked.log'), 'committed log')
    writeFileSync(join(subRepo, 'debug_helper.js'), 'export const h = 1')
    writeFileSync(join(subRepo, 'tracked.bak'), 'committed bak')
    execFileSync('git', ['init'], { cwd: subRepo, stdio: 'ignore' })
    execFileSync('git', ['add', '.'], { cwd: subRepo, stdio: 'ignore' })
    writeFileSync(join(subRepo, 'tmp_untracked.mjs'), 'console.log(1)')
    writeFileSync(join(subRepo, 'check_issue.mjs'), 'console.log(2)')

    try {
      const res = scanWorkspace(fx, { includeGit: true })
      assert.equal(res.ok, true)
      assert.equal(res.gitAvailable, true)
      const paths = res.items.map((x) => x.relPath)
      assert.equal(paths.includes('nested-repo/tracked.log'), false)
      assert.equal(paths.includes('nested-repo/debug_helper.js'), false)
      assert.equal(paths.includes('nested-repo/tracked.bak'), false)
      assert.equal(paths.includes('nested-repo/tmp_untracked.mjs'), true)
      assert.equal(paths.includes('nested-repo/check_issue.mjs'), true)
    } finally {
      rmSync(subRepo, { recursive: true, force: true })
    }
  })

  await test('cleanToQuarantine rejects protected/traversal paths, deduplicates parent/child, and moves safely', () => {
    const res = cleanToQuarantine(fx, [
      'msedgedriver',
      'msedgedriver/win64/msedgedriver.exe', // covered by parent
      'draft.tmp',
      '.env',
      '../escape',
      'npm_recovery_codes.txt',
    ])
    assert.equal(res.ok, true)
    assert.equal(res.movedCount, 2)
    assert.equal(res.rejected.length, 3)
    assert.equal(existsSync(join(fx, 'msedgedriver')), false)
    assert.equal(existsSync(join(fx, 'draft.tmp')), false)
    // protected/sensitive untouched
    assert.equal(existsSync(join(fx, '.env')), true)
    assert.equal(existsSync(join(fx, 'npm_recovery_codes.txt')), true)

    const trash = listTrash(fx)
    assert.equal(trash.ok, true)
    assert.equal(trash.totalBatches, 1)
    assert.equal(trash.totalItems, 2)
    assert.equal(trash.batches[0].batchId, res.batchId)
  })

  await test('restoreBatch refuses to overwrite existing collision, then restores clean items', () => {
    const trash = listTrash(fx)
    const batchId = trash.batches[0].batchId
    // simulate collision on draft.tmp
    writeFileSync(join(fx, 'draft.tmp'), 'new-content-do-not-overwrite')
    const partial = restoreBatch(fx, batchId)
    assert.equal(partial.ok, true)
    assert.equal(partial.partial, true)
    assert.equal(partial.restoredCount, 1)
    assert.equal(partial.conflicts.length, 1)
    assert.equal(existsSync(join(fx, 'msedgedriver', 'win64', 'msedgedriver.exe')), true)
    assert.equal(readFileSync(join(fx, 'draft.tmp'), 'utf-8'), 'new-content-do-not-overwrite')

    // remove collision and finish restore
    rmSync(join(fx, 'draft.tmp'))
    const done = restoreBatch(fx, batchId)
    assert.equal(done.ok, true)
    assert.equal(done.partial, false)
    assert.equal(readFileSync(join(fx, 'draft.tmp'), 'utf-8'), 'temporary')
    assert.equal(listTrash(fx).totalBatches, 0)
  })

  await test('purgeTrash strictly requires confirm:true and permanently clears verified quarantine batches', () => {
    const cleaned = cleanToQuarantine(fx, ['se-metadata.json', 'Microsoft/Windows'])
    assert.equal(cleaned.ok, true)

    const refused = purgeTrash(fx, { batchId: cleaned.batchId, confirm: false })
    assert.equal(refused.ok, false)
    assert.equal(listTrash(fx).totalBatches, 1)

    const purged = purgeTrash(fx, { batchId: cleaned.batchId, confirm: true })
    assert.equal(purged.ok, true)
    assert.equal(purged.purgedBatches, 1)
    assert.equal(purged.purgedItems, 2)
    assert.equal(listTrash(fx).totalBatches, 0)
    assert.equal(existsSync(join(fx, '.dsh-sweep')), false)
  })

  await test('HTTP routes and Agent tools work end-to-end with confirmation guard', async () => {
    const routes = new Map()
    const registeredTools = []
    const disposers = []
    const fakeCtx = {
      get(service) {
        if (service === 'webServer') {
          return {
            register(def) {
              routes.set(def.path, def.handler)
              return () => routes.delete(def.path)
            },
          }
        }
        if (service === 'tools') {
          return {
            register(spec) {
              registeredTools.push(spec)
              return () => {}
            },
          }
        }
        return undefined
      },
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
      },
    }

    assert.equal(registerSweepRoutes(fakeCtx), true)
    assert.equal(routes.size, 11)
    assert.equal(registerSweepTools(fakeCtx).ok, true)
    assert.deepEqual(
      registeredTools.map((t) => t.name).sort(),
      ['sweep_clean', 'sweep_scan', 'sweep_trash'],
    )
    // purge must NOT be exposed as an Agent tool
    assert.equal(registeredTools.some((t) => /purge|delete/i.test(t.name)), false)

    // GET scan
    const scanRes = makeFakeResponse()
    await routes.get('/api/sweep/scan')(makeFakeRequest('GET', `/api/sweep/scan?path=${encodeURIComponent(fx)}&git=0`), scanRes)
    assert.equal(scanRes.statusCode, 200)
    assert.equal(JSON.parse(scanRes.body).ok, true)

    // POST purge without confirm:true => 400
    const badPurge = makeFakeResponse()
    await routes.get('/api/sweep/purge')(makeFakeRequest('POST', '/api/sweep/purge', { path: fx, all: true }), badPurge)
    assert.equal(badPurge.statusCode, 400)

    // Agent tool sweep_scan (DSH ToolDefinition contract: parameters + output.render + guidance.order)
    const scanTool = buildSweepToolSpecs().find((t) => t.name === 'sweep_scan')
    assert.ok(scanTool.parameters && scanTool.output && typeof scanTool.output.render === 'function')
    assert.equal(scanTool.guidance.order, 'TEAM_POLICY')
    const toolVal = await scanTool.execute({ path: fx, includeGit: false })
    assert.equal(toolVal.ok, true)
    const declaredKeys = Object.keys(scanTool.output.schema.properties)
    for (const key of Object.keys(toolVal)) {
      assert.ok(declaredKeys.includes(key), `sweep_scan output missing schema key: ${key}`)
    }
    const rendered = scanTool.output.render({ path: fx }, toolVal)
    assert.match(rendered[0].text, /确定残留/)

    for (const d of disposers) d()
    assert.equal(routes.size, 0)
  })

  await test('multi-project batch scan/clean/trash/purge works independently per project', () => {
    const p1 = makeTempRoot('dsh-sweep-mp1-')
    const p2 = makeTempRoot('dsh-sweep-mp2-')
    try {
      mkdirSync(join(p1, '__pycache__'), { recursive: true })
      writeFileSync(join(p1, '__pycache__', 'a.pyc'), '111')
      writeFileSync(join(p2, 'leftover.tmp'), '222')
      writeFileSync(join(p2, 'tmp_keep_suspect.mjs'), 'keep')

      const scanned = scanWorkspaces([p1, p2], { includeGit: false })
      assert.equal(scanned.ok, true)
      assert.equal(scanned.projectCount, 2)
      assert.equal(scanned.totals.safeCount, 2)
      assert.equal(scanned.totals.suspectCount, 1)

      const cleaned = cleanMultipleToQuarantine([
        { path: p1, paths: ['__pycache__'] },
        { path: p2, paths: ['leftover.tmp'] },
      ])
      assert.equal(cleaned.ok, true)
      assert.equal(cleaned.movedProjects, 2)
      assert.equal(cleaned.movedCount, 2)

      const trash = listTrashMultiple([p1, p2])
      assert.equal(trash.ok, true)
      assert.equal(trash.projectCount, 2)
      assert.equal(trash.totalItems, 2)

      assert.equal(purgeTrashMultiple([p1, p2], { confirm: false }).ok, false)
      const purged = purgeTrashMultiple([p1, p2], { confirm: true })
      assert.equal(purged.ok, true)
      assert.equal(purged.purgedProjects, 2)
      assert.equal(purged.purgedItems, 2)
      assert.equal(existsSync(join(p2, 'tmp_keep_suspect.mjs')), true)

      // 全部失败时必须带明确 top-level error 和 rejected 明细
      const allFail = cleanMultipleToQuarantine([
        { path: p2, paths: ['does-not-exist.tmp'] },
      ])
      assert.equal(allFail.ok, false)
      assert.match(allFail.error, /does-not-exist\.tmp/)
      assert.equal(allFail.rejectedCount, 1)
    } finally {
      rmSync(p1, { recursive: true, force: true })
      rmSync(p2, { recursive: true, force: true })
    }
  })

  await test('auto-quarantine defaults OFF, moves ONLY safe items, and never touches suspect items', () => {
    const ws = makeTempRoot('dsh-sweep-auto-ws-')
    const cfgFile = join(TEST_BASE, 'auto-config.json')
    try {
      mkdirSync(join(ws, '__pycache__'), { recursive: true })
      writeFileSync(join(ws, '__pycache__', 'x.pyc'), 'cache')
      writeFileSync(join(ws, 'tmp_suspect.mjs'), 'do-not-auto-touch')

      const initial = readAutoConfig(cfgFile)
      assert.equal(initial.autoQuarantine, false)

      // 未开启且未 force => 跳过不动
      const skipped = runAutoQuarantinePass([ws], { configFile: cfgFile, force: false })
      assert.equal(skipped.skipped, true)
      assert.equal(existsSync(join(ws, '__pycache__')), true)

      // 开启并立即执行 => 只移走 safe (__pycache__)，绝对不碰 suspect (tmp_suspect.mjs)
      const cfg = patchAutoConfig({ autoQuarantine: true, intervalMinutes: 30, workspaces: [ws] }, cfgFile)
      assert.equal(cfg.autoQuarantine, true)
      const run = runAutoQuarantinePass(undefined, { configFile: cfgFile, force: false })
      assert.equal(run.skipped, false)
      assert.equal(run.movedProjects, 1)
      assert.equal(run.movedCount, 1)
      assert.equal(existsSync(join(ws, '__pycache__')), false)
      assert.equal(existsSync(join(ws, 'tmp_suspect.mjs')), true)
      assert.equal(listTrash(ws).totalItems, 1)

      const sched = createAutoScheduler({ configFile: cfgFile })
      sched.sync()
      sched.stop()
    } finally {
      rmSync(ws, { recursive: true, force: true })
    }
  })

  await test('symlink target is rejected by cleanToQuarantine', () => {
    const linkTarget = makeTempRoot('dsh-sweep-link-target-')
    const linkPath = join(fx, 'link_tmp.tmp')
    let created = false
    try {
      symlinkSync(linkTarget, linkPath, process.platform === 'win32' ? 'junction' : 'dir')
      created = true
    } catch {
      // skip if platform restricts symlink creation
    }
    try {
      if (created) {
        const res = cleanToQuarantine(fx, ['link_tmp.tmp'])
        assert.equal(res.ok, false)
        assert.equal(existsSync(linkTarget), true)
      }
    } finally {
      if (created && existsSync(linkPath)) rmSync(linkPath, { recursive: true, force: true })
      rmSync(linkTarget, { recursive: true, force: true })
    }
  })

  await test('client module registers shell.overlay orb and manifest metadata is complete', () => {
    const pkg = JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf-8'))
    assert.equal(pkg.name, 'dsh-sweep-orb')
    assert.equal(existsSync(join(PKG_DIR, 'icon.svg')), true)
    assert.equal(existsSync(join(PKG_DIR, 'locale', 'zh.json')), true)
    assert.equal(existsSync(join(PKG_DIR, 'locale', 'en.json')), true)
    assert.equal(existsSync(join(PKG_DIR, 'README.md')), true)
    assert.equal(existsSync(join(PKG_DIR, 'README.zh.md')), true)
    assert.ok(Array.isArray(pkg.files) && pkg.files.includes('docs/preview.svg'))
    assert.ok(pkg.files.includes('docs/assets/*.png'))
    assert.ok(pkg.files.includes('screenshots.json'))
    const shots = JSON.parse(readFileSync(join(PKG_DIR, 'screenshots.json'), 'utf-8'))
    assert.ok(Array.isArray(shots) && shots.length > 0)
    for (const rel of shots) {
      assert.equal(existsSync(join(PKG_DIR, rel)), true, `missing screenshot: ${rel}`)
    }

    for (const locName of ['en.json', 'zh.json']) {
      const loc = JSON.parse(readFileSync(join(PKG_DIR, 'locale', locName), 'utf-8'))
      assert.ok(loc.meta && loc.meta.title && loc.meta.description && loc.meta.detail)
      const detailPath = join(PKG_DIR, loc.meta.detail)
      assert.equal(existsSync(detailPath), true, `missing detail doc: ${loc.meta.detail}`)
      const detailBody = readFileSync(detailPath, 'utf-8').trim()
      const imgMatch = detailBody.match(/^!\[[^\]]+\]\(([^)]+)\)$/)
      assert.ok(imgMatch, `${loc.meta.detail} must be a single image line`)
      const imgPath = join(dirname(detailPath), imgMatch[1])
      assert.equal(existsSync(imgPath), true, `missing detail image: ${imgPath}`)
      if (imgPath.endsWith('.svg')) {
        const svg = readFileSync(imgPath, 'utf-8')
        assert.match(svg, /width="640"\s+height="360"\s+viewBox="0 0 640 360"/)
        assert.equal(/<(text|foreignObject|script)\b/i.test(svg), false)
      }
    }

    let loadedDef = null
    const fakeReact = {
      createElement: () => null,
      Fragment: Symbol('Fragment'),
      useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
      useEffect: () => {},
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useRef: (v) => ({ current: v }),
    }
    const prevLoader = globalThis.window
    globalThis.window = {
      __ModuleLoader__: {
        load(def) {
          loadedDef = def
        },
      },
    }
    try {
      const code = readFileSync(join(PKG_DIR, 'lib', 'client.js'), 'utf-8')
      new Function(code)()
      assert.ok(loadedDef && loadedDef.id === pkg.name, `ModuleLoader id must match package.json name (${pkg.name}), got ${loadedDef?.id}`)
      const mod = loadedDef.factory(() => fakeReact)
      assert.deepEqual(mod.inject, ['slots'])
      let registeredSlot = null
      let effectCount = 0
      mod.apply({
        effect(fn) {
          effectCount += 1
          const cleanup = fn()
          if (typeof cleanup === 'function') cleanup()
        },
        slots: {
          inject(slotName, fn) {
            assert.equal(slotName, 'shell.overlay')
            return fn()
          },
          register(meta, Comp) {
            registeredSlot = { meta, Comp }
            return () => {}
          },
        },
      })
      assert.equal(effectCount, 1)
      assert.equal(registeredSlot.meta.id, 'dsh-sweep-orb')
      assert.equal(typeof registeredSlot.Comp, 'function')
    } finally {
      globalThis.window = prevLoader
    }
  })

} finally {
  rmSync(fx, { recursive: true, force: true })
  rmSync(TEST_BASE, { recursive: true, force: true })
}

await test('real workspace read-only scan runs safely on dsh_new with low false positives', () => {
  const parentRoot = resolve(PKG_DIR, '..')
  const res = scanWorkspace(parentRoot, { includeGit: true })
  assert.equal(res.ok, true)
  assert.ok(res.stats.safeCount >= 0)
  assert.ok(res.stats.suspectCount <= 5, `expected low suspect count, got ${res.stats.suspectCount}`)
  assert.equal(res.gitAvailable, true)
  assert.equal(res.items.some((x) => /recovery/i.test(x.relPath)), false)
  assert.equal(res.items.some((x) => x.relPath === '.git' || x.relPath === 'dsh-sweep'), false)
  assert.equal(res.items.some((x) => x.relPath.startsWith('_archive/')), false)
  assert.equal(res.items.some((x) => x.relPath.endsWith('变更台账.md.bak')), false)
  console.log(`  [real scan] dsh_new -> safe:${res.stats.safeCount}, suspect:${res.stats.suspectCount}, protectedSkipped:${res.stats.protectedSkipped}, ignoredNoise:${res.stats.ignoredNoise}, trackedSkipped:${res.stats.trackedSkipped}, gitRepos:${res.gitRepoCount}`)
  for (const item of res.items) {
    console.log(`    - [${item.tier}] ${item.relPath}${item.isDir ? '/' : ''} (${item.bytes} B) ${item.reason}`)
  }
})

console.log(`\nALL ${passed} TESTS PASSED`)
