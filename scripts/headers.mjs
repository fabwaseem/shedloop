// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Checks that every hand-written source file names its licence and author.
//
//   node scripts/headers.mjs         check
//   node scripts/headers.mjs --fix   add what is missing
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const LINES = ["SPDX-License-Identifier: AGPL-3.0-only", "Copyright (C) 2026 Waseem Anjum"];
const slashes = LINES.map((l) => `// ${l}`).join("\n");
const hashes = LINES.map((l) => `# ${l}`).join("\n");
const STYLE = {
  ".rs": slashes,
  ".ts": slashes,
  ".tsx": slashes,
  ".mjs": slashes,
  ".cpp": slashes,
  ".py": hashes,
  ".css": `/*\n * ${LINES.join("\n * ")}\n */`,
  ".html": `<!--\n  ${LINES.join("\n  ")}\n-->`,
};
// Built, downloaded, or by others.
const SKIP = /^(node_modules|dist|release|target|gen|assets|signalsmith-linear|\..*)$/;
function* sources(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory() && !SKIP.test(e.name)) yield* sources(p);
    else if (e.isFile() && STYLE[extname(e.name)]) yield p;
  }
}
let count = 0;
const bare = [];
for (const p of sources(root)) {
  count++;
  const text = readFileSync(p, "utf8").replace(/\r\n/g, "\n");
  // These must stay on the first line.
  const first = text.match(/^(#!.*|<!doctype html>)\n/i)?.[0] ?? "";
  const want = STYLE[extname(p)];
  if (text.slice(first.length).startsWith(`${want}\n`)) continue;
  bare.push(p);
  if (process.argv.includes("--fix")) writeFileSync(p, `${first}${want}\n${text.slice(first.length)}`);
}
if (bare.length && !process.argv.includes("--fix")) {
  console.error(`Without a licence header:\n${bare.join("\n")}\nRun: node scripts/headers.mjs --fix`);
  process.exit(1);
}
console.log(bare.length ? `Added ${bare.length} headers.` : `${count} files, all with a licence header.`);
