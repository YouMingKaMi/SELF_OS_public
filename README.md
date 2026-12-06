<p align="center"><img src="docs/images/icon.png" width="88" alt="SELF OS"></p>
<h1 align="center">SELF OS</h1>
<p align="center">一个人的自托管操作系统：把时间推进、花销、资产、习惯与长期记录放进同一套离线优先系统。<br>支持 <strong>Web · macOS · iPhone · Android</strong>，数据完全留在你自己的设备上，不依赖任何第三方云。</p>

![今日工作台](docs/images/web-home.jpg)

## 核心亮点

### 1. 自由指南灯：把存款和花销换算成“已买下的自由天数”

用 **稳定资产 ÷ 日均真实花销** 实时算出不工作也能支撑多少天，并用一张人生方格图、历史趋势曲线和试算器直观呈现——买一件大件、存下一笔钱或压缩日均开销，对自由天数的影响一眼就能看见。

![自由指南灯](docs/images/web-freedom.jpg)

### 2. 花销追踪 + Mac 微信支付自动记账

- **大件按天摊销**：手机、电脑、家具等大件可按使用周期分摊到每一天，出售回收后自动结算净成本，知道自己每天真实的生活成本。
- **Mac 微信支付自动记账（可选）**：仓库内置轻量本机桥（`tools/wechat-pay`），在自己的 Mac 上通过已配置的 `wechat-cli` 读取微信支付公众号付款通知并直连写入自有实例——自动去重、记住常用商户用途、未识别账单自动进入「待分类」，全程不经过第三方云。

![花销与长期使用成本](docs/images/web-expenses.jpg)

### 3. 个人推进台与番茄钟节奏

按「领域 → 子领域 → 问题 → 方案」持续推进长期目标。25 分钟番茄钟自动串联连续连击（提前结束仅计入总时长、误触可废弃不计入），全领域总览自动合并去重并沉淀近半年节奏热图。

![个人推进台总览与番茄钟节奏](docs/images/web-practice.jpg)

### 4. 国库资产与全端离线同步

- **多市场国库**：人民币按钱包管理，加密货币与美股 / 港股 / A 股按标的跨账户汇总，接入实时行情折算与历史曲线；提供开放余额同步 API，附带 **OKX / Binance** 本机只读连接器。
- **离线优先、全端一套数据**：Web、macOS、iPhone（含桌面今日任务小组件）与 Android 共享同一套同步流，断网可写、联网秒同步；支持一次性配对码授权、每日自动备份与校验恢复。

![国库](docs/images/web-treasury.jpg)

<p align="center">
  <img src="docs/images/phone-today.jpg" width="28%" alt="iPhone 今日">
  <img src="docs/images/phone-habits.jpg" width="28%" alt="iPhone 习惯">
  <img src="docs/images/phone-treasury.jpg" width="28%" alt="iPhone 国库">
</p>

> 以上截图均为演示数据。

## 功能一览

| 板块 | 包含功能 |
| --- | --- |
| **行动与时间** | **今日工作台**（自定义卡片首页）、**个人推进台**（领域推进 / 计时 / 番茄钟热图）、**任务与清单**（五种排期 / 前置依赖 / 准备清单）、**习惯**（打卡 / 计数 / 清单与月历） |
| **钱与自由** | **花销**（日常账本 / 大件按天摊销 / 微信支付导入）、**国库**（多市场资产 / 实时行情 / 交易所只读同步）、**自由指南灯**（自由天数方格 / 试算器） |
| **生活管理** | **储物箱**（按箱内分区记录实体物品位置、取出提醒与归位）、**重要日子**（公历 / 农历倒计时） |
| **长期记录与定制** | **编年史**、**回忆录**、**阅读金句**、**想法暂存**、**未加工原料**、**Markdown 资料笔记**（全文搜索与导出）、**月报**、**每日指标**、**成就**、**自定义部门文件夹** |

## 需要什么前提

按你想要的使用方式选择对应前提，**除了核心同步后端外，其余全部可选**：

