import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { API_KEYS_URL, ApiKeyError } from "./auth.js";
import { isUnavailable, readUpstreamBody, sentence, toToolError } from "./errors.js";
import { UpstreamError, UpstreamResponseError, UpstreamTimeoutError, UpstreamUnreachableError } from "./upstream.js";

const context = { tool: "find_companies", endpointUrl: "https://dev-mcp.example/mcp" };
const text = (err: unknown): string => toToolError(err, context).content[0]!.text;

describe("readUpstreamBody", () => {
  it("reads a problem document, the key check's bare error, and a validation problem", () => {
    assert.equal(readUpstreamBody('{"title":"Not found","detail":"The skills facet is not published yet."}').detail, "The skills facet is not published yet.");
    assert.equal(readUpstreamBody('{"error":"Invalid or expired API key"}').detail, "Invalid or expired API key");
    assert.equal(readUpstreamBody('{"code":"not_available_in_sandbox","detail":"x"}').code, "not_available_in_sandbox");
    assert.deepEqual(readUpstreamBody('{"title":"One or more validation errors occurred.","errors":{"facet":["facet must be one of: sources."]}}').fieldErrors, [
      "facet: facet must be one of: sources.",
    ]);
  });

  it("yields nothing for anything that is not such a document", () => {
    for (const body of ["", "<html>502</html>", "[]", "null", '"text"']) {
      assert.deepEqual(readUpstreamBody(body), { code: null, detail: null, fieldErrors: [], record: {} }, body);
    }
  });
});

describe("toToolError", () => {
  it("marks every result as an error", () => {
    assert.equal(toToolError(new Error("boom"), context).isError, true);
  });

  it("turns a missing key into setup instructions", () => {
    const message = text(new ApiKeyError("missing"));
    assert.ok(message.includes("Authorization: Bearer <your key>"));
    assert.ok(message.includes(API_KEYS_URL));
    assert.ok(message.includes(context.endpointUrl));
  });

  it("says a rejected key is the key's problem, and where keys live", () => {
    const message = text(new UpstreamError(401, '{"error":"Invalid or expired API key"}'));
    assert.ok(message.includes("rejected the API key (Invalid or expired API key)"));
    assert.ok(message.includes(API_KEYS_URL));
  });

  it("explains a sandbox key", () => {
    const message = text(new UpstreamError(404, '{"code":"not_available_in_sandbox","detail":"Not available in the sandbox."}'));
    assert.ok(message.includes("not available with a sandbox key"));
    assert.ok(message.includes("jbe_live_"));
  });

  it("passes the API's own sentence through for a 404 and a 400", () => {
    assert.equal(
      text(new UpstreamError(404, '{"detail":"The occupations facet is not published yet."}')),
      "The occupations facet is not published yet.",
    );
    assert.ok(text(new UpstreamError(404, "")).includes("no such lookup"));
    assert.equal(
      text(new UpstreamError(400, '{"errors":{"facet":["facet must be one of: sources, skills."]}}')),
      "The Jobo API rejected the request: facet: facet must be one of: sources, skills.",
    );
  });

  it("tells the agent when to come back after a 429", () => {
    assert.equal(text(new UpstreamError(429, "", 12)), "Rate limited by the Jobo API. Retry in 12s.");
    assert.ok(text(new UpstreamError(429, "")).includes("Wait a moment"));
  });

  it("never dumps a raw body", () => {
    const message = text(new UpstreamError(503, "<html><body>upstream connect error</body></html>"));
    assert.equal(message, "The Jobo API is temporarily unavailable (HTTP 503). Retry shortly; nothing was billed.");
  });

  it("ends the API's own sentence before starting the next, with or without its full stop", () => {
    const expected = "The Jobo API is temporarily unavailable (HTTP 503): Search unavailable. Retry shortly; nothing was billed.";
    assert.equal(text(new UpstreamError(503, '{"detail":"Search unavailable"}')), expected);
    assert.equal(text(new UpstreamError(503, '{"detail":"Search unavailable."}')), expected);
    assert.equal(sentence("  Retry later  "), "Retry later.");
    assert.equal(sentence("Really?"), "Really?");
  });

  it("reports a network failure as one", () => {
    assert.equal(
      text(new UpstreamUnreachableError(new TypeError("fetch failed"))),
      "Could not reach the Jobo API: fetch failed",
    );
  });

  it("reports a fault of its own as one, and keeps the detail for the log", (t) => {
    const log = t.mock.method(console, "error", () => {});
    const own = text(new TypeError("Cannot read properties of undefined (reading 'rows')"));
    assert.equal(own, "This server could not finish the call. That is a fault here, not in the request.");
    assert.equal(log.mock.callCount(), 1);
    const change = toToolError(new Error("x"), { ...context, lookWith: "`list_feeds`" }).content[0]!.text;
    assert.ok(change.includes("Do not send it again yet: check with `list_feeds`"), change);
  });

  it("reports a timeout as a timeout, in seconds", () => {
    assert.equal(
      text(new UpstreamTimeoutError(15_000)),
      "The Jobo API did not answer within 15 seconds. Retry shortly; nothing was billed.",
    );
  });

  it("reports an answer that is not JSON as the API's fault, not as an unreachable API", () => {
    const message = text(new UpstreamResponseError(200));
    assert.ok(message.startsWith("The Jobo API answered HTTP 200 with a body that is not JSON"));
    assert.ok(!message.includes("Could not reach"));
  });
});

