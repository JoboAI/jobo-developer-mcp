/**
 * Anything a tool throws → tool error text.
 *
 * Pure and dependency-light so it can be unit-tested directly: the agent only
 * ever sees this string, so it has to say what went wrong and what to change,
 * never a raw JSON body.
 */

import {
  API_KEYS_URL,
  API_KEY_ENV,
  ApiKeyError,
  STDIO,
  SignInRequiredError,
  apiKeyErrorMessage,
  signInRequiredMessage,
} from "./auth.js";
import { type CompanyMatch, cost, renderMatchRow } from "./companies.js";
import { type FeedProblem, renderProblems } from "./feeds.js";
import { UpstreamError, UpstreamResponseError, UpstreamTimeoutError, UpstreamUnreachableError } from "./upstream.js";

// A type alias, not an interface: the MCP SDK's tool-result type carries an
// `[x: string]: unknown` index signature, and only aliases get the implicit
// index signature that makes them assignable to it.
export type ToolError = {
  content: { type: "text"; text: string }[];
  isError: true;
};

export interface ErrorContext {
  /** The tool that failed, named in the message. */
  tool: string;
  /** This server's public endpoint, for the setup snippet. */
  endpointUrl: string;
  /** The call was made as a signed-in user, not with an API key. */
  signedIn?: boolean;
  /**
   * Set when the call changes the account: how to see whether it went through.
   * A lost answer does not mean it did not happen.
   */
  lookWith?: string;
}

interface UpstreamBody {
  /** A machine-readable code, e.g. `not_available_in_sandbox`. */
  code: string | null;
  /** The sentence the API wrote for a person: `detail`, else `error`, else `title`. */
  detail: string | null;
  /** Per-field messages of a validation problem, flattened. */
  fieldErrors: string[];
  /** The whole document, for the facts a refusal carries beside its sentence. */
  record: Record<string, unknown>;
}

/**
 * Read the API's error body. It answers with RFC 9457 problem documents
 * (`detail`, `title`, and `errors` on a validation problem) and, from the key
 * check, with a bare `{ "error": "…" }`. Anything else yields nothing, so the
 * caller falls back to its own sentence rather than surface a JSON fragment.
 */
export function readUpstreamBody(body: string): UpstreamBody {
  const empty: UpstreamBody = { code: null, detail: null, fieldErrors: [], record: {} };
  if (!body) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return empty;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return empty;
  const record = parsed as Record<string, unknown>;
  const text = (key: string): string | null => {
    const value = record[key];
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
  };

  const fieldErrors: string[] = [];
  if (typeof record.errors === "object" && record.errors !== null) {
    for (const [field, messages] of Object.entries(record.errors as Record<string, unknown>)) {
      for (const message of Array.isArray(messages) ? messages : [messages]) {
        if (typeof message === "string") fieldErrors.push(`${field}: ${message}`);
      }
    }
  }
  return { code: text("code"), detail: text("detail") ?? text("error") ?? text("title"), fieldErrors, record };
}

/** Text that ends like a sentence, so the next one can follow it. */
export function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Whether a failure means the API could not answer (a 5xx, a 429, a timeout, a
 * broken body, no connection) rather than that it refused the request. A
 * refusal (a rejected key, a 404, a bad argument) will come back the same on
 * the next call, and the caller has to hear about it; an API that could not
 * answer may leave an optional part of a result out instead.
 */
export function isUnavailable(err: unknown): boolean {
  if (err instanceof UpstreamError) return err.status >= 500 || err.status === 429;
  // `fetch` reports a connection that never got an answer as a TypeError, and
  // `callApi` wraps that in its own class. A bare TypeError is a bug in this
  // server's code, which must surface, not pass for an outage.
  return (
    err instanceof UpstreamTimeoutError || err instanceof UpstreamResponseError || err instanceof UpstreamUnreachableError
  );
}

