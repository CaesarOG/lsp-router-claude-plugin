import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildInitParams } from "./initParams.js";

function makeWorkspace(spec: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "init-params-test-"));
  for (const [rel, contents] of Object.entries(spec)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  return root;
}

test("strips tsserver-only init options and scopes deno to subdir when deno.json is not at root", () => {
  const root = makeWorkspace({ "supabase/functions/deno.json": "{}" });
  const upstream = {
    initializationOptions: {
      hostInfo: "claude-code",
      preferences: { quotePreference: "single" },
      tsserver: { logVerbosity: "verbose" },
      enable: undefined,
    },
    capabilities: {},
  };
  const result = buildInitParams(upstream, "deno", root) as {
    initializationOptions: Record<string, unknown>;
  };
  assert.equal(result.initializationOptions.hostInfo, undefined);
  assert.equal(result.initializationOptions.preferences, undefined);
  assert.equal(result.initializationOptions.tsserver, undefined);
  assert.equal(result.initializationOptions.enable, false);
  assert.deepEqual(result.initializationOptions.enablePaths, [
    "./supabase/functions",
  ]);
  assert.equal(result.initializationOptions.lint, true);
  assert.equal(result.initializationOptions.unstable, true);
  assert.deepEqual(result.initializationOptions.suggest, {
    completeFunctionCalls: true,
    autoImports: true,
  });
  assert.equal(
    result.initializationOptions.config,
    path.join(root, "supabase/functions/deno.json"),
  );
});

test("enables deno workspace-wide when deno.json is at root", () => {
  const root = makeWorkspace({ "deno.json": "{}" });
  const result = buildInitParams(
    { initializationOptions: {} },
    "deno",
    root,
  ) as { initializationOptions: Record<string, unknown> };
  assert.equal(result.initializationOptions.enable, true);
  assert.equal(result.initializationOptions.enablePaths, undefined);
});

test("strips deno-only init options before forwarding to tsserver", () => {
  const root = makeWorkspace({ "tsconfig.json": "{}" });
  const upstream = {
    initializationOptions: {
      enable: true,
      enablePaths: ["./supabase/functions"],
      lint: true,
      hostInfo: "claude-code",
      preferences: { includePackageJsonAutoImports: "off" },
    },
    capabilities: {},
  };
  const result = buildInitParams(upstream, "typescript", root) as {
    initializationOptions: Record<string, unknown>;
  };
  assert.equal(result.initializationOptions.enable, undefined);
  assert.equal(result.initializationOptions.enablePaths, undefined);
  assert.equal(result.initializationOptions.lint, undefined);
  assert.equal(result.initializationOptions.hostInfo, "claude-code");
  assert.deepEqual(result.initializationOptions.preferences, {
    includePackageJsonAutoImports: "off",
  });
});

test("preserves capabilities, processId, and workspaceFolders verbatim", () => {
  const root = makeWorkspace({ "tsconfig.json": "{}" });
  const upstream = {
    processId: 12345,
    capabilities: { textDocument: { hover: { dynamicRegistration: true } } },
    workspaceFolders: [{ uri: "file:///custom", name: "custom" }],
    rootUri: "file:///custom",
    initializationOptions: {},
  };
  const result = buildInitParams(upstream, "typescript", root) as {
    processId: number;
    capabilities: unknown;
    workspaceFolders: unknown;
    rootUri: string;
  };
  assert.equal(result.processId, 12345);
  assert.deepEqual(result.capabilities, upstream.capabilities);
  assert.deepEqual(result.workspaceFolders, upstream.workspaceFolders);
  assert.equal(result.rootUri, "file:///custom");
});

test("falls back to workspaceRoot-derived defaults when upstream omits them", () => {
  const root = makeWorkspace({ "tsconfig.json": "{}" });
  const result = buildInitParams({}, "typescript", root) as {
    rootUri: string;
    workspaceFolders: { uri: string; name: string }[];
    processId: number;
  };
  assert.ok(result.rootUri.startsWith("file://"));
  assert.equal(result.workspaceFolders.length, 1);
  assert.equal(result.workspaceFolders[0].name, path.basename(root));
  assert.equal(typeof result.processId, "number");
});

test("does not synthesize deno config when none exists", () => {
  const root = makeWorkspace({ "tsconfig.json": "{}" });
  const result = buildInitParams(
    { initializationOptions: {} },
    "deno",
    root,
  ) as { initializationOptions: Record<string, unknown> };
  assert.equal(result.initializationOptions.config, undefined);
});
