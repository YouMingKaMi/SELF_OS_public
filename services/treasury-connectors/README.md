# SELF OS 国库交易所连接器

使用 Node.js 24，从本机读取欧易或币安余额并同步到自托管 SELF OS。需要同一版本仓库中的 `services/treasury-connectors`、`packages/contracts` 和 `modules/treasury` 源码。CLI 仅依赖 Node 内置模块，可以直接从仓库根目录运行。

## Mac 自助连接（Beta）

在已配对的 HTTPS 工作区打开「国库 → 连接交易所」。Mac 原生窗口支持 OKX 和 Binance，用户无需另装 Node。网页和移动端不收密钥。先检查工作区和账户尾号，再选择新钱包或明确接管同一交易所账户的现有专用钱包。选错钱包可能会将未返回的币种归零。用只读密钥测试，检查预览，确认后写账并将配置存入本机钥匙串。取消预览不写账。设备配对或站点发生变化后需要重新接入。

- Mac 的检查间隔可选 5、15、30 或 60 分钟。只有应用运行、保持配对、位于 Beta 且连接窗口关闭时才轮询。休眠、断网、应用退出期间可能错过交易。
- 成本与现货按币种启用。先设置美元成本基线。未设基线时仅同步余额。欧易现货最多回查近 89 天，币安每币仅最近 1000 笔 USDT 交易。扣除付款币或标的币手续费，美元、USDT 和 USDC 按等值估算。第三币手续费、其他交易对、分页不完整或缺口需复核。合约权益和负债不在该口径内。
- 在本机选择连接可立即重新测试、换密钥、暂停或移除本机配置。换机前先暂停旧采集，再从新机选择原钱包并确认接手。旧设备的定时写入将被拒绝。网页上的「暂停接收」同步到服务器后对整个钱包生效，恢复前先检查是否还有旧任务。解绑此 Mac 不会在交易所撤销密钥，不删除国库历史。
- 旧连接请先备份并暂停原有任务，避免多套采集器。沿用原连接代号，回退时保留新字段和迁移。平台权限接口不可用、身份无法确认、余额两次读数不一致时均停写。

### 专用采集授权

首次开通和更换设备须手动确认一次。定时任务只使用独立的钱包授权，旧版无授权的配置需要重新预览。暂停接收、撤销授权和删除本机配置分别管理。服务端确认撤销后，旧采集器不能再写账。切换前请先停用旧 CLI 定时任务。详见[服务端约定](../../docs/treasury-api.md)。

## CLI 配对与配置

1. 在 SELF OS 服务器按 [国库 API 说明](../../docs/treasury-api.md) 签发 `--kind cli` 的一次性配对码。在运行连接器的机器上完成下面两步。

   ```sh
   node services/treasury-connectors/cli.ts init-config
   node services/treasury-connectors/cli.ts pair --endpoint https://selfos.example --code '<一次性配对码>'
   ```

2. 配置目录依次取 `--home`、`SELFOS_TREASURY_HOME`、`~/.config/selfos-treasury`。编辑目录中的 `config.json` 并保持文件权限 `0600`。配对凭证由 CLI 写入 `selfos`，交易所密钥和代理凭证存放在同一私有配置内。请使用仓库外的配置目录。
3. 填写账户的只读 `apiKey`、`secretKey` 和欧易的 `passphrase`，将 `enabled` 改为 `true`。初次按 `walletName` 匹配，核对后可填已有钱包的 `walletId` 来固定绑定。每个交易所账户使用独立钱包。首次按名称成功写入后，CLI 将返回的钱包编号保存在配置目录的私有 `.wallet-*` 文件中，预览不保存。此后即使改名也按编号同步，钱包失效会停写。账户 `id` 是长期来源代号，换密钥时沿用，勿填写个人资料或密钥。升级时先部署 API 与迁移，再更新连接器。旧钱包如果已改名且没有历史自动流水，请先明确填入 `walletId`。
4. 先看预览，确认钱包和持仓后再写入。

   ```sh
   node services/treasury-connectors/cli.ts test --account okx
   node services/treasury-connectors/cli.ts test --account binance
   node services/treasury-connectors/cli.ts sync --account okx --confirm
   ```

首次绑定、换设备、清仓或持仓数量减半或翻倍时，请在交互终端使用 `sync --account <ID> --confirm` 核对预览。正常定时任务使用 `sync`，需要确认时停写。旧版已绑定过钱包的账户也可能需要首次核对交易所身份。预览成功只代表能读取数据，若显示需要确认，请逐项检查交易所尾号、原钱包、归零项和成本差额。确认余额不会补齐缺失的成本历史。

`init-config` 首次创建带占位值的合法 JSON，再运行会显示同一份示例。`test` 和 `sync --dry-run` 会请求服务器预览。无 `--account` 时处理全部启用账户。指定 `--account` 会处理该配置项。任一账户失败时，CLI 返回非零退出码，并继续处理其余选中的账户。

`accounts[]` 可设置 `walletId`、`baseUrl`、`proxy`、`zeroMissing`、`minDeltaCny`，欧易还支持 `includeTradingEquity`。`minDeltaCny` 可在顶层设置，账户设置优先。余额快照会提交采集开始时间，请保持客户端和服务器时钟同步。定时同步使用一份配置与一套调度，避免重复采集。

