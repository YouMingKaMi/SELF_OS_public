# Focus

`focus` 拥有当下焦点。任务、推进与成就沿用原实体，在 v1 通过可选字段挂接焦点；没有专用 HTTP 接口。服务端在账号写入事务内检查同一所有者下的活引用。仍有任务、计时、进展或成就引用时可以归档焦点，删除前需要先解绑或删除这些引用。

## 纯计算

从 `modules/focus/index.ts` 导入。调用方通过 `useEntities("focus")` 等订阅读取所需实体，通过 `useTasks()` 取得任务，并显式传入毫秒时间戳。计算以 **Asia/Shanghai** 为业务时区，返回的比例在 0 到 1 之间。零目标的进度比例为 0。

| API | 口径 |
| --- | --- |
| `shortFocusProgress(focus, tasks)` | 每个验收项和关联任务各计一份，忽略已废弃、已删除和未挂接的任务。返回总计及 `acceptance`、`tasks` 两组明细。 |
| `longFocusProgress(focus, context, period?)` | 默认采用配置周期，缺省周；可覆盖为 `week` 或 `month`。周从周一开始。返回起止业务日及 `current`、`target`、`ratio`、`unit`。`times` 计每个习惯每日达标一次，`value` 汇总记录量，`minutes` 汇总去重推进分钟。 |
| `focusTimeSummary(focusId, context)` | 返回 `weekSeconds`、`monthSeconds`、`totalSeconds`。复用推进时间并集，跨业务日拆段，补记和无法定位的时长按记录业务日计入。 |
| `habitProgress(habit, history, now, year?)` | `currentStreak` 按自然日连续，今日尚未达标时从昨日开始。年度最高连续长度在年界截断。另返回年度及终身达标日数与累计量。记录优先使用该日的规则快照，按习惯及业务日取最新活记录。数量未达标也计入累计量，清单累计有效勾选项数。 |
| `resolveAchievementProgress(achievement.data, context)` | 返回 `{ current, target, ratio, readyToClaim, autoSynced, sourceLabel }`。年度成就按成就年份汇总，年度连续来源取年度最高，终身连续来源取当前连续。推进时长来源单位为小时。已确认完成时锁定为 100%。达标后由调用方接收 `readyToClaim`，用户确认时写入成就本身。匹配到来源时 `autoSynced` 为真，`sourceLabel` 使用来源标题。 |
| `focusBusinessDay(now)` | 返回指定瞬间的上海业务日，格式为 `YYYY-MM-DD`。 |
| `focusAcceptanceItems(data)` | 将焦点清单转换为按存储顺序排列的 `{ id, label }`。 |
| `reconcileAcceptanceItems(labels, previousData?, nextVersion?)` | 按上一个版本的标签顺序匹配稳定 ID。新标签得到确定性的空闲 ID，同名项依次对应。 |

编辑验收列表时，使用返回的 ID 列表和新的标签列表一起写入，并从 `checkedAcceptanceIds` 移除已删项的 ID。通过界面编辑已有条目并保留其身份时，可直接提交原 ID；相同标签的自动匹配无法区分哪条同名记录被重命名。服务端也能为省略 ID 的 `put` 补齐列表。

成就切换自动来源时，在同一次写入设置来源类型、目标引用，并用 `null` 清掉原引用。未配置进度的旧成就按手动来源计算，默认目标为 1。周/月目标应使用该周期预期的同一单位。