describe("a refusal on the account says what to do next, and never how to get past it", () => {
  const account = { ...context, tool: "update_feed", signedIn: true, lookWith: "`list_feeds`" };
  const refused = (status: number, body: object): string => toToolError(new UpstreamError(status, JSON.stringify(body)), account).content[0]!.text;

  it("asks for the user's yes to a cost, and to a re-send", () => {
    const costly = refused(409, { code: "cost_not_accepted", detail: "The most this can cost is 1,000 credits.", max_cost_credits: 1000 });
    assert.ok(costly.includes("1,000 credits (US$1.00)") && costly.includes("get their yes to that figure") && costly.includes("Do not change the number"), costly);
    const resend = refused(409, { code: "resend_not_accepted", detail: "Nothing was changed.", outbound_feeds: ["Warehouse"] });
    assert.ok(resend.includes("wait for their yes") && resend.includes("`accept_resend: true`"), resend);
  });

  it("asks once for a whole list of companies an outbound feed would bill for", () => {
    const detail = "Nothing was added: the outbound feed 'Warehouse' delivers the Managed Feed. Live jobs now: 1,200, at most 3,600 credits (US$3.60).";
    const said = refused(409, { code: "delivery_not_accepted", detail });
    assert.ok(said.startsWith(detail) && said.includes("wait for their yes") && said.includes("`accept_delivery_billing: true`"), said);
    assert.ok(said.includes("One yes to a whole list covers every call"), said);
  });

  it("says a balance is too low without sending anyone to pay", () => {
    const short = refused(402, { code: "insufficient_credits", detail: "The balance is 200 credits." });
    assert.ok(short.includes("The balance is 200 credits.") && short.includes("Nothing was requested"), short);
    assert.ok(!/https?:|top up/i.test(short), short);
  });

  it("names every problem of a feed, the ids it does not know and the feeds in the way", () => {
    const invalid = refused(400, {
      code: "feed_invalid",
      detail: "The feed is not valid.",
      problems: [{ path: "conditions[1].values", code: "unknown_value", message: "No live job has 'nursng' as job.subcategory. Did you mean: nursing?" }],
    });
    assert.ok(invalid.includes("- conditions[1].values: No live job has 'nursng'"), invalid);
    assert.ok(refused(422, { code: "unknown_companies", detail: "No.", company_ids: ["a1"] }).includes("Unknown: a1."));
    assert.ok(refused(409, { code: "feed_in_use", detail: "No.", outbound_feeds: ["Warehouse"] }).includes('"Warehouse"'));
    assert.ok(refused(409, { code: "feed_changed", detail: "No.", current_revision: 7 }).includes("revision 7"));
  });

  it("does not suggest another name when the name and the id of a feed to delete disagree", () => {
    assert.ok(refused(409, { code: "feed_name_mismatch", detail: "Nothing was deleted." }).includes("not clear which one the user means: ask them"));
  });

  it("says to look first when the answer to a change was lost", () => {
    for (const err of [new UpstreamError(502, ""), new UpstreamTimeoutError(60_000), new UpstreamUnreachableError(new Error("reset"))]) {
      const message = toToolError(err, account).content[0]!.text;
      assert.ok(message.includes("It may have gone through. Do not send it again yet") && message.includes("`list_feeds`"), message);
      assert.ok(!message.includes("nothing was billed"), message);
    }
  });

  it("says when to sign in again", () => {
    assert.ok(refused(401, {}).includes("sign in to this server again"));
    assert.ok(refused(403, {}).includes("signing in to this server again"));
  });
});

describe("isUnavailable: could not answer, as against refused", () => {
  it("is true when the API could not answer", () => {
    for (const err of [
      new UpstreamError(500, ""),
      new UpstreamError(503, ""),
      new UpstreamError(429, ""),
      new UpstreamTimeoutError(15_000),
      new UpstreamResponseError(200),
      new UpstreamUnreachableError(new TypeError("fetch failed")),
    ]) {
      assert.equal(isUnavailable(err), true, err.message || err.name);
    }
  });

  it("is false for a TypeError from this server's own code, which is a bug and not an outage", () => {
    for (const err of [
      new TypeError("Cannot read properties of undefined (reading 'options')"),
      new TypeError("counted.options.map is not a function"),
    ]) {
      assert.equal(isUnavailable(err), false, err.message);
    }
  });

  it("is false for a refusal, a missing key, and a bug", () => {
    for (const err of [
      new UpstreamError(400, ""),
      new UpstreamError(401, ""),
      new UpstreamError(403, ""),
      new UpstreamError(404, ""),
      new ApiKeyError("missing"),
      new ApiKeyError("malformed"),
      new Error("find_filter_values is not declared to call occupations"),
    ]) {
      assert.equal(isUnavailable(err), false, err.message);
    }
  });
});
