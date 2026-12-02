# 国库外部余额同步 API

`POST /v1/treasury/sync-balances` 把外部账户的余额快照写入指定的 SELF OS 国库钱包。适用于交易所、券商、银行、快捷指令和定时脚本。响应给出本次会新建的标的、会写入的余额变化与跳过原因。已提交的变更会通过正常同步流到达各端。

## 认证与绑定

1. 在自托管服务器的应用目录，使用 API 服务对应的数据库环境签发一次性 CLI 配对码。`--owner` 要与目标钱包的实际账号一致。

   ```sh
   node services/api/admin.ts pair --name "Treasury connector" --kind cli --owner personal
   ```

2. 通过 HTTPS 向 `POST /v1/pair` 发送 `{"code":"配对码"}`，附 `Content-Type: application/json` 与 `x-council-request: 1`。响应返回 `device.id`、`device.name` 和 `credential`。配对、设备撤销与同步权限沿用 SELF OS 的设备机制。
3. 余额请求发送 `Authorization: Bearer <credential>` 和可选的 `x-device-id: <device.id>`。生产身份由凭证确定。凭证拥有普通已配对设备的同步权限，请和交易所只读密钥一样存放在本机私有文件或密钥存储。
4. 有现成钱包时优先使用 `walletId`。可以先用 `walletName` 和 `dryRun: true` 查看解析出的 ID，再保存 ID。初次预览中 `wallet.created: true` 表示钱包尚不存在，正式创建后再保存返回的 ID。

## 请求

| 字段 | 规则 |
| --- | --- |
| `walletId` | 已存在且属于调用者的有效钱包 UUID。提供时按 ID 绑定。 |
| `walletName` | 未提供 ID 时必填，去掉前后空白后与同分类的有效钱包名称匹配。同名同类只有一条时复用，找不到时新建。 |
| `category` | `crypto`、`stock`、`cny`、`external`。按 ID 时沿用钱包分类，按名称时默认 `crypto`。 |
| `currency` | 新钱包的币种标签，默认 `CNY`。`cny` 和 `external` 的 `balance` 以人民币填报。 |
| `at` | 含时区的 ISO 8601 时间，省略时使用服务器的请求时间。要产生新流水时，时间须晚于目标钱包的最新有效流水，同时不得晚于服务器当前时间。 |
| `reason` | 流水说明，最多 200 字符，默认 `自动同步`。 |
| `dryRun` | JSON 布尔值，默认 `false`。预览会执行同样的价格与阈值逻辑。预览生成的 UUID 仅用于当次响应。 |
| `zeroMissing` | 默认 `true`。加密资产和股票钱包中，本次列表未出现且原余额大于零的标的会归零。只报部分持仓时使用 `false`。 |
| `minDeltaCny` | 非负十进制字符串，默认 `"1"`。按人民币价值过滤低于阈值的变动，恰好等于阈值时应用。传 `"0"` 可记录所有实际变化。 |
| `balance` | `cny` 和 `external` 钱包必填，人民币余额，可为负数。 |
| `holdings` | `crypto` 和 `stock` 钱包必填，最多 200 条。空数组配合 `zeroMissing: true` 会清空钱包中的可归零持仓。 |

`balance` 和 `holdings` 二选一。余额、数量、价格和阈值均使用十进制字符串，最多 18 位整数和 12 位小数。`holdings` 的每项支持下列字段。

| 字段 | 规则 |
| --- | --- |
| `symbol` | 必填，1–32 字符，去掉前后空白并转为大写。相同符号的数量会精确合并。 |
| `quantity` | 必填，非负；已持有的标的可用 `"0"` 显式清仓。 |
| `name`、`kind` | 可选名称和类型。`kind` 若提供须与钱包分类一致。 |
| `quoteId` | 可选行情键，例如 `coingecko:bitcoin`、`tencent:usNVDA` 或 `tencent:hk01810`。已有标的的行情键会被复用。 |
| `priceCny` | 可选，人民币单价。重复符号若同时提供价格或行情键，对应字段必须一致。 |

