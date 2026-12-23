/**
 * End-to-end check of the built router: starts dist/server.js the way Claude
 * Code does, opens one file, hovers one symbol, and reports which language
 * server answered. Exits 1 if the symbol's type never resolves or the wrong
 * server answered, so pick a symbol whose type isn't `any`.
 *
 *   node scripts/smoke.mjs <project> <file> <symbol> <deno|typescript>
 *
 * Run it from the plugin folder. <file> is relative to <project>.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import {
  StreamMessageReader,
  StreamMessageWriter,
  createMessageConnection,
} from "vscode-jsonrpc/node.js";

const HOVER_DEADLINE_MS = 45_000;
const RETRY_DELAY_MS = 500;

const [projectArg, fileArg, symbol, expectedServer] = process.argv.slice(2);
if (!projectArg || !fileArg || !symbol || !expectedServer) {
  console.error(
    "usage: node scripts/smoke.mjs <project> <file> <symbol> <deno|typescript>",
  );
  process.exit(2);
}

const project = path.resolve(projectArg);
const file = path.join(project, fileArg);
const projectUri = pathToFileURL(project).toString();
const uri = pathToFileURL(file).toString();
const text = fs.readFileSync(file, "utf-8");
const position = findSymbol(text, symbol);

const router = spawn("node", [path.resolve("dist/server.js")], {
  cwd: project,
  stdio: ["pipe", "pipe", "pipe"],
});
let routerLog = "";
router.stderr.on("data", (chunk) => {
  routerLog += chunk;
});

const conn = createMessageConnection(
  new StreamMessageReader(router.stdout),
  new StreamMessageWriter(router.stdin),
);
conn.listen();

await conn.sendRequest("initialize", {
  processId: process.pid,
  rootUri: projectUri,
  workspaceFolders: [{ uri: projectUri, name: path.basename(project) }],
  capabilities: {
    textDocument: { hover: { contentFormat: ["markdown", "plaintext"] } },
  },
});
await conn.sendNotification("initialized", {});
await conn.sendNotification("textDocument/didOpen", {
  textDocument: { uri, languageId: languageIdOf(file), version: 1, text },
});

const hover = await hoverUntilResolved();
const server = routedServer();
router.kill();

console.log(`file:   ${fileArg}:${position.line + 1} (${symbol})`);
console.log(`server: ${server ?? "unknown"} (expected ${expectedServer})`);
console.log(`hover:  ${hover ? JSON.stringify(hover.contents) : "none"}`);

const passed = Boolean(hover) && server === expectedServer;
if (!passed) console.error(routerLog);
console.log(passed ? "PASS" : "FAIL");
process.exit(passed ? 0 : 1);

function findSymbol(source, name) {
  const lines = source.split("\n");
  const pattern = new RegExp(`\\b${name}\\b`);
  const line = lines.findIndex((l) => pattern.test(l));
  if (line === -1) throw new Error(`"${name}" not found in ${file}`);
  return { line, character: lines[line].search(pattern) + 1 };
}

function languageIdOf(name) {
  const ids = { ".tsx": "typescriptreact", ".jsx": "javascriptreact" };
  const ext = path.extname(name);
  return ids[ext] ?? (/^\.[mc]?js$/.test(ext) ? "javascript" : "typescript");
}

/** While a project loads, tsserver answers `any` for types it hasn't read yet. */
async function hoverUntilResolved() {
  const deadline = Date.now() + HOVER_DEADLINE_MS;
  while (Date.now() < deadline) {
    const result = await conn
      .sendRequest("textDocument/hover", { textDocument: { uri }, position })
      .catch(() => null);
    if (result && !/: any\b/.test(JSON.stringify(result.contents))) return result;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
  }
  return null;
}

/** The router writes "route <file> -> <server>" to stderr for each file. */
function routedServer() {
  const route = routerLog
    .split("\n")
    .find((l) => l.includes(`route ${file} -> `));
  return route?.split(" -> ")[1].trim() ?? null;
}