/** Where the key lives, in the words a developer would look for it: a header, or in local mode an environment variable. */
const KEY_PLACE = STDIO
  ? `the \`${API_KEY_ENV}\` environment variable this server was started with`
  : "this server's `Authorization: Bearer <key>` header";
const LIVE_KEY_FIX = STDIO
  ? `set a live key (jbe_live_…) as \`${API_KEY_ENV}\` for the lookups`
  : "put a live key (jbe_live_…) in this server's header for the lookups";

/** Where a user sees their companies and outbound feeds. */
const PORTAL_URL = "https://enterprise.jobo.world";
const MANAGED_PAGE_URL = `${PORTAL_URL}/managed-job-scraping`;
const OUTBOUND_PAGE_URL = `${PORTAL_URL}/outbound-feed`;

/** Said whenever a call that changes the account ends without an answer: it may have gone through. */
const lookFirst = (lookWith: string): string => `It may have gone through. Do not send it again yet: check with ${lookWith}.`;

/** The outbound feeds a refusal names. */
const outboundFeeds = (record: Record<string, unknown>): string =>
  Array.isArray(record.outbound_feeds) ? record.outbound_feeds.map((name) => `"${String(name)}"`).join(", ") : "see the Jobo portal";

/**
 * What to do about a refusal of the company or saved-feed routes, by its code. The API's own
 * sentence says what happened; this adds what the call needs to go through, so
 * an agent does not retry its way past a limit that is there for its user.
 */
function accountRefusal(body: UpstreamBody): string | null {
  const said = body.detail ? `${sentence(body.detail)} ` : "";
  const { record } = body;
  switch (body.code) {
    case "companies_not_requestable": {
      const rows = Array.isArray(record.results) ? (record.results as CompanyMatch[]) : [];
      return [said.trim(), ...rows.map(renderMatchRow)].join("\n");
    }
    case "unknown_companies":
      return `${said}Unknown: ${Array.isArray(record.company_ids) ? record.company_ids.join(", ") : "see the ids you sent"}.`;
    case "cost_not_accepted":
      return (
        `${said}Tell the user the total of ${cost(Number(record.max_cost_credits))} and get their yes to that figure. Do not ` +
        "change the number and send it again without it."
      );
    case "insufficient_credits":
      return `${said}Nothing was requested. A request for fewer companies costs less.`;
    case "request_in_progress":
      return `${said}\`check_company_requests\` shows how it is doing${record.request_id ? `, with request_id "${String(record.request_id)}"` : ""}.`;
    case "company_limit_reached":
      return `${said}Companies are removed in the Jobo portal, at ${MANAGED_PAGE_URL}.`;
    case "feed_invalid":
      return [
        said.trim(),
        ...renderProblems(Array.isArray(record.problems) ? (record.problems as FeedProblem[]) : []),
        "Nothing was saved. The call goes through once each of these is valid.",
      ].join("\n");
    case "feed_changed":
      return (
        `${said}It is at revision ${String(record.current_revision)} now, and \`get_feed\` shows what it holds. The change needs that ` +
        "revision, and may no longer fit what the feed has become."
      );
    case "resend_not_accepted":
      return (
        `${said}Tell the user this and wait for their yes. Only then send the same call with \`accept_resend: true\`.`
      );
    case "delivery_not_accepted":
      return (
        `${said}Tell the user this and wait for their yes. Only then send the same call with \`accept_delivery_billing: true\`. ` +
        "One yes to a whole list covers every call that adds a part of it."
      );
    case "feed_in_use":
      return `${said}Delivered by: ${outboundFeeds(record)}. That is changed at ${OUTBOUND_PAGE_URL}, not on this server.`;
    case "feed_name_mismatch":
      return `${said}The name and the id are of two different feeds, so it is not clear which one the user means: ask them. \`list_feeds\` shows them all.`;
    case "feed_not_found":
      return `${said}\`list_feeds\` shows the ones it has.`;
    case "feed_too_large":
    case "feeds_unavailable":
    case "request_not_started":
    case "request_not_found":
    case "account_required":
      return said.trim();
    default:
      return null;
  }
}

