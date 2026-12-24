/**
 * Who a tool call is made as.
 *
 * Two ways in, on one header. A signed-in user's client sends an OAuth access
 * token, which carries the permissions they chose. A developer may send a Jobo API key
 * instead, which runs the lookups and nothing on the account: its companies and
 * its saved feeds each need a permission their owner approved on the consent
 * screen, and a key pasted into a config file never went through one. Tools that
 * answer from the shared filter contract look at neither.
 *
 * `resolveCaller` is the one function that decides what a call runs on.
 *
 * In local mode (`--stdio`) there is no HTTP request, no header and no sign-in:
 * an MCP client starts the server as a child process, and the key is the
 * `JOBO_API_KEY` environment variable it set for that process. `callerCredential`
 * is the one place that picks between the two.
 *
 * Pure and dependency-light so the rules can be unit-tested without a socket.
 */

import { isValidApiKeyFormat } from "@jobo-ai/connector-core";

/** Where a developer creates a key. */
export const API_KEYS_URL = "https://enterprise.jobo.world/api-keys";

/** The environment variable the setup snippets read the key from; `jobo-cli` reads the same one. */
export const API_KEY_ENV = "JOBO_API_KEY";

/** Matching, adding and requesting companies. The API refuses a token without it. */
export const MANAGED_SCOPE = "managed:write";

/** Reading, creating, changing and deleting the account's saved feeds. */
export const FEEDS_SCOPE = "feeds:write";

/** The lookups, as the job-search server names them: one sign-in covers both. */
export const LOOKUP_SCOPE = "jobs:read";

/** What a sign-in asks for. One consent screen, for every tool here. */
export const SCOPES = [LOOKUP_SCOPE, MANAGED_SCOPE, FEEDS_SCOPE] as const;

/** Local mode: MCP over stdin and stdout, started by the client as a child process. */
export const STDIO = process.argv.includes("--stdio");

type HeaderValue = string | string[] | undefined;

