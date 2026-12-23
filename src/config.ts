import * as fs from "node:fs";
import * as path from "node:path";
import type { RouteConfig } from "./router.ts";

export interface LoadedConfig {
  workspaceRoot: string;
  overrides: RouteConfig[];
}

const CONFIG_FILENAME = ".lsp-router.json";

export function findWorkspaceRoot(startDir: string): string {
  let dir = startDir;
  while (true) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return startDir;
    dir = parent;
  }
}

export function loadConfig(workspaceRoot: string): LoadedConfig {
  const configPath = path.join(workspaceRoot, CONFIG_FILENAME);
  if (!fs.existsSync(configPath)) {
    return { workspaceRoot, overrides: [] };
  }
  try {
    const raw = fs.readFileSync(configPath, "utf-8");
    const parsed = JSON.parse(raw) as { routes?: RouteConfig[] };
    return { workspaceRoot, overrides: parsed.routes ?? [] };
  } catch (err) {
    process.stderr.write(
      `[lsp-router] failed to parse ${configPath}: ${(err as Error).message}\n`,
    );
    return { workspaceRoot, overrides: [] };
  }
}
