import type { ServerId } from "./router.js";
/**
 * Build per-backend initialize params from the upstream client's params.
 * - Capabilities, root URIs, workspace folders, processId, locale, trace are
 *   all forwarded as-is (these are LSP-standard, both backends understand them).
 * - `initializationOptions` is filtered through the per-backend allow-list and
 *   then augmented with backend-specific defaults (e.g., pointing Deno at the
 *   correct `deno.json` even if the upstream client didn't).
 */
export declare function buildInitParams(upstreamParams: unknown, backendId: ServerId, workspaceRoot: string): unknown;
