#!/usr/bin/env node
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection,
  type MessageConnection,
} from "vscode-jsonrpc/node.js";
import { findWorkspaceRoot, loadConfig, type LoadedConfig } from "./config.js";
import { routeFile, uriToPath, type ServerId } from "./router.js";
import { buildInitParams } from "./initParams.js";

const logDir = path.join(os.homedir(), ".lsp-router");
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, `session-${process.pid}-${Date.now()}.log`);
const logStream = fs.createWriteStream(logFile, { flags: "a" });

function logLine(s: string): void {
  const line = `[${new Date().toISOString()}] ${s}`;
  process.stderr.write(line);
  logStream.write(line);
}

process.on("uncaughtException", (err) => {
  logLine(`[FATAL] uncaughtException: ${err.stack ?? err}\n`);
});
process.on("unhandledRejection", (reason) => {
  logLine(`[FATAL] unhandledRejection: ${String(reason)}\n`);
});

interface BackendHandle {
  id: ServerId;
  proc: ChildProcessWithoutNullStreams;
  conn: MessageConnection;
  initialized: boolean;
  initParams: unknown | null;
  alive: boolean;
}

const BACKEND_FAILURE_COOLDOWN_MS = 30_000;
const lastFailureAt = new Map<ServerId, number>();

let config: LoadedConfig = loadConfig(findWorkspaceRoot(process.cwd()));

logLine(
  `[lsp-router] starting (cwd-derived workspaceRoot=${config.workspaceRoot}, overrides=${config.overrides.length}), pid=${process.pid}, log=${logFile}\n`,
);

function deriveWorkspaceRootFromInitParams(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const p = params as Record<string, unknown>;
  if (Array.isArray(p.workspaceFolders) && p.workspaceFolders.length > 0) {
    const first = p.workspaceFolders[0] as { uri?: string };
    if (typeof first.uri === "string" && first.uri.startsWith("file://")) {
      return uriToPath(first.uri);
    }
  }
  if (typeof p.rootUri === "string" && p.rootUri.startsWith("file://")) {
    return uriToPath(p.rootUri);
  }
  if (typeof p.rootPath === "string") return p.rootPath;
  return null;
}

const documentToBackend = new Map<string, ServerId>();
const backends = new Map<ServerId, BackendHandle>();

function spawnBackend(id: ServerId): BackendHandle {
  const command = id === "deno" ? "deno" : "typescript-language-server";
  const args = id === "deno" ? ["lsp"] : ["--stdio"];
  const proc = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });

  proc.stderr.on("data", (chunk) => {
    logLine(`[${id}] ${chunk}`);
  });

  const conn = createMessageConnection(
    new StreamMessageReader(proc.stdout),
    new StreamMessageWriter(proc.stdin),
  );

  conn.onNotification((method, params) => {
    forwardNotificationFromBackend(id, method, params);
  });
  conn.onRequest((method, params) => {
    return forwardRequestFromBackend(id, method, params);
  });

  conn.listen();

  const handle: BackendHandle = {
    id,
    proc,
    conn,
    initialized: false,
    initParams: null,
    alive: true,
  };

  proc.on("exit", (code) => {
    logLine(`[lsp-router] backend ${id} exited code=${code}\n`);
    handle.alive = false;
    lastFailureAt.set(id, Date.now());
    try {
      conn.dispose();
    } catch {
      // disposing a dead conn is fine; the point is to reject pending awaits.
    }
    if (backends.get(id) === handle) backends.delete(id);
  });

  return handle;
}

// Returns null when the backend recently crashed and is in cooldown,
// so callers can fail-fast instead of hanging on a doomed re-spawn.
function getOrSpawnBackend(id: ServerId): BackendHandle | null {
  const existing = backends.get(id);
  if (existing) return existing;
  const lastFail = lastFailureAt.get(id);
  if (lastFail !== undefined && Date.now() - lastFail < BACKEND_FAILURE_COOLDOWN_MS) {
    logLine(
      `[lsp-router] backend ${id} in failure cooldown (crashed ${Date.now() - lastFail}ms ago), failing fast\n`,
    );
    return null;
  }
  const h = spawnBackend(id);
  backends.set(id, h);
  return h;
}

function pickBackendForUri(uri: string): ServerId {
  const cached = documentToBackend.get(uri);
  if (cached) return cached;
  try {
    const filePath = uriToPath(uri);
    const decision = routeFile(filePath, {
      overrides: config.overrides,
      workspaceRoot: config.workspaceRoot,
    });
    documentToBackend.set(uri, decision);
    return decision;
  } catch {
    return "typescript";
  }
}

function getUriFromParams(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const p = params as Record<string, unknown>;
  if (p.textDocument && typeof p.textDocument === "object") {
    const td = p.textDocument as { uri?: string };
    if (typeof td.uri === "string") return td.uri;
  }
  if (typeof p.uri === "string") return p.uri;
  return null;
}

let cachedUpstreamInitParams: unknown | null = null;

// Coalesces concurrent ensureInitialized() calls on the same backend, so we
// never send `initialize` to a backend twice (which is illegal per LSP and
// panics Deno LSP 2.7.x with `Option::unwrap()` on None).
const initInFlight = new Map<ServerId, Promise<void>>();

