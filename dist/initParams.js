import * as path from "node:path";
import { pathToFileURL } from "node:url";
import * as fs from "node:fs";
/**
 * Backend-specific `initializationOptions` overrides applied on top of whatever
 * the upstream client sent. Anything the client sent in `initializationOptions`
 * that isn't relevant to a given backend gets dropped via the allow-lists below.
 */
const TS_INIT_OPTION_ALLOW = new Set([
    "hostInfo",
    "preferences",
    "tsserver",
    "completionDisableFilterText",
    "disableAutomaticTypingAcquisition",
    "logVerbosity",
    "maxTsServerMemory",
    "npmLocation",
    "plugins",
    "locale",
]);
const DENO_INIT_OPTION_ALLOW = new Set([
    "enable",
    "enablePaths",
    "disablePaths",
    "config",
    "importMap",
    "lint",
    "unstable",
    "suggest",
    "codeLens",
    "internalDebug",
    "cache",
    "cacheOnSave",
    "certificateStores",
    "documentPreloadLimit",
    "inlayHints",
    "javascript",
    "maxTsServerMemory",
    "testing",
    "tlsCertificate",
    "unsafelyIgnoreCertificateErrors",
]);
function pickKeys(obj, allow) {
    if (!obj || typeof obj !== "object")
        return {};
    const out = {};
    for (const k of Object.keys(obj)) {
        if (allow.has(k))
            out[k] = obj[k];
    }
    return out;
}
function findDenoConfig(workspaceRoot) {
    const candidates = [
        "deno.json",
        "deno.jsonc",
        "supabase/functions/deno.json",
        "supabase/functions/deno.jsonc",
    ];
    for (const c of candidates) {
        const full = path.join(workspaceRoot, c);
        if (fs.existsSync(full))
            return full;
    }
    return null;
}
/**
 * Build per-backend initialize params from the upstream client's params.
 * - Capabilities, root URIs, workspace folders, processId, locale, trace are
 *   all forwarded as-is (these are LSP-standard, both backends understand them).
 * - `initializationOptions` is filtered through the per-backend allow-list and
 *   then augmented with backend-specific defaults (e.g., pointing Deno at the
 *   correct `deno.json` even if the upstream client didn't).
 */
export function buildInitParams(upstreamParams, backendId, workspaceRoot) {
    const src = upstreamParams && typeof upstreamParams === "object"
        ? upstreamParams
        : {};
    const upstreamInitOpts = src.initializationOptions && typeof src.initializationOptions === "object"
        ? src.initializationOptions
        : {};
    let initializationOptions;
    if (backendId === "deno") {
        initializationOptions = pickKeys(upstreamInitOpts, DENO_INIT_OPTION_ALLOW);
        const denoConfig = findDenoConfig(workspaceRoot);
        const denoConfigDir = denoConfig ? path.dirname(denoConfig) : null;
        const denoConfigIsAtRoot = denoConfigDir !== null && denoConfigDir === workspaceRoot;
        // Default `enable` based on where the Deno config lives:
        //   - At workspace root → enable=true (whole workspace is a Deno project)
        //   - In a subdirectory (e.g. supabase/functions) → enable=false +
        //     enablePaths so Deno doesn't try to claim the whole monorepo
        //     (which is what panics Deno 2.7.x when most files are React/Vite).
        if (initializationOptions.enable === undefined) {
            if (denoConfigIsAtRoot) {
                initializationOptions.enable = true;
            }
            else {
                initializationOptions.enable = false;
                if (denoConfigDir && initializationOptions.enablePaths === undefined) {
                    const rel = path.relative(workspaceRoot, denoConfigDir);
                    initializationOptions.enablePaths = [`./${rel}`];
                }
            }
        }
        if (initializationOptions.lint === undefined) {
            initializationOptions.lint = true;
        }
        // Match the upstream deno-lsp plugin's defaults so supabase functions
        // using `Deno.serve`, `Deno.openKv`, and other unstable APIs don't get
        // false "is unstable" errors.
        if (initializationOptions.unstable === undefined) {
            initializationOptions.unstable = true;
        }
        if (initializationOptions.suggest === undefined) {
            initializationOptions.suggest = {
                completeFunctionCalls: true,
                autoImports: true,
            };
        }
        if (!initializationOptions.config && denoConfig) {
            initializationOptions.config = denoConfig;
        }
    }
    else {
        initializationOptions = pickKeys(upstreamInitOpts, TS_INIT_OPTION_ALLOW);
    }
    const out = {
        processId: src.processId ?? process.pid,
        clientInfo: src.clientInfo ?? { name: "lsp-router", version: "0.1.1" },
        locale: src.locale,
        rootUri: src.rootUri ?? pathToFileURL(workspaceRoot).toString(),
        capabilities: src.capabilities ?? {},
        workspaceFolders: src.workspaceFolders ?? [
            {
                uri: pathToFileURL(workspaceRoot).toString(),
                name: path.basename(workspaceRoot),
            },
        ],
        initializationOptions,
        trace: src.trace ?? "off",
    };
    if (src.rootPath)
        out.rootPath = src.rootPath;
    return out;
}
//# sourceMappingURL=initParams.js.map