function first(value: HeaderValue): string | undefined {
  const text = Array.isArray(value) ? value[0] : value;
  const trimmed = text?.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * The key an MCP client sent with this request, or undefined when it sent none.
 *
 * `Authorization: Bearer <key>` is the documented form. Two near-misses are
 * taken as well, because both are what a developer types from habit and
 * neither can be mistaken for anything else: the key with no `Bearer` in front
 * of it, and `X-Api-Key`, the header the REST API itself reads.
 */
export function apiKeyFromHeaders(headers: { authorization?: HeaderValue; "x-api-key"?: HeaderValue }): string | undefined {
  const authorization = first(headers.authorization);
  if (authorization) {
    const bearer = /^Bearer(?:\s+(\S+))?$/i.exec(authorization);
    if (bearer?.[1]) return bearer[1];
    // A lone "Bearer" is a header with the key left out, not a key.
    if (!bearer && !/\s/.test(authorization)) return authorization;
  }
  return first(headers["x-api-key"]);
}

/** Who the API is asked as. The two are sent in different headers, to different routes. */
export type Credential = { kind: "apiKey"; key: string } | { kind: "oauth"; token: string };

/**
 * Whether a header value is an OAuth access token rather than an API key: a JWT,
 * three or more dot-separated parts. An API key has no dot, and neither has the
 * unexpanded `${JOBO_API_KEY}` that `resolveCaller` explains.
 */
export function isAccessToken(value: string): boolean {
  return /^[\w-]+(\.[\w-]*){2,4}$/.test(value);
}

/**
 * What the caller supplied, before any check: the request's header over HTTP,
 * the process environment in local mode.
 */
export function callerCredential(headerValue: string | undefined, local: boolean = STDIO): string | undefined {
  return local ? process.env[API_KEY_ENV] : headerValue;
}

/** A claim of a JWT, read WITHOUT verifying it. Only the API's own check grants anything. */
function claims(token: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** When a token expires, in seconds; null when it does not say, and the API decides. */
export function tokenExpiry(token: string): number | null {
  const exp = claims(token)?.exp;
  return typeof exp === "number" ? exp : null;
}

/**
 * Whether a token says what it was granted and `scope` is not in it. Unreadable
 * is not a no: the token then goes to the API, which decides.
 */
export function lacksScope(token: string, scope: string): boolean {
  const granted = claims(token)?.scope;
  if (typeof granted === "string") return !granted.split(" ").includes(scope);
  return Array.isArray(granted) && !granted.includes(scope);
}

/** A tool that works on the account was called with an API key, or in local mode. */
export class SignInRequiredError extends Error {
  constructor() {
    super("This tool needs a Jobo sign-in.");
    this.name = "SignInRequiredError";
  }
}

/** Why a live lookup could not get a key to run on. */
export class ApiKeyError extends Error {
  constructor(
    /** `missing`: the request carried no key. `malformed`: it carried something that is not one. */
    readonly reason: "missing" | "malformed",
  ) {
    super(reason === "missing" ? "No Jobo API key on the request." : "The value sent as the Jobo API key is not one.");
    this.name = "ApiKeyError";
  }
}

/**
 * What a live call runs on. Every tool that reaches the Jobo API gets its
 * credential here and nowhere else.
 *
 * The key's shape check is the one every Jobo connector runs before its first
 * request (`isValidApiKeyFormat` from the shared contract). Here it also
 * catches the commonest config mistake: a `${JOBO_API_KEY}` placeholder the
 * client never expanded, which would otherwise come back as a bare 401.
 */
export function resolveCaller(sent: string | undefined, signInOnly = false): Credential {
  const value = sent?.trim();
  if (value && !STDIO && isAccessToken(value)) return { kind: "oauth", token: value };
  if (signInOnly) throw new SignInRequiredError();
  if (!value) throw new ApiKeyError("missing");
  if (!isValidApiKeyFormat(value)) throw new ApiKeyError("malformed");
  return { kind: "apiKey", key: value };
}

/** How to sign in, for the clients this server is mostly used from. */
export function signInHint(endpointUrl: string): string {
  return [
    "Claude Code:",
    `  claude mcp add --transport http jobo-developer ${endpointUrl}`,
    "  claude mcp login jobo-developer",
    "Codex:",
    `  codex mcp add jobo-developer --url ${endpointUrl}`,
    "  codex mcp login jobo-developer",
    "",
    "The browser opens on Jobo's own sign-in page, and there is no key to copy.",
  ].join("\n");
}

/** Tool-error text for a tool that only a signed-in user can run. */
export function signInRequiredMessage(tool: string, endpointUrl: string, local: boolean = STDIO): string {
  return [
    `\`${tool}\` was not run: it works on your Jobo account, so it needs you to sign in. An API key cannot call it.`,
    local
      ? "This copy of the server runs locally and has no sign-in. Add the hosted server and sign in to it:"
      : "An older OAuth connection with the `api` scope can send a key even if you never entered one. " +
        "If you added an API key header yourself, remove it. Reconnect to Jobo Developer with OAuth and approve the permission this tool needs.",
    "",
    signInHint(endpointUrl),
  ].join("\n");
}

/** How to add the key: a header for the hosted server, an environment variable in local mode. */
export function setupHint(endpointUrl: string, local: boolean = STDIO): string {
  if (local) {
    return [
      `Set the ${API_KEY_ENV} environment variable for this server, in its entry in your MCP client config:`,
      `  "env": { "${API_KEY_ENV}": "<your key>" }`,
      "",
      `Create a key at ${API_KEYS_URL} (live keys start with jbe_live_), then restart the server.`,
    ].join("\n");
  }
  return [
    "The easiest way is to sign in, with no key:",
    "",
    signInHint(endpointUrl),
    "",
    "Or add an API key to this server's entry in your MCP client config as a header. A key runs the lookups only:",
    `  Authorization: Bearer <your key>`,
    "",
    "Cursor (.cursor/mcp.json), inside the server's entry:",
    `  "headers": { "Authorization": "Bearer \${env:${API_KEY_ENV}}" }`,
    "",
    `Create a key at ${API_KEYS_URL} (live keys start with jbe_live_), then reconnect the server.`,
  ].join("\n");
}

/** Tool-error text for a lookup that had no usable key. Never echoes what was sent. */
export function apiKeyErrorMessage(
  error: ApiKeyError,
  tool: string,
  endpointUrl: string,
  local: boolean = STDIO,
): string {
  const keyless =
    "`list_filters`, `describe_search_filters`, `build_search_request`, `describe_signal_filters` and " +
    "`build_signals_request` need no key and work as they are.";
  if (error.reason === "malformed") {
    return [
      local
        ? `\`${tool}\` was not run: the value of the ${API_KEY_ENV} environment variable is not a Jobo API key.`
        : `\`${tool}\` was not run: the value this server received as the Jobo API key is not a Jobo API key.`,
      local
        ? "Keys start with jbe_live_ or jbe_test_ and are 74 characters long. If the client config writes the value " +
          `as a placeholder (\${${API_KEY_ENV}}), check that the client expands it; an unexpanded placeholder ` +
          "arrives here as plain text."
        : "Keys start with jbe_live_ or jbe_test_ and are 74 characters long. If the header is written with an " +
          `environment variable (\${${API_KEY_ENV}}), check that the variable is set where the MCP client starts ` +
          "and that the client expands it; an unexpanded placeholder arrives here as plain text.",
      "",
      setupHint(endpointUrl, local),
      "",
      keyless,
    ].join("\n");
  }
  return [
    local
      ? `\`${tool}\` calls the Jobo API and needs your Jobo API key. This server was started without one.`
      : `\`${tool}\` calls the Jobo API and needs your Jobo API key. This request carried none.`,
    "",
    setupHint(endpointUrl, local),
    "",
    keyless,
  ].join("\n");
}
