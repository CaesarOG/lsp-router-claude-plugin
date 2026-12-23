import type { RouteConfig } from "./router.ts";
export interface LoadedConfig {
    workspaceRoot: string;
    overrides: RouteConfig[];
}
export declare function findWorkspaceRoot(startDir: string): string;
export declare function loadConfig(workspaceRoot: string): LoadedConfig;
