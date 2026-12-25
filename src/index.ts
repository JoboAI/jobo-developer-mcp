#!/usr/bin/env node
/**
 * Jobo developer MCP server.
 *
 * The third Jobo MCP server, and the one for people writing code. The
 * job-search server (`../mcp`, jobs-mcp.jobo.world) is for assistants answering
 * a job seeker; the analytics server (mcp.jobo.world) runs SQL. This one sits
 * in a coding agent while a developer builds against the REST API, and answers
 * "which id, which value, which field": company ids, occupations, filter
 * values, the filter contract, and a checked request body. It never searches.
 *
 * It is also where a developer fills their Managed Feed from the same chat:
 * match a list of companies, add the ones Jobo has, request the ones it does not.
 * And where they build saved feeds: try conditions, save, change and delete them.
 *
 * Same stack as the job-search server: Streamable HTTP on one `/mcp` endpoint,
 * stateless, both protocol eras, and the same sign-in. An API key in a static
 * header still works for the lookups, for a CI job or a client with no sign-in.
 *
 * Local mode: `--stdio` serves the same tools over stdin and stdout, for a
 * client that starts the server as a child process and for a directory that
 * builds and inspects one. The key is then the `JOBO_API_KEY` environment
 * variable; nothing listens on a port, and there is no sign-in.
 */

import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

import express from "express";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import {
  API_KEYS_URL,
  API_KEY_ENV,
  FEEDS_SCOPE,
  LOOKUP_SCOPE,
  MANAGED_SCOPE,
  SCOPES,
  STDIO,
  apiKeyFromHeaders,
  isAccessToken,
  lacksScope,
  tokenExpiry,
} from "./auth.js";
import {
  AUTH_SERVER_ISSUER,
  ENDPOINT_URL,
  PORT,
  PROTOCOL_VERSIONS,
  PUBLIC_URL,
  REGISTRY_NAME,
  RESOURCE_METADATA_URL,
  SERVER_DESCRIPTION,
  SERVER_ICONS,
  SERVER_NAME,
  SERVER_TITLE,
  SERVER_VERSION,
  SERVER_WEBSITE,
} from "./config.js";
import {
  AI_CATALOG_MEDIA_TYPE,
  SERVER_CARD_MEDIA_TYPE,
  buildAiCatalog,
  buildServerCard,
  etagMatches,
  serverCardUrl,
} from "./discovery.js";
import { rejectedKeys } from "./rejected-keys.js";
import { type ToolEntry, buildServer, toolEntry } from "./server.js";
import { apiBaseUrl, forwardedFor } from "./upstream.js";

// ─────────────────────────────────────────────────────────────────────────────
//  Who is calling
//
//  Connecting takes a sign-in or an API key: the handshake is refused with a
//  real HTTP 401 when it has neither, and so is a tool that needs one. Clients
//  start a sign-in from the status and its challenge, not from an error inside a
//  200, and they decide how a server signs people in when it is added. One that
//  answers the handshake openly is saved as needing no sign-in, and its account
//  tools can then never work. The same 401 answers a token that has expired or
//  that the API refused a moment ago; one not granted what the tool needs gets a
//  403.
//
//  `tools/list` and the five contract tools are the same for every caller and
//  touch no upstream, so a stateless call that skips the handshake is answered
//  with no credential. The website's assistant reads the tool list that way.
//
//  That is all this gate decides. It does not verify a token's signature: the
//  Jobo API does, against the issuer, the audience and the scope, and a second
//  validator here could only drift from it.
//
//  The credential is read from the current request and handed to the tool call
//  as `ctx.http.authInfo.token`; it is forwarded to the Jobo API, never stored
//  and never logged. (One the API refuses is remembered for a minute, as a hash
//  only: `rejected-keys.ts`.) What a call runs on is decided in one place:
//  `resolveCaller` in `auth.ts`.
// ─────────────────────────────────────────────────────────────────────────────

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthInfo;
    }
  }
}

type Challenge = "invalid_request" | "invalid_token" | "insufficient_scope";

const PERMISSIONS = {
  [LOOKUP_SCOPE]: "look up companies, filters and locations",
  [MANAGED_SCOPE]: "manage your companies",
  [FEEDS_SCOPE]: "manage your saved feeds",
};

