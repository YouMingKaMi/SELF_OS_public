<p align="center"><img src="docs/images/icon.png" width="96" alt="SELF OS"></p>
<h1 align="center">SELF OS</h1>
<p align="center">一个人的操作系统：把推进、任务、习惯、花销、资产、储物箱与长期记录放进同一个地方。<br>网页 + macOS 桌面客户端 + iPhone 原生端（含桌面小组件） + Android APK，数据在你自己的服务器上，离线也能用。</p>

![今日工作台](docs/images/web-home.jpg)

## 它能做什么

| 功能 | 说明 |
| --- | --- |
| **今日** | 一页看到今天：正在计时的事、待办、习惯打卡、今日花销、随手记录、重要日子与指标 |
| **个人推进台** | 按「领域 → 子领域 → 问题 → 方案」推进长期目标，计时并记录每一步进展，看近半年的节奏 |
| **任务与清单** | 今天做、最近做、截止日期、时间段、无日期五种排期；支持前置依赖、批量整理与准备清单 |
| **习惯** | 打卡、计数、清单三种习惯；规则版本历史、月历，清单里的每一项可单独看坚持情况 |
| **花销** | 日常记账；手机、电脑这类大件按天摊销与出售回收结算，知道每天真正的使用成本；可选从 Mac 微信支付通知导入 |
| **国库** | 管理资产：人民币按钱包，加密货币和美股 / 港股 / A 股按标的跨账户合计，实时行情折算、历史曲线与外部只读余额自动同步 API（附欧易 OKX / 币安 Binance 连接器） |
| **自由指南灯** | 手里的钱 ÷ 日均花销 = 已经买下的自由天数，用一张人生方格图与趋势曲线展示 |
| **储物箱** | 像 MC 箱子一样记录实体物品位置：支持箱内分区/子箱、180 枚纯黑白线框图标（Web Lucide + iOS SF Symbols）、取出提醒、一键归位，以及手机端相册式多选与拖拽整理 |
| **记录、阅读金句、回忆录与成就** | 编年史、回忆录（人生阶段回忆）、阅读金句、想法暂存、未加工原料、Markdown 资料笔记（含全文搜索与流式导出）、月报、每日指标、双历法重要日子与里程碑成就 |
| **部门与文件夹** | 跨端自动同步的极简部门文件夹：支持自由新建、重命名、删除、星标重点，以及 24 枚统一黑白线框图标（Web + iOS 同步） |

<p>
  <img src="docs/images/phone-today.jpg" width="24%" alt="iPhone 今日">
  <img src="docs/images/phone-habits.jpg" width="24%" alt="iPhone 习惯">
  <img src="docs/images/phone-treasury.jpg" width="24%" alt="iPhone 国库">
</p>

![国库](docs/images/web-treasury.jpg)
![自由指南灯](docs/images/web-freedom.jpg)

截图里都是演示数据。

## 特点

- **数据是你自己的。** 部署在你自己的服务器上，没有第三方账号，也不上传到任何别的地方。
- **离线可用。** 网页和手机都先把内容存在本机，有网时自动同步；两端同时改了同一条会提示你选择。
- **全端一套数据。** Web、macOS 桌面端和 iPhone 端共享同一套同步流，一端改动、另一端几秒内跟上。
- **设备靠配对码连接。** 在服务器上生成一次性连接码，输入后设备才有权限；随时可以撤销某台设备。
- **每天自动备份，并验证备份能恢复。** 支持容量与存活监测（[docs/MONITORING.md](docs/MONITORING.md)）与完整灾备恢复（[docs/RECOVERY.md](docs/RECOVERY.md)）。

## 在自己电脑上试用

