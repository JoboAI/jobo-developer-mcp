#!/usr/bin/env node
// Builds the two ZIP files for the plugin directories into plugins/dist/ (not in git).
// It writes files and nothing else: no upload, no network.
//
//   node plugins/pack.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "dist");
// A fixed date, so that the same files always make the same ZIP.
const DATE = new Date("2026-01-01T00:00:00Z");

const PACKAGES = [
  { from: "claude-code/jobo-dev-mcp", manifest: ".claude-plugin/plugin.json", label: "claude-code" },
  // The upload needs the sign-in settings in mcp.json. Codex 0.179 drops a server that has
  // them, so the folder people install from goes without.
  { from: "codex/jobo-dev", manifest: "plugin.json", label: "codex", replace: { "mcp.json": "codex/submission/mcp.json" } },
];

mkdirSync(out, { recursive: true });
for (const { from, manifest, label, replace = {} } of PACKAGES) {
  const { name, version } = JSON.parse(readFileSync(join(here, from, manifest), "utf8"));
  const zip = join(out, `${name}-${version}-${label}.zip`);
  const stage = mkdtempSync(join(tmpdir(), "jobo-plugin-"));
  try {
    cpSync(join(here, from), stage, { recursive: true, filter: (file) => !file.endsWith(".DS_Store") });
    for (const [to, source] of Object.entries(replace)) cpSync(join(here, source), join(stage, to));
    const files = readdirSync(stage, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath ?? entry.path, entry.name).slice(stage.length + 1))
      .sort();
    for (const file of files) utimesSync(join(stage, file), DATE, DATE);
    rmSync(zip, { force: true });
    // -X leaves out owner and other extra fields; -D leaves out folder entries.
    execFileSync("zip", ["-q", "-X", "-D", zip, ...files], { cwd: stage, env: { ...process.env, TZ: "UTC" } });
    console.log(`${zip}  (${files.length} files)`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
