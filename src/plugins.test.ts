import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { SCOPES } from "./auth.js";
import { TOOL_CATALOG } from "./server.js";

// ─────────────────────────────────────────────────────────────────────────────
//  The Claude Code and Codex plugins in `plugins/`, held to this server and to
//  the limits their directories publish. A tool that is renamed here breaks a
//  skill there, and nothing else would say so.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CLAUDE = join(ROOT, "plugins/claude-code/jobo-dev-mcp");
const CODEX = join(ROOT, "plugins/codex/jobo-dev");
const PACKAGES = { "Claude Code": CLAUDE, Codex: CODEX };
const SKILLS = ["jobo-api-integration", "jobo-company-feeds"];

const text = (...path: string[]): string => readFileSync(join(...path), "utf8");
const json = (...path: string[]): any => JSON.parse(text(...path));
const filesIn = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => !lstatSync(join(folder, file)).isDirectory()).sort();

const claude = json(CLAUDE, ".claude-plugin/plugin.json");
const codex = json(CODEX, "plugin.json");
const listing = codex.extensions["com.openai"].interface;
const review = codex.extensions["com.openai"].review;
const claudeServers = json(CLAUDE, ".mcp.json").mcpServers;
const codexServers = json(CODEX, "mcp.json").mcpServers;
const submissionServers = json(ROOT, "plugins/codex/submission/mcp.json").mcpServers;
const endpoint = json(ROOT, "server.json").remotes[0].url;