前置环境：
- **[Node.js 24](https://nodejs.org)**（运行 `node -v` 确认是 `v24.x`；Node 20/22 无法直接执行源码里的 `.ts` 文件）
- **PostgreSQL 18**：任选下面的 **方式 A（Docker）** 或 **方式 B（本机直装）**

### 方式 A：使用 Docker 启动数据库（推荐）

先确认已启动 Docker Desktop / Docker 服务，再依次执行：

```bash
git clone https://github.com/YouMingKaMi/SELF_OS_public.git
cd SELF_OS_public
npm ci
docker compose -f infra/compose.yaml up -d --wait   # 启动并等待数据库就绪（127.0.0.1:55439）
npm run seed                                         # 可选：放入演示数据
npm run dev                                          # 自动预检端口与数据库，构建并启动
```

### 方式 B：直接连接本机已安装的 PostgreSQL（不用 Docker）

确保本机 PostgreSQL 服务已启动并建好数据库（例如 `council_next`），通过 `DATABASE_URL` 指定连接串：

```bash
git clone https://github.com/YouMingKaMi/SELF_OS_public.git
cd SELF_OS_public
npm ci
DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next" npm run seed   # 可选：放入演示数据
DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next" npm run dev    # 构建并启动
```

打开 http://127.0.0.1:8900 就能用了。这是本机试用模式，不需要配对。

> **端口冲突提示**：`npm run dev` 默认使用 `8900`（网页）和 `8899`（API），启动前会自动检测端口占用与数据库连接状态并给出具体提示。如果端口被其他程序占用，可直接指定空端口启动：
> ```bash
> COUNCIL_WEB_PORT=8901 COUNCIL_API_PORT=8902 npm run dev
> ```
> Windows PowerShell 下设置环境变量请改用分号写法，例如：`$env:DATABASE_URL="postgres://用户名:密码@127.0.0.1:5432/council_next"; npm run dev` 或 `$env:COUNCIL_WEB_PORT="8901"; npm run dev`。

## 正式使用

- **部署到自己的服务器**（一台最低配的云服务器就够）：见 [docs/deploy.md](docs/deploy.md)
- **安装 macOS 桌面客户端**（可选）：在项目根目录运行 `sh scripts/build-macos-app.sh`（自动读取 `infra/deploy/site.env` 或传入 `SELF_OS_URL`，构建并安装 `/Applications/SELF OS.app`）
- **安装 iPhone App（含今日任务小组件）**（需要一台 Mac 和 Xcode）：见 [docs/iphone.md](docs/iphone.md)；免费 Apple 账号可启用 Mac 无线自动续签，见 [docs/iphone-signing.md](docs/iphone-signing.md)
- **安装 / 构建 Android APK（二合一：仅本机无服务器 / 连接服务器）**：前往 [GitHub Releases](https://github.com/YouMingKaMi/SELF_OS_public/releases) 直接下载正式版通用 APK——没有服务器的用户首次打开选 **「仅本机使用（无需服务器）」** 即可离线使用并随时导出/导入 JSON 备份，有服务器的用户也可随时切换连接服务器，或按 [docs/android.md](docs/android.md) 自行构建
- **想了解或修改代码**：见 [docs/architecture.md](docs/architecture.md)

### 可选：国库外部同步 API 与交易所连接器（OKX / Binance）

SELF OS 提供开放的 `POST /v1/treasury/sync-balances` 余额快照同步接口，方便任何人通过 `curl`、Python/Node 脚本、iOS 快捷指令或定时任务，把任意交易所、券商或银行账户余额幂等写入自己的国库，接口规范与示例见 [docs/treasury-api.md](docs/treasury-api.md)。仓库同时附带零第三方依赖的 **欧易（OKX）** 与 **币安（Binance）** 只读连接器 CLI（仅在本机保存 `0600` 只读密钥，支持 HTTP 代理与 macOS LaunchAgent / Linux systemd 定时同步），配置见 [services/treasury-connectors/README.md](services/treasury-connectors/README.md)。

### 可选：微信支付记账（仅 macOS）

如果你在 Mac 上已经配置了 `wechat-cli`，可以从微信支付公众号通知里读取付款并导入 SELF OS；商户用途可以记住，未分类的付款会进入「待分类」。工具只在本机运行，数据只发送到你自己的 SELF OS 地址。安装和隐私说明见 [tools/wechat-pay/README.md](tools/wechat-pay/README.md)。

### iPhone 今日任务小组件

CouncilStudio 工程包含一个今日任务小组件：在桌面查看今天和明天的任务，点击完成会先排队，下次打开 App 时校验并同步。小组件会在桌面/锁屏显示任务标题；如果任务标题敏感，请不要把小组件放到锁屏。安装说明见 [docs/iphone.md](docs/iphone.md)。

## 现在的状态

这是作者自己每天在用的完整版本，支持按部门文件夹自由归类应用与图标、国库外部只读 API 自动同步等能力。目前仍需了解的限制：

- 界面目前只有中文（支持自定义部门文件夹名称与图标）。
- iPhone App 没有上架 App Store，需要用 Mac + Xcode 自行安装；免费 Apple 账号签名的 App 每 7 天需要续签（仓库已附带 Mac 无线自动续签脚本）。
- Android 端为原生 Kotlin 安全壳 APK（`apps/android/`），内置完整 19 个移动端页面，支持「仅本机使用（无需服务器）」+ JSON 备份导出/导入恢复与「连接我的服务器」二合一，可在 [GitHub Releases](https://github.com/YouMingKaMi/SELF_OS_public/releases) 下载正式版 APK 或自行运行 `sh scripts/build-android-apk.sh` 构建（详见 [docs/android.md](docs/android.md)）。
- 只支持单人使用，没有多人协作。
- 笔记里暂时不能放图片和附件。
- 微信支付导入需要 Mac 上另装 `wechat-cli`；它不是 SELF OS 的依赖，没装也不影响记账。

欢迎提 Issue 和 PR。

## 许可

[MIT](LICENSE)
