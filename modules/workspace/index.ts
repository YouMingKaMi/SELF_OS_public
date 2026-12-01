export {
  ALIASABLE_FEATURES,
  BUILTIN_DEPARTMENTS,
  BUILTIN_DEPARTMENT_SPECS,
  TOGGLEABLE_FEATURES,
  WORKSPACE_CONFIG_ID,
  WORKSPACE_PRESETS,
  builtinDepartmentById,
  builtinDepartmentByKey,
  detectWorkspacePreset,
  isFeatureEnabled,
  parseAliasMap,
  resolveDepartmentFolders,
  stringifyAliasMap,
  type DepartmentFolder,
  type WorkspacePreset,
} from "./domain/config.ts";
export { rules } from "./rules.ts";
