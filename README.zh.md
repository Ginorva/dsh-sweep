# dsh-sweep

[![license](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)

> DSH 全局**可拖动悬浮球**临时文件清理插件（零外部依赖，Node.js `>= 20`）：智能降噪识别、全部项目批量清理、默认移入隔离区一键恢复、二次确认彻底删除与可选自动护航。
>
> 说明：npm 包名为 **`dsh-sweep-orb`**（GitHub 仓库仍为 `Ginorva/dsh-sweep`，以避开 npm 上无关同名占位包）。

[English](./README.md) | 中文 | [GitHub](https://github.com/Ginorva/dsh-sweep) | [Gitee](https://gitee.com/ginorva/dsh-sweep)

![dsh-sweep 预览图](./docs/preview.svg)

## 界面预览

> 以下截图由插件真实样式表以脱敏示例工作区（`api-gateway`、`ml-sandbox`、`web-app`、`docs-site`）渲染，不包含任何真实路径或隐私信息。

| 全部项目批量清理（深色主题） | 可逆隔离区二次确认 & 可选自动护航（浅色主题） |
| :---: | :---: |
| ![dsh-sweep 深色主题全部项目批量清理](./docs/assets/sweep-all-projects-dark.png) | ![dsh-sweep 浅色主题隔离区二次确认与自动护航](./docs/assets/sweep-quarantine-auto-light.png) |

## 核心能力

- **全局可拖动悬浮球（`shell.overlay`）**：
  - 拖动与点击互不打架（`>5px` 才算拖动），松手自动贴边吸附（左/右）并限位在视口内，位置记住在 `localStorage`（`dsh-sweep:ui:v1`）。
  - 弹窗根据停靠边与上下半屏**反向展开**，跟随 DSH 深浅色主题 Token（`--dsw-alias-*`）。
  - 右键菜单支持：立即重新扫描、扫描全部项目、打开隔离区、自动护航设置、切换左右停靠、暂时隐藏（保留极窄边缘唤回条，也可按 `Ctrl+Shift+Alt+K` 唤回）。
- **三档安全识别与低误报降噪**：
  - 🟢 **确定缓存 / 残留（默认勾选）**：`__pycache__/`、`.pytest_cache/`、`.mypy_cache/`、`.ruff_cache/`、`.nyc_output/`、`test-results/`、`playwright-report/`、`.playwright-mcp/`、`msedgedriver/`、`chromedriver/`、`geckodriver/`、`Microsoft/Windows/`、`se-metadata.json`、`*.pyc`、`*.tmp`、`Thumbs.db` 等。
  - 🟡 **疑似临时物 / 未跟踪（默认不勾选）**：`tmp_*`、`temp_*`、`scratch*`、无对应原件的 `*.bak`、`*.orig`、`*.rej`、`*.swp`、`*.log`、调试截图及 Git 未跟踪的疑似临时脚本。
  - 🔴 **硬保护（永不触碰）**：`.git/`、`.hg/`、`.svn/`、`.dsh-*`（含 `.dsh-sweep/`、`.dsh-progress/`、`.dsh-automation/`、`.dsh-alchemy/`）、`node_modules/`、`.venv/`、`.env*`、密钥/证书/恢复码等敏感文件，以及符号链接与 Windows Junction（联合 `dirent.isSymbolicLink()` 与 `realpathSync.native()` 拦截）。
  - **多层误报抑制**：跳过归档/备份目录（`_archive/`、`archive/`、`backup/`、`*-backup/`）、测试夹具（`fixtures/`、`testdata/`）、原子写 `.bak` 回滚侧车（`docs/` 下原文件存在的 `.bak`）、源码目录内 `debug_*` 正常模块，并支持多项目父目录下的**嵌套 Git 仓**（已 tracked 文件绝不误报）。
- **单项目 & 全部项目批量模式**：
  - 顶部下拉可切到 **`🌐 全部项目 (N)`**，一次扫描所有已检测到的 DSH 工作区，按项目折叠展示（干净项目自动折成一行摘要）。
  - 🟢 确定项 与 🟡 疑似项 均有独立的 **全选 / 清空** 按钮（支持全局与单项目），一键批量移入各项目各自隔离区，并支持一键「全部撤销」。
- **可逆隔离区 + 二次确认彻底删除**：
  - 清理默认**移入 `<工作区>/.dsh-sweep/trash/<batchId>/`** 并保存 `manifest.json`，一键「恢复到原位」（原位置已有同名文件时拒绝覆盖并报冲突）。
  - 「彻底删除」与「清空隔离区」必须在卡片内经过**红色二次确认**，宿主 API 强制校验 `confirm: true`。
  - Windows 文件占用错误（`EBUSY / EPERM / EACCES`）直接提示具体项目、路径与原因。
- **进阶「自动移入隔离区」（默认关闭）**：
  - 「自动」页签提供显式开关、**可勾选的巡检范围**（不默认全选所有工作区）、巡检间隔（15 / 30 / 60 / 180 分钟）+「立即巡检一次」。
  - 严格仅移入 🟢 `safe` 确定缓存项，**绝不碰 `suspect` 疑似项、绝不彻底删除**；配置保存在 `~/.dsh/dsh-sweep/config.json`（可用 `DSH_SWEEP_CONFIG` 覆盖）。
- **原生 Agent 工具**：
  - `sweep_scan`（只读）、`sweep_trash`（只读）、`sweep_clean`（仅移入隔离区，禁通配符）。
  - 彻底删除**刻意不暴露**为 Agent 工具。

## 安装

### 从本地目录安装

```bash
git clone https://github.com/Ginorva/dsh-sweep.git
```

在 DeepSeek Harness 中打开 **Plugins → Add plugin** 选择 `dsh-sweep` 目录启用即可。

> 兼容 DeepSeek Harness `^0.3.0-rc.5 || >=0.4.0-alpha.1 <0.5.0-0` 与 Node.js `>= 20`。

## HTTP API

| 路由 | 方法 | 说明 |
|---|---|---|
| `/api/sweep/scan?session=<id>&path=<dir>` | `GET` | 只读扫描工作区 |
| `/api/sweep/trash?session=<id>&path=<dir>` | `GET` | 查看隔离区批次 |
| `/api/sweep/clean` | `POST` | 移入隔离区（`{ path, paths: string[] }`） |
| `/api/sweep/restore` | `POST` | 恢复批次（`{ path, batchId }`，遇冲突不覆盖） |
| `/api/sweep/purge` | `POST` | 彻底删除（`{ path, batchId \| all:true, confirm:true }`） |
| `/api/sweep/scan-all` | `POST` | 批量只读扫描多个工作区（`{ paths }`） |
| `/api/sweep/clean-all` | `POST` | 按项目批量移入各自隔离区（`{ targets }`） |
| `/api/sweep/trash-all` | `POST` | 汇总多个工作区隔离区（`{ paths }`） |
| `/api/sweep/purge-all` | `POST` | 清空多个工作区隔离区（`{ paths, confirm:true }`） |
| `/api/sweep/auto` | `GET`/`POST` | 读取/更新自动护航配置 |
| `/api/sweep/auto/run` | `POST` | 立即执行一次安全自动巡检（仅限 `safe`） |

## 隐私与安全

- 纯本地执行，零外部网络请求。
- 严格路径围栏：拦截 `..`、绝对路径、磁盘根目录、符号链接、Windows Junction、`.dsh-*` 插件数据目录及敏感凭据文件。
- 回滚：在 **Plugins** 中停用或移除 `dsh-sweep` 即可；隔离区 `.dsh-sweep/trash/` 中的文件不会被静默删除。

## 验证

```bash
npm run check
npm test
```

## License

[MIT](./LICENSE) © 2026 Ginorva