`minValueUsd` 可在顶层和账户中设置，账户值优先。新配置模板为 `"1"`，已有配置省略该字段或设为 `"0"` 时关闭过滤。连接器使用交易所公开现货价格，省略估值严格低于门槛的持仓。没有可用价格的持仓会保留，列入内置名单的美元稳定币在没有报价时按 1 美元估算。过滤名单随 `filteredBalances` 发送真实数量。服务器会更新已有仓位，小额新标的可跳过。若需要小额持仓的精确数量，设置 `minValueUsd` 为 `"0"`。

## 欧易 OKX

在账户的 API 管理中新建 `Read` 密钥并设置 Passphrase。只勾选读取权限。可按你的网络条件在平台绑定出口 IP。`baseUrl` 默认 `https://www.okx.com`，区域站账户请使用平台为该账户指定的官方 HTTPS API 源地址。连接器合并资金账户、交易账户现金余额、活期储蓄和活跃链上赚币本金。只有明确需要交易账户权益时才设置 `includeTradingEquity: true`。如果活跃赚币接口明确不支持，CLI 会标记快照不完整。所用端点和签名见 [OKX V5 官方文档](https://www.okx.com/docs-v5/en/)。

## 币安 Binance

在 API 管理中创建 HMAC 类型密钥，仅启用读取权限。需要设置 IP 白名单时使用实际访问 API 的出口 IP。`baseUrl` 默认 `https://api.binance.com`。连接器合并现货、资金钱包、Simple Earn 活期与定期持仓。只有与本次活期持仓底层标的相匹配的 `LD` 凭证会被排除，普通 `LD` 前缀代码保留。资金钱包虽然通过 POST 查询，接口本身只读取余额。签名和权限见 [币安 Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api)，接口字段见 [资金钱包](https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/asset#funding-wallet) 和 [Simple Earn](https://developers.binance.com/en/docs/catalog/investment-and-services-simple-earn/api/rest-api/flexible-locked)。

HTTP 451 表示当前出口受地区限制。请以 Binance 对账户的支持范围和服务条款为准。可用的 HTTP CONNECT 代理可以配置在账户或顶层 `proxy`，也可临时传入 `--proxy`。

```sh
node services/treasury-connectors/cli.ts test --account binance --proxy http://127.0.0.1:7890
```

优先级是 `--proxy` → 账户 `proxy` → 顶层 `proxy` → `HTTPS_PROXY` / `HTTP_PROXY`（也识别小写）。空字符串显式直连。活跃赚币不受支持或资金钱包返回空响应体时，CLI 会标记快照不完整。`test` 仍可预览，缺少的标的会保留原余额。同一种币可能同时位于多个来源，不完整快照只允许预览，即使 `zeroMissing: false` 也会阻止提交。

代理只用于访问交易所。接入 SELF OS 使用 HTTPS 直连，本机回环实例可用 HTTP。各交易所端点分别读取余额，如果采集期间正在跨账户划转，稍后再对账。

## 定时运行

macOS 与 Linux 模板默认每 15 分钟运行一次。安装模板前应当手动完成预览与首次同步。调度任务只需要调用已配置的本机 CLI。

### macOS LaunchAgent

复制 [LaunchAgent 样例](../../infra/deploy/org.personalcouncil.next.treasury-sync.plist.example) 为 `~/Library/LaunchAgents/org.personalcouncil.next.treasury-sync.plist`。在副本中填写 Node 24、CLI 入口、配置目录和日志文件的绝对路径。用 `plutil -lint` 检查已填好的副本，再加载任务。

```sh
launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/org.personalcouncil.next.treasury-sync.plist"
launchctl print "gui/$(id -u)/org.personalcouncil.next.treasury-sync"
```

### Linux systemd 用户定时器

复制 [service](../../infra/deploy/council-next-treasury-sync.service) 和 [timer](../../infra/deploy/council-next-treasury-sync.timer) 至 `~/.config/systemd/user/`，调整 `ExecStart` 中的 Node 24、仓库和配置目录路径。随后启用定时器并查看日志。

```sh
systemctl --user daemon-reload
systemctl --user enable --now council-next-treasury-sync.timer
journalctl --user -u council-next-treasury-sync.service
```

定时器依赖运行账户的 systemd 用户会话。任务日志记录账户 ID 和变动计数，预览命令还会显示持仓差异。

## 原欧易 CLI 钱包接管

只适用于已固定钱包的标准欧易现金账户。使用原 CLI 的一套定时任务，勿同时通过 Mac 自助连接接管。以下命令在仓库根目录执行，多账户时追加 `--account <ID>`。

1. 先运行 `node services/treasury-connectors/cli.ts adopt`。检查原钱包、账户尾号、余额变化、交易和收益。新建钱包或标的、归零、核对不全或成本不符均阻止确认。
2. 备份并确认后，运行 `node services/treasury-connectors/cli.ts adopt --confirm`。核对本次预览后输入 YES，提交并在私有配置保存该钱包的采集授权和进度。此命令不会安装或修改系统定时任务。
3. 已有每 15 分钟执行 `sync` 的任务会自动使用新授权。检查最近成功时间和成本覆盖。授权失效时先查暂停、撤销或换机状态，勿删除授权字段来绕过检查。若回执保存失败，先核对服务端记录，勿重复接管。

原钱包沿用只读交易所密钥及原成本起点。