/** The width and height a PNG says it has. */
function pngSize(file: string): [number, number] {
  const bytes = readFileSync(file);
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG", `${file} is not a PNG`);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

describe("the coding-agent plugins", () => {
  it("connect to this server and to nothing else", () => {
    for (const servers of [claudeServers, codexServers, submissionServers]) {
      assert.deepEqual(Object.keys(servers), ["jobo-dev"]);
      assert.equal(servers["jobo-dev"].url, endpoint);
      assert.equal(servers["jobo-dev"].headers, undefined);
    }
    assert.equal(claudeServers["jobo-dev"].type, "http");
    assert.equal(codexServers["jobo-dev"].type, "streamable-http");
  });

  it("install in Codex without the sign-in settings the upload needs", () => {
    // Codex 0.179 drops a server whose entry has `extensions`, and then the plugin has no tools.
    assert.equal(codexServers["jobo-dev"].extensions, undefined);
    const { extensions, ...rest } = submissionServers["jobo-dev"];
    assert.deepEqual(rest, codexServers["jobo-dev"]);
    const { auth } = extensions["com.openai"];
    assert.equal(auth.type, "oauth");
    assert.deepEqual(auth.client, { mode: "dcr" });
    for (const url of [auth.authorizationUrl, auth.tokenUrl, auth.registrationUrl]) assert.match(url, /^https:\/\/enterprise\.jobo\.world\/connect\//);
    // Without offline_access there is no refresh token, and the user signs in again every few hours.
    assert.deepEqual(auth.defaultScopes, [...SCOPES, "offline_access"]);
  });

  it("hold only the files a plugin of theirs may have", () => {
    const shared = ["LICENSE", "README.md", ...SKILLS.map((skill) => `skills/${skill}/SKILL.md`)];
    assert.deepEqual(filesIn(CLAUDE), [...shared, ".claude-plugin/plugin.json", ".mcp.json", "assets/icon.png"].sort());
    assert.deepEqual(
      filesIn(CODEX),
      [...shared, "plugin.json", "mcp.json", "assets/icon.svg", "assets/logo.png", "assets/logo-dark.png"].sort(),
    );
    for (const folder of Object.values(PACKAGES)) {
      for (const file of filesIn(folder)) {
        const { size } = lstatSync(join(folder, file));
        assert.ok(!lstatSync(join(folder, file)).isSymbolicLink(), `${file} is a link`);
        assert.ok(size > 0 && size < 256 * 1024, `${file} is ${size} bytes`);
      }
    }
  });

  it("hold no key and tell nobody to paste one", () => {
    for (const folder of [...Object.values(PACKAGES), join(ROOT, "plugins/codex/submission")]) {
      for (const file of filesIn(folder).filter((name) => /\.(json|md|svg)$/.test(name))) {
        assert.doesNotMatch(text(folder, file), /jbe_(live|test)_|JOBO_API_KEY|Bearer |client_?secret/i, file);
      }
    }
  });

  it("have the names and versions their directories accept", () => {
    assert.equal(claude.name, "jobo-dev-mcp");
    assert.equal(claude.displayName, "Jobo Dev MCP");
    assert.equal(codex.name, "jobo-dev");
    assert.equal(listing.displayName, "Jobo Dev");
    // OpenAI refuses a product name with "MCP" or "Plugin" added to it.
    assert.doesNotMatch(`${codex.name} ${listing.displayName}`, /mcp|plugin/i);
    for (const manifest of [claude, codex]) {
      assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
      assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
      assert.equal(manifest.author.name, "Jobo AI");
      assert.equal(manifest.license, "MIT");
    }
    assert.equal(claude.version, codex.version);
    // Both lists sit at the top, where the apps look when someone adds this repository by name.
    const claudeList = json(ROOT, ".claude-plugin/marketplace.json").plugins;
    const codexList = json(ROOT, ".agents/plugins/marketplace.json").plugins;
    assert.deepEqual(claudeList.map((plugin: { name: string }) => plugin.name), [claude.name]);
    assert.deepEqual(codexList.map((plugin: { name: string }) => plugin.name), [codex.name]);
    assert.equal(join(ROOT, claudeList[0].source), CLAUDE);
    assert.equal(join(ROOT, codexList[0].source.path), CODEX);
    // Claude names a plugin's tool mcp__plugin_<plugin>_<server>__<tool> and takes 64 characters.
    for (const tool of Object.keys(TOOL_CATALOG)) {
      const full = `mcp__plugin_${claude.name}_jobo-dev__${tool}`;
      assert.ok(full.length <= 64, `${full} is ${full.length} characters`);
    }
  });

  it("keep OpenAI's listing within its limits", () => {
    assert.ok(listing.shortDescription.length <= 30);
    assert.ok(listing.longDescription.length <= 4000);
    assert.ok(listing.developerName.length <= 80);
    assert.ok(listing.capabilities.length <= 20);
    for (const capability of listing.capabilities) assert.ok(capability.length <= 120);
    assert.ok(listing.defaultPrompt.length <= 3);
    assert.equal(new Set(listing.defaultPrompt).size, listing.defaultPrompt.length);
    for (const prompt of listing.defaultPrompt) assert.ok(prompt.length <= 128, prompt);
    assert.ok(codex.keywords.length <= 25);
    for (const field of ["websiteURL", "supportURL", "privacyPolicyURL", "termsOfServiceURL"]) {
      assert.match(listing[field], /^https:\/\/jobo\.world/, field);
    }
    // A price in a listing is refused, and it would go stale.
    for (const copy of [codex.description, listing.shortDescription, listing.longDescription, ...listing.capabilities]) {
      assert.doesNotMatch(copy, /\$|\bfree\b|credit|discount|%/i, copy);
    }
  });

  it("bring OpenAI's five positive and three negative test cases, for tools that exist", () => {
    assert.equal(review.test_cases.positive.length, 5);
    assert.equal(review.test_cases.negative.length, 3);
    for (const test of review.test_cases.positive) {
      assert.ok(test.description && test.prompt && test.expected_behavior);
      assert.ok(test.tools_triggered in TOOL_CATALOG, test.tools_triggered);
      // A reviewer runs these on a real account.
      assert.ok(!["request_new_companies", "add_companies", "update_feed", "delete_feed"].includes(test.tools_triggered));
    }
    for (const test of review.test_cases.negative) assert.ok(test.description && test.prompt);
  });

  it("leave the owner's declarations to the owner", () => {
    assert.equal(review.commerce, undefined);
    assert.equal(review.test_credentials, undefined);
    assert.equal(review.reviewer_instructions, undefined);
    assert.equal(review.demo_recording_url, undefined);
  });

  it("have square icons of a size both directories take", () => {
    for (const file of [join(CLAUDE, "assets/icon.png"), join(CODEX, "assets/logo.png"), join(CODEX, "assets/logo-dark.png")]) {
      assert.deepEqual(pngSize(file), [512, 512]);
      assert.deepEqual(readFileSync(file), readFileSync(join(ROOT, "icon.png")));
    }
    assert.equal(claude.icon, "./assets/icon.png");
    for (const path of [listing.logo, listing.logoDark, listing.composerIcon]) assert.ok(existsSync(join(CODEX, path)), path);
    const [, width, height] = /viewBox="0 0 (\d+) (\d+)"/.exec(text(CODEX, "assets/icon.svg")) ?? [];
    assert.ok(width && width === height, "the composer icon is not square");
    assert.doesNotMatch(text(CODEX, "assets/icon.svg"), /<script|href=|@import/i);
  });

  it("give both agents the same skills", () => {
    for (const skill of SKILLS) {
      const body = text(CLAUDE, "skills", skill, "SKILL.md");
      assert.equal(text(CODEX, "skills", skill, "SKILL.md"), body, `${skill} differs between the two plugins`);
      const [, name, description] = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(body) ?? [];
      assert.equal(name, skill);
      assert.ok(description && description.length <= 1024);
    }
  });

  it("name only tools and fields this server has", () => {
    const source = ["server.ts", "companies.ts", "feeds.ts", "format.ts", "contract.ts"].map((file) => text(ROOT, "src", file)).join("\n");
    const named = new Set<string>();
    for (const folder of Object.values(PACKAGES)) {
      for (const file of filesIn(folder).filter((name) => name.endsWith(".md"))) {
        for (const [, word] of text(folder, file).matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) named.add(word!);
      }
    }
    const verbs = /^(find|list|describe|build|match|add|request|check|get|preview|create|update|delete|remove|search)_/;
    for (const word of named) {
      if (verbs.test(word)) assert.ok(word in TOOL_CATALOG, `a plugin names the tool ${word}, which this server does not have`);
      else assert.match(source, new RegExp(`\\b${word}\\b`), `a plugin names ${word}, which this server does not know`);
    }
    // Every tool that changes the account is explained, so that none is found by accident.
    for (const tool of ["add_companies", "request_new_companies", "create_feed", "update_feed", "delete_feed"]) assert.ok(named.has(tool), tool);
  });

  it("carry a readme and the licence", () => {
    for (const [product, folder] of Object.entries(PACKAGES)) {
      const readme = text(folder, "README.md");
      assert.ok(readme.split(/\s+/).length >= 40);
      assert.ok(readme.includes(product));
      assert.ok(readme.includes(endpoint));
      assert.equal(text(folder, "LICENSE"), text(ROOT, "LICENSE"));
    }
  });
});
