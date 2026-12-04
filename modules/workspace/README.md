# workspace

工作区拥有部门文件夹（`department`）和每个账号一条的同步配置（`workspaceConfig`）。配置使用固定的 `WORKSPACE_CONFIG_ID`，沿用 v1 命令与变更流。

Web 通过 `index.ts` 使用 `resolveDepartmentFolders`，iPhone 使用 `CouncilCore.WorkspaceRules.resolveDepartmentFolders`。内置部门使用固定 UUID。首次编辑时按该 UUID 写入实体，删除时把内置键写入 `workspaceConfig.hiddenDepartments`。清空回收站后仍按该列表隐藏已删除的内置部门。存量记录可继承默认图标，也可保存 `letter` 显示首字。

现行客户端按发布通道决定测试功能的可见性。v1 继续接收和同步已发布客户端写入的预设、模块开关、别名和布局字段，并执行原有校验。现有配置可用 `patch` 更新，传 `null` 可清除可选字段。