常见加密资产可从内置币种表解析行情键。单价优先使用请求值，其次是服务端实时行情，再其次是已有记录价格或手工备用价格。缺少价格时仍可同步数量，人民币尘埃过滤仅在可估值时执行。已持有资产归零会写入流水，即使估算变动小于阈值。同一钱包建议只绑定一个完整快照来源。

## 响应和重试

`wallet` 表示绑定结果，`createdAssets` 列出新标的，`applied` 给出 `previous`、`after` 和 `delta`，已有估值时还会给出 `priceCny`。首次建立余额时 `previous` 与 `delta` 为 `null`。`skipped[].reason` 可为 `UNCHANGED`、`BELOW_MIN_DELTA` 或 `DUST_NEW_ASSET`。正式提交成功且确实写入时会返回 `revision`。客户端可以用已有的 `GET /v1/changes` 拉取。

- `400` 表示请求字段或数据组合有误。
- `401` 表示凭证无效或已撤销。`403` 表示浏览器会话缺少同源请求标记。
- `409` 可能表示钱包找不到、同名或同符号绑定有歧义、时间过旧，或服务器在规划后已收到并发变更。遇到 `STALE_SYNC_PLAN` 时重新读取来源并重试。遇到 `STALE_TREASURY_SNAPSHOT` 时检查时间与来源。
- `429` 表示设备触发限流，退避后再试。

同一时刻同一笔已记录的余额重复提交会跳过。若连接在提交后断开，可以用原 `at` 和原快照重试。每个钱包的单次快照作为一个事务提交。不要把同一份全量快照拆成多次默认归零的请求。

## curl

先将 `SELFOS_ENDPOINT`、`SELFOS_DEVICE_ID`、`SELFOS_CREDENTIAL` 设为本机环境变量。先预览一笔券商持仓，确认后将 `dryRun` 改为 `false`。

```sh
curl --fail-with-body "$SELFOS_ENDPOINT/v1/treasury/sync-balances" \
  -H "Authorization: Bearer $SELFOS_CREDENTIAL" \
  -H "x-device-id: $SELFOS_DEVICE_ID" \
  -H "Content-Type: application/json" \
  --data '{
    "walletName": "自选券商", "category": "stock", "dryRun": true,
    "zeroMissing": false,
    "holdings": [{"symbol": "NVDA", "quoteId": "tencent:usNVDA", "quantity": "2.5"}]
  }'
```

## Node.js

```js
const response = await fetch(process.env.SELFOS_ENDPOINT + "/v1/treasury/sync-balances", {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "authorization": "Bearer " + process.env.SELFOS_CREDENTIAL,
    "x-device-id": process.env.SELFOS_DEVICE_ID,
  },
  body: JSON.stringify({
    walletName: "链上钱包",
    holdings: [{ symbol: "ETH", quantity: "0.125000000001" }],
    dryRun: true,
  }),
});
if (!response.ok) throw new Error("SELF OS HTTP " + response.status);
console.log(await response.json());
```

## Python

```python
import json
import os
from urllib.request import Request, urlopen

payload = {
    "walletName": "银行账户",
    "category": "cny",
    "balance": "1234.56",
    "dryRun": True,
}
request = Request(
    os.environ["SELFOS_ENDPOINT"] + "/v1/treasury/sync-balances",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "Content-Type": "application/json",
        "Authorization": "Bearer " + os.environ["SELFOS_CREDENTIAL"],
        "x-device-id": os.environ["SELFOS_DEVICE_ID"],
    },
    method="POST",
)
with urlopen(request, timeout=30) as response:
    print(json.load(response))
```

完整字段定义见 [生成的 OpenAPI](../packages/contracts/openapi.json)。欧易、币安只读密钥、代理和定时配置见 [官方连接器使用说明](../services/treasury-connectors/README.md)。