| 使用方式 / 能力 | 所需前提 | 说明 |
| --- | --- | --- |
| **Android 零服务器离线体验** | Android 8.0+ 手机 | 上手最轻：去 [Releases](https://github.com/YouMingKaMi/SELF_OS_public/releases) 下载通用 APK，选「仅本机使用」即可离线运行并随时导出 JSON 备份 |
| **本机试用 Web 版** | **Node.js 24** + Docker（或本机 PostgreSQL 18） | 3 分钟跑起完整演示，无需配对 |
| **多端自托管正式使用** | 一台最低配 Linux 服务器 + 域名 | 部署自有后端与 Web，各端用一次性配对码接入 |
| **macOS 桌面端**（可选） | macOS | 项目根目录一行脚本打包安装 `/Applications/SELF OS.app` |
| **iPhone 原生端 & 小组件**（可选） | Mac + Xcode + Apple 账号 | 未上架 App Store 需自签；免费账号可启用自带的 Mac 无线自动续签 |
| **微信支付自动记账**（可选） | Mac + 本机已配置的 `wechat-cli` | 仅在用户 Mac 本机运行，不安装不影响正常记账 |
| **OKX / Binance 余额同步**（可选） | Node.js 24 + 交易所**只读** API Key | 密钥仅保存在本机（`0600` 权限），支持定时同步 |

## 快速开始（3 分钟本地试用）

前置环境：**[Node.js 24](https://nodejs.org)**（先运行 `node -v` 确认 `v24.x`）+ **PostgreSQL 18**（下面两种方式任选其一）。

**方式 A：使用 Docker（推荐）** — 先确认已启动 Docker Desktop / Docker 服务：

```bash
git clone https://github.com/YouMingKaMi/SELF_OS_public.git
cd SELF_OS_public
npm ci
docker compose -f infra/compose.yaml up -d --wait   # 启动并等待数据库就绪（127.0.0.1:55439）
npm run seed                                         # 可选：写入演示数据
npm run dev                                          # 自动预检环境/端口/数据库，构建并启动
```

**方式 B：连接本机已安装的 PostgreSQL（不用 Docker）** — 启动本机 PostgreSQL 并建好数据库（如 `council_next`）：

```bash
git clone https://github.com/YouMingKaMi/SELF_OS_public.git
cd SELF_OS_public
npm ci
DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next" npm run seed   # 可选：写入演示数据
DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next" npm run dev    # 自动预检并启动
```

打开 http://127.0.0.1:8900 即可体验（本机试用模式无需配对）。

> **端口与 Windows 提示**：`npm run dev` 启动前会自动检查 Node 版本、`8900`（网页）/ `8899`（API）端口占用以及 PostgreSQL 连接（自动区分 Docker 与本机直装并提示）。如端口被占用，可指定空端口：`COUNCIL_WEB_PORT=8901 COUNCIL_API_PORT=8902 npm run dev`。Windows PowerShell 请用分号设置环境变量，例如：`$env:DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next"; npm run dev` 或 `$env:COUNCIL_WEB_PORT="8901"; npm run dev`。

## 正式部署与各端文档

- **服务器部署与运维**：[部署指南](docs/deploy.md) · [监控告警](docs/MONITORING.md) · [备份与灾备恢复](docs/RECOVERY.md)
- **macOS 桌面端**：运行 `sh scripts/build-macos-app.sh`（自动读取 `infra/deploy/site.env` 或传入 `SELF_OS_URL`）
- **iPhone 原生端与小组件**：[安装指南](docs/iphone.md) · [免费账号 Mac 无线自动续签](docs/iphone-signing.md)（小组件会展示任务标题，内容敏感请勿放锁屏）
- **Android APK（本机离线 / 连接服务器二合一）**：[GitHub Releases 下载](https://github.com/YouMingKaMi/SELF_OS_public/releases) · [自行构建说明](docs/android.md)
- **可选自动化接入**：[Mac 微信支付自动记账](tools/wechat-pay/README.md) · [国库外部同步 API](docs/treasury-api.md) · [OKX / Binance 只读连接器](services/treasury-connectors/README.md)
- **架构与二次开发**：[系统架构](docs/architecture.md)

## 当前边界

- 界面目前仅提供中文。
- 专为单人设计，不支持多人协作。
- iPhone 端未上架 App Store，需通过 Mac + Xcode 自签安装（仓库已附带免费账号无线自动续签脚本）。
- Markdown 笔记暂不支持图片和附件。

欢迎提 Issue 和 PR。

## 许可

[MIT](LICENSE)
