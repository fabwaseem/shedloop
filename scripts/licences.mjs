// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Waseem Anjum
// Writes THIRD-PARTY-NOTICES.txt: every part by others that ships on any of the
// systems, with its licence text. Stops when a licence is not on the list of
// those that may be combined with AGPL-3.0.
//
//   node scripts/licences.mjs           write the file
//   node scripts/licences.mjs --check   only compare
import { execFileSync, execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(resolve(root, p), "utf8").replace(/\r\n/g, "\n").trim();
const FINE =
  /^(MIT|MIT-0|Apache-2\.0( WITH LLVM-exception)?|BSD-[23]-Clause|0BSD|ISC|Zlib|Unicode-3\.0|MPL-2\.0|CC0-1\.0|BSL-1\.0|Unlicense|OFL-1\.1|CDLA-Permissive-2\.0|BlueOak-1\.0\.0)$/;
/** One allowed licence is enough for OR; AND needs all of them. */
const fine = (l) =>
  (l ?? "")
    .replaceAll("/", " OR ")
    .split(/ AND /)
    .every((part) => part.replace(/[()]/g, "").split(/ OR /).some((x) => FINE.test(x.trim())));

const targets = ["x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu", "aarch64-apple-darwin"];
const crates = new Map();
for (const target of targets) {
  const meta = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target], {
      cwd: resolve(root, "src-tauri"),
      maxBuffer: 1 << 28,
    }),
  );
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  // Follow normal dependencies only: build and test tools do not ship.
  const seen = new Set();
  const walk = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    const p = packages.get(id);
    if (p.name !== "shedloop") crates.set(id, { name: p.name, version: p.version, license: p.license, url: p.repository, authors: p.authors.map((a) => a.replace(/ ?<.*?>/, "")).join(", "), dir: dirname(p.manifest_path) });
    for (const d of nodes.get(id)?.deps ?? []) if (d.dep_kinds.some((k) => k.kind === null)) walk(d.pkg);
  };
  walk(meta.resolve.root);
}
const npm = Object.values(JSON.parse(execSync("pnpm licenses list --prod --json", { cwd: root, encoding: "utf8" })))
  .flat()
  .map((p) => ({ name: p.name, version: p.versions.join(", "), license: p.license, url: p.homepage, dir: p.paths[0] }));

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1);
const all = [...npm.sort(byName), ...[...crates.values()].sort(byName)];
const odd = all.filter((p) => !fine(p.license));
if (odd.length) {
  for (const p of odd) console.error(`Not known to fit AGPL-3.0: ${p.name} ${p.version}, ${p.license}`);
  process.exit(1);
}

/** The licence files of a package. Of several to choose from, the shortest: MIT before Apache. */
function text(p) {
  if (!existsSync(p.dir)) return "";
  const names = readdirSync(p.dir).filter((n) => /^(licen[sc]e|copying|unlicense|notice)/i.test(n) && !/\.(json|spdx|rs|js)$/i.test(n));
  const files = names.flatMap((n) => {
    try {
      return [[n, readFileSync(resolve(p.dir, n), "utf8").replace(/\r\n/g, "\n").trim()]];
    } catch {
      return [];
    }
  });
  const notice = files.filter(([n]) => /^notice/i.test(n)).map(([, t]) => t);
  const rest = files.filter(([n, t]) => !/^notice/i.test(n) && t).map(([, t]) => t);
  const chosen = / AND /.test(p.license) ? rest : rest.sort((a, b) => a.length - b.length).slice(0, 1);
  return [...chosen, ...notice].join("\n\n");
}
const MIT = `Copyright (c) the authors named above

${read("src-tauri/assets/licences/onnxruntime-LICENSE.txt").replace(/^[\s\S]*?(?=Permission is)/, "")}`;
const bsd = (who) => `Copyright (c) ${who}. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

   * Redistributions of source code must retain the above copyright notice, this
     list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above copyright notice,
     this list of conditions and the following disclaimer in the documentation
     and/or other materials provided with the distribution.
   * The name of ${who}, or the names of its contributors may not be used to
     endorse or promote products derived from this software without specific
     prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR
ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON
ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
const groups = new Map();
for (const p of all) {
  const t = text(p);
  groups.set(t, [...(groups.get(t) ?? []), p]);
}
const line = (p) => `${p.name} ${p.version} (${p.license})${p.url ? `, ${p.url}` : ""}`;
const rule = "=".repeat(78);
const part = (title, body) => [rule, title, rule, "", body, ""].join("\n");
const out = [
  "Shedloop contains work by others. Each part keeps its own licence, given below.\n",
  part(
    "Spleeter 4-stem separation model, by Deezer (MIT)\nhttps://github.com/deezer/spleeter\nConverted to ONNX with 16-bit weights; otherwise unchanged.",
    read("src-tauri/assets/licences/Spleeter-LICENSE.txt"),
  ),
  part(
    "Signalsmith Stretch, by Signalsmith Audio (MIT)\nhttps://signalsmith-audio.co.uk/code/stretch/\nOne constant changed: maxCleanStretch is 5 instead of 2.",
    read("src-tauri/vendor/signalsmith/LICENSE-stretch.txt"),
  ),
  part("Signalsmith Linear, by Signalsmith Audio (MIT)", read("src-tauri/vendor/signalsmith/signalsmith-linear/LICENSE.txt")),
  part(
    "ONNX Runtime 1.31, by Microsoft (MIT)\nhttps://github.com/microsoft/onnxruntime\nThe parts it contains are listed in onnxruntime-notices.txt, which is installed\nin the folder licences next to this file.",
    read("src-tauri/assets/licences/onnxruntime-LICENSE.txt"),
  ),
  ...[...groups].filter(([t]) => t).map(([t, ps]) => part(ps.map(line).join("\n"), t)),
  part("WebView2 loader, by Microsoft (Windows only)\nLinked through webview2-com-sys", bsd("Microsoft Corporation")),
  part(
    "Packages that carry no licence file of their own",
    [
      (groups.get("") ?? []).map((p) => `${line(p)}${p.authors ? `, by ${p.authors}` : ""}`).join("\n"),
      "Those under MIT:",
      MIT,
      "Those under BSD-3-Clause:",
      bsd("the authors"),
    ].join("\n\n"),
  ),
  part("Apache License 2.0, for the packages above that use it", read("src-tauri/assets/licences/Apache-2.0.txt")),
  part("Mozilla Public License 2.0, for the packages above that use it", read("src-tauri/assets/licences/MPL-2.0.txt")),
].join("\n");
const file = resolve(root, "THIRD-PARTY-NOTICES.txt");
if (process.argv.includes("--check")) {
  if (!existsSync(file) || readFileSync(file, "utf8").replace(/\r\n/g, "\n") !== out) {
    console.error("THIRD-PARTY-NOTICES.txt is out of date. Run: node scripts/licences.mjs");
    process.exit(1);
  }
} else writeFileSync(file, out);
console.log(`${crates.size} Rust and ${npm.length} npm packages, all with licences that fit AGPL-3.0.`);
