import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { routeFile, clearRouterCache } from "./router.js";
function makeTree(spec) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "lsp-router-test-"));
    for (const [rel, contents] of Object.entries(spec)) {
        const full = path.join(root, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        if (contents !== null)
            fs.writeFileSync(full, contents);
        else
            fs.mkdirSync(full, { recursive: true });
    }
    return root;
}
test("routes to deno when deno.json is in same directory", () => {
    clearRouterCache();
    const root = makeTree({
        "deno.json": "{}",
        "index.ts": "export {};",
        ".git": null,
    });
    const decision = routeFile(path.join(root, "index.ts"), {
        workspaceRoot: root,
    });
    assert.equal(decision, "deno");
});
test("routes to typescript when only tsconfig.json present", () => {
    clearRouterCache();
    const root = makeTree({
        "tsconfig.json": "{}",
        "src/index.ts": "export {};",
        ".git": null,
    });
    const decision = routeFile(path.join(root, "src/index.ts"), {
        workspaceRoot: root,
    });
    assert.equal(decision, "typescript");
});
test("monorepo: deno subtree wins for files inside it", () => {
    clearRouterCache();
    const root = makeTree({
        "tsconfig.json": "{}",
        "package.json": "{}",
        "src/app.tsx": "export {};",
        "supabase/functions/deno.json": "{}",
        "supabase/functions/foo/index.ts": "export {};",
        ".git": null,
    });
    const denoDecision = routeFile(path.join(root, "supabase/functions/foo/index.ts"), { workspaceRoot: root });
    const tsDecision = routeFile(path.join(root, "src/app.tsx"), {
        workspaceRoot: root,
    });
    assert.equal(denoDecision, "deno");
    assert.equal(tsDecision, "typescript");
});
test("override glob beats walk-up auto-detection", () => {
    clearRouterCache();
    const root = makeTree({
        "deno.json": "{}",
        "scripts/legacy/foo.ts": "export {};",
        ".git": null,
    });
    const decision = routeFile(path.join(root, "scripts/legacy/foo.ts"), {
        workspaceRoot: root,
        overrides: [{ match: "scripts/legacy/**", server: "typescript" }],
    });
    assert.equal(decision, "typescript");
});
test("falls back to typescript when no markers found", () => {
    clearRouterCache();
    const root = makeTree({
        "loose/foo.ts": "export {};",
        ".git": null,
    });
    const decision = routeFile(path.join(root, "loose/foo.ts"), {
        workspaceRoot: root,
    });
    assert.equal(decision, "typescript");
});
test("walk-up stops at .git boundary", () => {
    clearRouterCache();
    const outer = makeTree({
        "deno.json": "{}",
        "inner/.git": null,
        "inner/tsconfig.json": "{}",
        "inner/src/foo.ts": "export {};",
    });
    const decision = routeFile(path.join(outer, "inner/src/foo.ts"), {});
    assert.equal(decision, "typescript");
});
test("directory-level cache memoizes decisions", () => {
    clearRouterCache();
    const root = makeTree({
        "supabase/functions/deno.json": "{}",
        "supabase/functions/a/index.ts": "export {};",
        "supabase/functions/b/index.ts": "export {};",
        ".git": null,
    });
    const a = routeFile(path.join(root, "supabase/functions/a/index.ts"), {
        workspaceRoot: root,
    });
    const b = routeFile(path.join(root, "supabase/functions/b/index.ts"), {
        workspaceRoot: root,
    });
    assert.equal(a, "deno");
    assert.equal(b, "deno");
});
//# sourceMappingURL=router.test.js.map