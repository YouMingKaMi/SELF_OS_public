# SELF OS 国库交易所连接器

使用 Node.js 24，从本机读取欧易或币安余额并同步到自托管 SELF OS。需要同一版本仓库中的 `services/treasury-connectors`、`packages/contracts` 和 `modules/treasury` 源码。CLI 仅依赖 Node 内置模块，可以直接从仓库根目录运行。

## 配对与配置

1. 在 SELF OS 服务器按 [国库 API 说明](../../docs/treasury-api.md) 签发 `--kind cli` 的一次性配对码。在运行连接器的机器上完成下面两步。

   ```sh
   node services/treasury-connectors/cli.ts init-config
   node services/treasury-connectors/cli.ts pair --endpoint https://selfos.example --code '<一次性配对码>'
   ```

2. 配置目录依次取 `--home`、`SELFOS_TREASURY_HOME`、`~/.config/selfos-treasury`。编辑目录中的 `config.json` 并保持文件权限 `0600`。配对凭证由 CLI 写入 `selfos`，交易所密钥和代理凭证存放在同一私有配置内。请使用仓库外的配置目录。
3. 填写账户的只读 `apiKey`、`secretKey` 和欧易的 `passphrase`，将 `enabled` 改为 `true`。初次按 `walletName` 匹配，核对后可填已有钱包的 `walletId` 来固定绑定。每个交易所账户使用独立钱包。
4. 先看预览，确认钱包和持仓后再写入。

   ```sh
   node services/treasury-connectors/cli.ts test --account okx
   node services/treasury-connectors/cli.ts test --account binance
   node services/treasury-connectors/cli.ts sync
   ```

`init-config` 首次创建带占位值的合法 JSON，再运行会显示同一份示例。`test` 和 `sync --dry-run` 会请求服务器预览。无 `--account` 时处理全部启用账户。指定 `--account` 会处理该配置项。任一账户失败时，CLI 返回非零退出码，并继续处理其余选中的账户。

`accounts[]` 可设置 `walletId`、`baseUrl`、`proxy`、`zeroMissing`、`minDeltaCny`，欧易还支持 `includeTradingEquity`。`minDeltaCny` 可在顶层设置，账户设置优先。余额快照会提交采集开始时间，请保持客户端和服务器时钟同步。定时同步使用一份配置与一套调度，避免重复采集。

`minValueUsd` 可在顶层和账户中设置，账户值优先。新配置模板为 `"1"`，已有配置省略该字段或设为 `"0"` 时关闭过滤。连接器使用交易所公开现货价格，省略估值严格低于门槛的持仓。没有可用价格的持仓会保留，列入内置名单的美元稳定币在没有报价时按 1 美元估算。启用 `zeroMissing` 时，低于门槛而省略的已有持仓将在对应钱包归零。

## 欧易 OKX

在账户的 API 管理中新建 `Read` 密钥并设置 Passphrase。只勾选读取权限。可按你的网络条件在平台绑定出口 IP。`baseUrl` 默认 `https://www.okx.com`，区域站账户请使用平台为该账户指定的官方 HTTPS API 源地址。连接器合并资金账户、交易账户现金余额、活期储蓄和活跃链上赚币本金。只有明确需要交易账户权益时才设置 `includeTradingEquity: true`。如果活跃赚币接口明确不支持，CLI 会标记快照不完整。所用端点和签名见 [OKX V5 官方文档](https://www.okx.com/docs-v5/en/)。

## 币安 Binance

在 API 管理中创建 HMAC 类型密钥，仅启用读取权限。需要设置 IP 白名单时使用实际访问 API 的出口 IP。`baseUrl` 默认 `https://api.binance.com`。连接器合并现货、资金钱包、Simple Earn 活期与定期持仓。现货中 `LD*` 凭证已由活期持仓代表，会在合并时排除。资金钱包虽然通过 POST 查询，接口本身只读取余额。签名和权限见 [币安 Spot REST API](https://developers.binance.com/en/docs/products/spot/rest-api)，接口字段见 [资金钱包](https://developers.binance.com/en/docs/catalog/core-trading-wallet/api/rest-api/asset#funding-wallet) 和 [Simple Earn](https://developers.binance.com/en/docs/catalog/investment-and-services-simple-earn/api/rest-api/flexible-locked)。

HTTP 451 表示当前出口受地区限制。请以 Binance 对账户的支持范围和服务条款为准。可用的 HTTP CONNECT 代理可以配置在账户或顶层 `proxy`，也可临时传入 `--proxy`。

```sh
node services/treasury-connectors/cli.ts test --account binance --proxy http://127.0.0.1:7890
```

优先级是 `--proxy` → 账户 `proxy` → 顶层 `proxy` → `HTTPS_PROXY` / `HTTP_PROXY`（也识别小写）。空字符串显式直连。活跃赚币不受支持或资金钱包返回空响应体时，CLI 会标记快照不完整。`test` 仍可预览，缺少的标的会保留原余额。此时若确认只对可读取的来源对账，可在该账户设置 `zeroMissing: false` 再提交。同一种币同时位于不可读取的来源时，部分快照会少计该币，请等待完整数据后再写入。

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
