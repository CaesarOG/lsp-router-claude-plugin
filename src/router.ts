import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { minimatch } from "minimatch";

export type ServerId = "deno" | "typescript";

export interface RouteConfig {
  match: string;
  server: ServerId;
}

export interface RouterOptions {
  overrides?: RouteConfig[];
  workspaceRoot?: string;
}

const DENO_MARKERS = ["deno.json", "deno.jsonc"];
const TS_MARKERS = ["tsconfig.json", "package.json"];

export function uriToPath(uri: string): string {
  return fileURLToPath(uri);
}

const directoryDecisionCache = new Map<string, ServerId>();

export function clearRouterCache(): void {
  directoryDecisionCache.clear();
}

function realpathOrSelf(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

function relativeToWorkspace(filePath: string, workspaceRoot?: string): string {
  if (!workspaceRoot) return filePath;
  const rel = path.relative(workspaceRoot, filePath);
  return rel.startsWith("..") ? filePath : rel;
}

function checkOverrides(
  filePath: string,
  options: RouterOptions,
): ServerId | null {
  if (!options.overrides?.length) return null;
  const target = relativeToWorkspace(filePath, options.workspaceRoot);
  for (const route of options.overrides) {
    if (minimatch(target, route.match, { dot: true, matchBase: false })) {
      return route.server;
    }
  }
  return null;
}

function detectByWalkUp(
  startDir: string,
  workspaceRoot: string | undefined,
): ServerId {
  let dir = startDir;
  const stopAt = workspaceRoot ? path.resolve(workspaceRoot) : null;

  while (true) {
    const denoHit = DENO_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
    if (denoHit) return "deno";
    const tsHit = TS_MARKERS.some((m) => fs.existsSync(path.join(dir, m)));
    if (tsHit) return "typescript";

    if (stopAt && path.resolve(dir) === stopAt) break;
    if (fs.existsSync(path.join(dir, ".git"))) break;

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return "typescript";
}

export function routeFile(
  filePath: string,
  options: RouterOptions = {},
): ServerId {
  const overrideHit = checkOverrides(filePath, options);
  if (overrideHit) return overrideHit;

  const realPath = realpathOrSelf(filePath);
  const startDir = path.dirname(realPath);

  const cached = directoryDecisionCache.get(startDir);
  if (cached) return cached;

  const decision = detectByWalkUp(startDir, options.workspaceRoot);
  directoryDecisionCache.set(startDir, decision);

  process.stderr.write(
    `[lsp-router] route ${filePath} -> ${decision}\n`,
  );

  return decision;
}
