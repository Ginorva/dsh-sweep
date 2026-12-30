# dsh-sweep

[GitHub](https://github.com/Ginorva/dsh-sweep) | [Gitee](https://gitee.com/ginorva/dsh-sweep)

DSH 全局**可拖动悬浮球**临时文件清理插件（零外部依赖，Node.js `>= 20`）。

> 每次对话开发完新功能后，工程里总会多出缓存目录、自动化驱动残留、调试脚本或临时文件。点一下悬浮球即可扫描分级，默认**移入隔离区**（随时可一键恢复），**彻底删除**必须人工二次确认。

## 核心能力

- **全局可拖动悬浮球（`shell.overlay`）**：
  - 拖动与点击互不打架（`>5px` 才算拖动），松手自动贴边吸附（左/右）并限位在视口内，位置记住在 `localStorage`（`dsh-sweep:ui:v1`）。
  - 弹窗根据停靠边与上下位置**反向展开**，不挡屏幕、不超出视口。
  - 右键菜单支持：立即重新扫描、打开隔离区、切换左右停靠、暂时隐藏（保留极窄边缘唤回条，也支持 `Ctrl+Shift+Alt+K` 唤回）。
  - 跟随 DSH 深浅色主题 Token（`--dsw-alias-*`）。
- **三档安全识别（防误删底座）**：
  - 🟢 **确定缓存 / 残留（默认勾选）**：`__pycache__/`、`.pytest_cache/`、`.mypy_cache/`、`.ruff_cache/`、`test-results/`、`playwright-report/`、`.playwright-mcp/`、`msedgedriver/`、`chromedriver/`、`geckodriver/`、`Microsoft/Windows/`、`se-metadata.json`、`*.pyc`、`*.tmp`、`Thumbs.db` 等。
  - 🟡 **疑似临时物 / 未跟踪（默认不勾选）**：`tmp_*`、`debug_*`、`scratch*`、`*.bak`、`*.log`、调试截图及 Git 未跟踪的疑似临时脚本。
  - 🔴 **硬保护（永不触碰）**：`.git/`、`.dsh-sweep/`、`.dsh-progress/`、`.dsh-automation/`、`node_modules/`、`.venv/`、`.env*`、密钥/证书/恢复码等敏感文件，以及符号链接与越界路径。
- **可逆隔离区 + 二次确认彻底删除**：
  - 清理默认**移入 `<工作区>/.dsh-sweep/trash/<batchId>/`** 并保存 `manifest.json`，支持一键「恢复到原位」（原位置已有同名文件时拒绝覆盖并报冲突）。
  - 「彻底删除」与「清空隔离区」在界面内触发**显式红色二次确认框**，宿主 API 强制校验 `confirm: true`，且**刻意不向 Agent 暴露彻底删除工具**。
- **单项目 & 全部项目批量模式**：
  - 顶部下拉支持切到 **`🌐 全部项目 (N)`**，一次扫描所有已检测到的 DSH 工作区，按项目折叠展示（干净项目自动折成一行摘要）。
  - 🟢 确定项 与 🟡 疑似项 均有独立的 **全选 / 清空** 按钮，支持按项目或全局一键批量移入各自隔离区，并支持一键「全部撤销」与二次确认清空全部项目隔离区。
- **进阶「自动移入隔离区」（默认关闭）**：
  - 「自动」页签提供显式开关、可勾选的巡检范围（不默认全选所有工作区）、巡检间隔（15 分钟 / 30 分钟 / 1 小时 / 3 小时）+「立即巡检一次」。
  - **安全红线**：自动护航严格仅移入 🟢 `safe` 确定缓存项，**绝不碰 `suspect` 疑似项、绝不彻底删除**；无残留时不建 `.dsh-sweep/` 目录；配置保存在 `~/.dsh/dsh-sweep/config.json`（可用 `DSH_SWEEP_CONFIG` 覆盖）。
- **原生 Agent 工具**：
  - `sweep_scan`：只读扫描工作区，输出分级清单；
  - `sweep_trash`：只读查看隔离区批次；
  - `sweep_clean`：仅将明确列出的相对路径移入隔离区（禁通配符、禁永久删除）。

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
| `/api/sweep/auto/run` | `POST` | 立即执行一次自动移入隔离区（仅限 `safe`） |

## 安装

将本目录添加到 DSH **Plugins → Add plugin**（或本地开发目录链接），启用后悬浮球立即生效（默认出现在左侧边缘偏下，可自由拖动并记住位置，按 `Ctrl+Shift+Alt+K` 可唤回）。

## 验证

```bash
npm run check
npm test
```