function upstreamMessage(err: UpstreamError, context: ErrorContext): string {
  const body = readUpstreamBody(err.message);
  const refusal = accountRefusal(body);
  if (refusal) return refusal;

  if (context.signedIn && err.status === 401) {
    return "Jobo no longer accepts this sign-in. The user has to sign in to this server again; the next call starts it.";
  }
  if (context.signedIn && err.status === 403) {
    return (
      body.detail ??
      `This sign-in was not given permission to run \`${context.tool}\`. The user can give it by signing in to this server again.`
    );
  }
  if (err.status === 401) {
    return (
      `The Jobo API rejected the API key${body.detail ? ` (${body.detail})` : ""}. Check the key in ` +
      `${KEY_PLACE}: it may be revoked, expired or cut short. Keys are managed at ${API_KEYS_URL}.`
    );
  }
  if (err.status === 403) {
    return body.detail ?? "The Jobo API refused this key for this lookup.";
  }
  if (err.status === 404) {
    if (body.code === "not_available_in_sandbox") {
      return (
        "This lookup is not available with a sandbox key (jbe_test_…). The sandbox serves job search and lookups " +
        `by id only; ${LIVE_KEY_FIX}. They are free.`
      );
    }
    return body.detail ?? "The Jobo API has no such lookup in this environment (occupations may not be published here).";
  }
  if (err.status === 429) {
    return err.retryAfterSeconds != null
      ? `Rate limited by the Jobo API. Retry in ${err.retryAfterSeconds}s.`
      : "Rate limited by the Jobo API. Wait a moment before retrying.";
  }
  if (err.status === 400) {
    const problems = body.fieldErrors.length > 0 ? body.fieldErrors.join(" ") : body.detail;
    return `The Jobo API rejected the request${problems ? `: ${problems}` : "."}`;
  }
  if (err.status >= 500 && context.lookWith) {
    return `The Jobo API did not finish this call (HTTP ${err.status}). ${lookFirst(context.lookWith)}`;
  }
  if (err.status >= 500) {
    return (
      `The Jobo API is temporarily unavailable (HTTP ${err.status})${body.detail ? `: ${sentence(body.detail)}` : "."} ` +
      "Retry shortly; nothing was billed."
    );
  }
  return body.detail ?? `The Jobo API answered HTTP ${err.status}.`;
}

export function toToolError(err: unknown, context: ErrorContext): ToolError {
  let text: string;
  if (err instanceof ApiKeyError) {
    text = apiKeyErrorMessage(err, context.tool, context.endpointUrl);
  } else if (err instanceof SignInRequiredError) {
    text = signInRequiredMessage(context.tool, context.endpointUrl);
  } else if (err instanceof UpstreamError) {
    text = upstreamMessage(err, context);
  } else if (
    context.lookWith &&
    (err instanceof UpstreamTimeoutError || err instanceof UpstreamResponseError || err instanceof UpstreamUnreachableError)
  ) {
    text = `The Jobo API's answer to this call was lost. ${lookFirst(context.lookWith)}`;
  } else if (err instanceof UpstreamTimeoutError) {
    text = `The Jobo API did not answer within ${Math.round(err.timeoutMs / 1000)} seconds. Retry shortly; nothing was billed.`;
  } else if (err instanceof UpstreamResponseError) {
    text =
      `The Jobo API answered HTTP ${err.status} with a body that is not JSON, so the lookup could not be read. ` +
      "That is a fault on the API's side, not in the request. Retry shortly; nothing was billed.";
  } else if (err instanceof UpstreamUnreachableError) {
    text = `Could not reach the Jobo API: ${err.message}`;
  } else {
    // A fault in this server. The detail is for its log, not for the caller.
    console.error(`${context.tool} failed:`, err);
    text = `This server could not finish the call. That is a fault here, not in the request.${context.lookWith ? ` ${lookFirst(context.lookWith)}` : ""}`;
  }
  return { content: [{ type: "text", text }], isError: true };
}