/** Offer every permission on connection. On a partial grant, ask only for the missing ones. */
function challenge(res: express.Response, error: Challenge, description: string, scopes: readonly string[] = SCOPES): void {
  res
    .status(error === "insufficient_scope" ? 403 : 401)
    .header(
      "WWW-Authenticate",
      `Bearer realm="${PUBLIC_URL}", error="${error}", error_description="${description}", ` +
        `resource_metadata="${RESOURCE_METADATA_URL}", scope="${scopes.join(" ")}"`,
    )
    .json({ error, error_description: description });
}

type Message = { method?: unknown; params?: { name?: unknown } } | null | undefined;

/** The JSON-RPC messages in this request. A 2025-era body can be a batch. */
function messagesIn(body: unknown): Message[] {
  return (Array.isArray(body) ? body : [body]) as Message[];
}

/** How a client opens a connection, in the 2025 and the 2026 protocol. */
const HANDSHAKES: unknown[] = ["initialize", "server/discover"];

function toolsCalled(messages: Message[]): ToolEntry[] {
  return messages
    .filter((message) => message?.method === "tools/call")
    .map((message) => toolEntry(message?.params?.name))
    .filter((entry) => entry !== undefined);
}

function authenticate(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const sent = apiKeyFromHeaders(req.headers);
  const messages = messagesIn(req.body);
  const called = toolsCalled(messages);
  if (!sent) {
    // ChatGPT probes /mcp before sending a JSON-RPC request. The SDK would
    // answer an empty POST with 415 and omit the challenge that guides scope selection.
    const probe = req.method === "POST" && (!req.body || Object.keys(req.body).length === 0);
    const connecting = probe || messages.some((message) => HANDSHAKES.includes(message?.method));
    if (connecting || called.some((entry) => entry.access !== "none")) {
      const orKey = called.some((entry) => entry.access === "sign-in")
        ? ""
        : ` Or send a Jobo API key as a Bearer token: ${API_KEYS_URL}`;
      challenge(res, "invalid_request", `Sign in to Jobo to use this ${connecting ? "server" : "tool"}.${orKey}`);
      return;
    }
    next();
    return;
  }

  if (isAccessToken(sent)) {
    const expires = tokenExpiry(sent);
    if (expires !== null && expires * 1000 <= Date.now()) {
      challenge(res, "invalid_token", "The access token has expired");
      return;
    }
    if (rejectedKeys.rejection(sent) !== undefined) {
      challenge(res, "invalid_token", "The access token was rejected");
      return;
    }
    const required = called.flatMap((entry) => (entry.access === "none" ? [] : [entry.scope]));
    const missing = SCOPES.filter((scope) => required.includes(scope) && lacksScope(sent, scope));
    if (missing.length > 0) {
      const permissions = missing.map((scope) => PERMISSIONS[scope]).join(" and ");
      challenge(res, "insufficient_scope", `Sign in again and allow this app to ${permissions}`, missing);
      return;
    }
  }

  // The caller's address rides along, so the API's per-address throttle on
  // refused credentials counts this caller and not this server (see
  // `forwardedFor` in `upstream.ts`).
  const caller = forwardedFor(req.headers["x-forwarded-for"], req.socket.remoteAddress);
  req.auth = { token: sent, clientId: "", scopes: [], ...(caller ? { extra: { forwardedFor: caller } } : {}) };
  next();
}

// ─────────────────────────────────────────────────────────────────────────────
//  HTTP server
// ─────────────────────────────────────────────────────────────────────────────

export const app = express();

const iconPath = fileURLToPath(new URL("../icon.png", import.meta.url));
app.get("/icon.png", (_req, res) => {
  res.set("Access-Control-Allow-Origin", "*").sendFile(iconPath, { maxAge: "1h" });
});

app.use(express.json({ limit: "1mb" }));

