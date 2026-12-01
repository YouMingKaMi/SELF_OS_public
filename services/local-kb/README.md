# SELF OS 本地知识库

使用 Node.js 24，从仓库根目录运行。先用 SELF OS 已有的配对流程获取 CLI 类型的一次性配对码，然后建立本地缓存。

```sh
node services/local-kb/cli.ts pair --endpoint 'https://selfos.example' --code '<配对码>'
node services/local-kb/cli.ts sync
node services/local-kb/cli.ts portrait
node services/local-kb/cli.ts search '长期 实践' --scope thoughts
node services/local-kb/cli.ts read t-01 --outline
node services/local-kb/cli.ts read t-01 --section '复盘' --max-chars 1800
node services/local-kb/cli.ts timeline --kind raw --from 2026-11-01 --to 2026-11-15
node services/local-kb/cli.ts list reading --limit 8
node services/local-kb/cli.ts list excerpts
node services/local-kb/cli.ts search '长期 实践' --scope excerpts
node services/local-kb/cli.ts read Q-01
```

`portrait` 一次返回知识目录和近期摘要。用 `search` 筛选记录，用 `read` 查看大纲、章节或正文。正文偏移量以 Unicode 码点计数，从 0 开始。按输出中的 `--offset` 继续读取，指定过 `--section` 时保留该选项。短 ID 在同一批数据中按日期和实体 ID 确定，忽略大小写。新增或重排记录后请重新取目录，也可以用原始 UUID 读取知识条目。

`portrait` 和默认搜索只显示知识内容。`search --scope all` 加入任务、习惯、日程、成就与储物箱。`list finance` 显式显示钱包、最近两个有记录的预算月和当月及上一月的净支出汇总。净额按记账日与共享账本规则计算。`search --scope finance` 可显式检索财务条目摘要。完整选项见 `help`。

书摘金句纳入默认搜索，支持按摘录正文、书名或来源、作者、位置、个人想法和标签检索。`status` 和 `portrait` 显示书摘数，`portrait` 最多预览 6 条，星标优先，再按日期从新到旧。短 ID 从 `Q-01` 开始，按记录日期从新到旧编号。省略记录日期时使用更新时间，同值按实体 ID 排序。

## 同步与本地缓存

- 配对调用 `POST /v1/pair`，增量拉取调用 `GET /v1/changes`。账本汇总复用 [财务模块](../../modules/finance/index.ts) 的纯规则。同步实体和游标使用 [v1 契约](../../packages/contracts/entities.ts)。
- 状态目录依次取 `--home <目录>`、`SELFOS_KB_HOME`、`~/.config/selfos-kb`。凭证文件 `auth.json` 与可重建的派生缓存 `cache.json` 使用 `0600` 权限，分别原子替换。缓存含同步流返回的私人数据，包括财务记录。设备凭证沿用 SELF OS 现有授权，命令实现将网络操作限定为配对与读取。
- 同步拉完全部分页后提交缓存和游标。收到 HTTP 410 会从游标 0 重拉一次。重新配对会清空该目录的旧缓存，重新运行 `sync` 即可建立新缓存。
- 查询默认先同步。连接中断或服务端暂不可用时，有本地缓存便继续查询，并将提示发到 stderr。`--no-sync` 直接读取本地缓存。返回码 0 表示命令完成，1 表示运行失败，2 表示参数错误。
- 写入提交期间使用同目录的 `.state-lock`。如进程在提交时被强制终止，可在确认没有其他 CLI 进程后移除遗留的空锁目录。