async function ensureInitialized(handle: BackendHandle): Promise<void> {
  if (handle.initialized || !cachedUpstreamInitParams) return;
  const existing = initInFlight.get(handle.id);
  if (existing) {
    await existing;
    return;
  }
  const promise = (async () => {
    const params = buildInitParams(
      cachedUpstreamInitParams,
      handle.id,
      config.workspaceRoot,
    );
    await handle.conn.sendRequest("initialize", params);
    await handle.conn.sendNotification("initialized", {});
    handle.initialized = true;
    logLine(`[lsp-router] backend ${handle.id} initialized\n`);
  })();
  initInFlight.set(handle.id, promise);
  try {
    await promise;
  } finally {
    initInFlight.delete(handle.id);
  }
}

const upstreamConn = createMessageConnection(
  new StreamMessageReader(process.stdin),
  new StreamMessageWriter(process.stdout),
);

upstreamConn.onRequest(async (method, params) => {
  logLine(`[lsp-router] upstream request: ${method}\n`);
  if (method === "initialize") {
    cachedUpstreamInitParams = params;
    const upstreamRoot = deriveWorkspaceRootFromInitParams(params);
    if (upstreamRoot && upstreamRoot !== config.workspaceRoot) {
      logLine(
        `[lsp-router] adopting workspaceRoot from initialize: ${upstreamRoot} (was ${config.workspaceRoot})\n`,
      );
      config = loadConfig(upstreamRoot);
    }
    let ts: BackendHandle | null;
    try {
      ts = getOrSpawnBackend("typescript");
    } catch (err) {
      logLine(`[lsp-router] FAILED to spawn typescript backend: ${err}\n`);
      throw err;
    }
    if (!ts) {
      throw new Error(
        "tsserver backend is in failure cooldown; cannot complete initialize",
      );
    }
    const tsParams = buildInitParams(params, "typescript", config.workspaceRoot);
    logLine(`[lsp-router] sending initialize to tsserver\n`);
    let result: unknown;
    try {
      result = await Promise.race([
        ts.conn.sendRequest("initialize", tsParams),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error("tsserver initialize timeout (15s)")),
            15000,
          ),
        ),
      ]);
    } catch (err) {
      logLine(`[lsp-router] tsserver initialize failed: ${err}\n`);
      throw err;
    }
    logLine(`[lsp-router] tsserver initialize returned\n`);
    await ts.conn.sendNotification("initialized", {});
    ts.initialized = true;
    logLine(`[lsp-router] backend typescript initialized\n`);
    if (result && typeof result === "object") {
      (result as Record<string, unknown>).serverInfo = {
        name: "lsp-router",
        version: "0.1.1",
      };
    }
    return result;
  }

  if (method === "shutdown") {
    await Promise.all(
      [...backends.values()].map((h) =>
        h.conn.sendRequest("shutdown").catch(() => {}),
      ),
    );
    return null;
  }

  const uri = getUriFromParams(params);
  if (uri) {
    const id = pickBackendForUri(uri);
    const handle = getOrSpawnBackend(id);
    if (!handle) return null;
    try {
      await ensureInitialized(handle);
    } catch (err) {
      logLine(`[lsp-router] ensureInitialized(${id}) failed: ${err}\n`);
      return null;
    }
    return handle.conn.sendRequest(method, params).catch((err) => {
      logLine(`[lsp-router] backend ${id} request ${method} failed: ${err}\n`);
      return null;
    });
  }

  // Workspace-scoped requests: fan out to all running backends, merge arrays.
  const results = await Promise.all(
    [...backends.values()].map((h) =>
      h.conn.sendRequest(method, params).catch(() => null),
    ),
  );
  const arrays = results.filter((r) => Array.isArray(r)) as unknown[][];
  if (arrays.length > 0) return arrays.flat();
  return results.find((r) => r != null) ?? null;
});

upstreamConn.onNotification(async (method, params) => {
  logLine(`[lsp-router] upstream notification: ${method}\n`);
  if (method === "exit") {
    for (const h of backends.values()) {
      h.conn.sendNotification("exit").catch(() => {});
      h.proc.kill();
    }
    process.exit(0);
  }

  const uri = getUriFromParams(params);
  if (uri) {
    const id = pickBackendForUri(uri);
    const handle = getOrSpawnBackend(id);
    if (!handle) return;
    try {
      await ensureInitialized(handle);
    } catch (err) {
      logLine(`[lsp-router] ensureInitialized(${id}) failed (notif): ${err}\n`);
      return;
    }
    handle.conn.sendNotification(method, params).catch((err) => {
      logLine(`[lsp-router] backend ${id} notif ${method} failed: ${err}\n`);
    });
    return;
  }

  // Broadcast workspace-level notifications to every spawned backend.
  for (const h of backends.values()) {
    h.conn.sendNotification(method, params).catch(() => {});
  }
});

function forwardNotificationFromBackend(
  _id: ServerId,
  method: string,
  params: unknown,
): void {
  upstreamConn.sendNotification(method, params);
}

function forwardRequestFromBackend(
  _id: ServerId,
  method: string,
  params: unknown,
): Promise<unknown> {
  return upstreamConn.sendRequest(method, params);
}

upstreamConn.listen();
