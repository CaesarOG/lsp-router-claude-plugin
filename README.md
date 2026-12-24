# lsp-router-claude-plugin

Path-based LSP routing wrapper for Claude Code. Dispatches each request to either `deno-lsp` or `typescript-language-server` based on the closest project marker file (`deno.json` vs `tsconfig.json`/`package.json`) found by walking upward from the file.

## Why this exists

Claude Code's LSP plugin schema selects servers by **file extension only** (`extensionToLanguage`). In a monorepo with both Deno (e.g. Supabase Edge Functions) and Node TypeScript (e.g. Vite + React frontend) under one tree, both `typescript-lsp` and `deno-lsp` register for `.ts` — and the harness picks one deterministically, producing wrong-server diagnostics like `Cannot find module 'https://deno.land/...'` or `Cannot find name 'Deno'` on Deno files served by tsserver.

This plugin presents itself as a single LSP server to Claude Code, then internally routes each request to the correct backend.

## Routing logic

1. **Per-project overrides** in `.lsp-router.json` at the workspace root (first match wins, matched via `minimatch` globs).
2. **Walk-up auto-detection**: from the file's directory, walk upward looking for `deno.json` / `deno.jsonc` (→ Deno) or `tsconfig.json` / `package.json` (→ TypeScript). Stops at the workspace root (`.git/` boundary) or filesystem root.
3. **Tie-break** when both a Deno and TS marker exist at the same depth: Deno wins (more specific opt-in signal).
4. **Fallback**: TypeScript, if no marker found anywhere.

Decisions are cached per directory.

## Optional config: `.lsp-router.json`

```json
{
  "routes": [
    { "match": "supabase/functions/**", "server": "deno" },
    { "match": "scripts/legacy/**", "server": "typescript" }
  ]
}
```

Most monorepos don't need this — the walk-up detection handles the common case automatically.

## Install

You need Node 20 or later, plus `deno` and `typescript-language-server` on your PATH. tsserver also needs `typescript` in the project's own `node_modules`.

Run these from the root of the project that mixes Deno and Node code:

```bash
claude plugin marketplace add CaesarOG/lsp-router-claude-plugin
claude plugin install lsp-router@lsp-router-local --scope project
claude plugin disable typescript-lsp@claude-plugins-official --scope project
```

The last line only applies if you have `typescript-lsp` installed. The router replaces both `typescript-lsp` and `deno-lsp` in this project, and Claude Code picks one server per file extension, so leave neither enabled beside it. You don't need the `deno-lsp` plugin at all, only the `deno` binary.

The marketplace is named `lsp-router-local` because it began as a local folder.

## Develop

`dist/` is committed because Claude Code installs a plugin's npm dependencies but never runs its build. Rebuild and commit it with every change to `src/`, and raise the version in `package.json`, `package-lock.json`, `.claude-plugin/plugin.json`, `src/server.ts` and `src/initParams.ts`, or installed copies won't update.

```bash
npm ci
npm run build
npm test
node scripts/smoke.mjs <project> <file> <symbol> <deno|typescript>
```

The smoke test starts the built router against a real project, hovers one symbol, and fails if its type never resolves or the wrong server answered. Router logs are in `~/.lsp-router/`.

## License

MIT