// Server Card (SEP-2127) and the AI Catalog pointing at it: who the server is
// and where to connect, for a client that has not connected yet. Identity and
// the endpoint URL only, no tools and no credentials. The CORS and cache
// headers are the ones the card's discovery doc asks for.
function publicDocument(mediaType: string, document: object): express.RequestHandler {
  const body = JSON.stringify(document);
  const etag = `"${createHash("sha256").update(body).digest("base64url").slice(0, 27)}"`;
  return (req, res) => {
    res.set({
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET",
      "Access-Control-Allow-Headers": "Content-Type, If-None-Match",
      "Access-Control-Expose-Headers": "ETag",
      "Cache-Control": "public, max-age=3600",
      ETag: etag,
    });
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    if (etagMatches(req.headers["if-none-match"], etag)) {
      res.status(304).end();
      return;
    }
    res.type(mediaType).send(body);
  };
}

const serverCard = publicDocument(
  SERVER_CARD_MEDIA_TYPE,
  buildServerCard({
    name: REGISTRY_NAME,
    title: SERVER_TITLE,
    version: SERVER_VERSION,
    description: SERVER_DESCRIPTION,
    websiteUrl: SERVER_WEBSITE,
    icons: SERVER_ICONS,
    endpointUrl: ENDPOINT_URL,
    protocolVersions: PROTOCOL_VERSIONS,
  }),
);
const aiCatalog = publicDocument(AI_CATALOG_MEDIA_TYPE, buildAiCatalog(REGISTRY_NAME, serverCardUrl(ENDPOINT_URL)));
// `/mcp/server-card` is the reserved location: the card sits under the endpoint
// it describes, as its own route.
app.get("/mcp/server-card", serverCard);
app.options("/mcp/server-card", serverCard);
app.get("/.well-known/ai-catalog.json", aiCatalog);
app.options("/.well-known/ai-catalog.json", aiCatalog);

// Where a client reads how to sign in (RFC 9728). Served at the bare well-known
// path and under the endpoint's own, because clients look in both.
const resourceMetadata: express.RequestHandler = (_req, res) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" }).json({
    resource: PUBLIC_URL,
    resource_name: SERVER_TITLE,
    authorization_servers: [AUTH_SERVER_ISSUER],
    bearer_methods_supported: ["header"],
    scopes_supported: SCOPES,
  });
};
app.get("/.well-known/oauth-protected-resource", resourceMetadata);
app.get("/.well-known/oauth-protected-resource/mcp", resourceMetadata);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", server: `${SERVER_NAME}-mcp`, version: SERVER_VERSION });
});

// One factory, one endpoint, both protocol eras: `createMcpHandler` serves the
// 2026-07-28 revision (natively stateless — no handshake, no sessions) and,
// via its default `legacy: 'stateless'` fallback, answers 2025-era clients
// through a fresh server and transport per request. No session map, so a
// restart strands nobody and the deployment is not pinned to one replica.
// Method semantics (legacy GET/DELETE → 405) are owned by the handler.
// `toNodeHandler` forwards `req.auth` as the pass-through authInfo that tool
// handlers read via `ctx.http.authInfo`.
const mcpHandler = createMcpHandler(buildServer, {
  onerror: (err) => console.error("MCP request handling failed:", err),
});
const handleMcp = toNodeHandler(mcpHandler, {
  onerror: (err) => console.error("MCP request handling failed:", err),
});
app.all("/mcp", authenticate, (req, res) => {
  void handleMcp(req, res, req.body);
});

// Local mode. stdout carries the protocol, so the one start-up line goes to
// stderr, where a client shows it in its server log.
if (STDIO) {
  serveStdio(buildServer, { onerror: (err) => console.error("MCP request handling failed:", err) });
  console.error(
    `Jobo developer MCP server on stdio (${
      process.env[API_KEY_ENV]?.trim() ? "API key set" : `no ${API_KEY_ENV}: the three find_ tools will ask for one`
    }).`,
  );
}

// Skipped under test, which imports `app` directly, and in local mode.
if (!STDIO && process.env.NODE_ENV !== "test") {
  app.listen(PORT, () => {
    console.log(`Jobo developer MCP server listening on :${PORT}`);
    console.log(`  Public URL:    ${PUBLIC_URL}`);
    console.log(`  Upstream API:  ${apiBaseUrl()}`);
    console.log(`  Auth:          a Jobo sign-in at ${AUTH_SERVER_ISSUER} to connect, or an API key for the find_ tools`);
    console.log(`  Server card:   ${serverCardUrl(ENDPOINT_URL)}`);
  });
}
