import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  API_KEYS_URL,
  ApiKeyError,
  SignInRequiredError,
  apiKeyErrorMessage,
  apiKeyFromHeaders,
  callerCredential,
  isAccessToken,
  lacksScope,
  resolveCaller,
  signInRequiredMessage,
  tokenExpiry,
} from "./auth.js";

// The right shape (jbe_test_ + 21 + _ + 43 characters) and nothing else: no key was ever issued with this value.
const KEY = `jbe_test_${"a".repeat(21)}_${"b".repeat(43)}`;
const ENDPOINT = "https://dev-mcp.example/mcp";
/** Shaped like an access token; nothing here checks a signature. */
const token = (claims: object): string =>
  [{ alg: "RS256" }, claims].map((part) => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".sig";

describe("apiKeyFromHeaders", () => {
  it("reads the key from Authorization: Bearer", () => {
    assert.equal(apiKeyFromHeaders({ authorization: `Bearer ${KEY}` }), KEY);
    assert.equal(apiKeyFromHeaders({ authorization: `bearer   ${KEY}  ` }), KEY);
  });

  it("takes the two near-misses a developer types from habit", () => {
    assert.equal(apiKeyFromHeaders({ authorization: KEY }), KEY, "the key with no Bearer in front");
    assert.equal(apiKeyFromHeaders({ "x-api-key": KEY }), KEY, "the REST API's own header");
  });

  it("prefers Authorization when both are sent", () => {
    assert.equal(apiKeyFromHeaders({ authorization: `Bearer ${KEY}`, "x-api-key": "other" }), KEY);
  });

  it("finds no key when there is none", () => {
    assert.equal(apiKeyFromHeaders({}), undefined);
    assert.equal(apiKeyFromHeaders({ authorization: "" }), undefined);
    assert.equal(apiKeyFromHeaders({ authorization: "Bearer " }), undefined);
    assert.equal(apiKeyFromHeaders({ authorization: "Basic dXNlcjpwYXNz" }), undefined);
  });
});

describe("resolveCaller, the one place a call gets its credential", () => {
  it("returns the caller's key", () => {
    assert.deepEqual(resolveCaller(KEY), { kind: "apiKey", key: KEY });
    assert.deepEqual(resolveCaller(`  ${KEY}  `), { kind: "apiKey", key: KEY });
  });

  it("returns a signed-in user's token, for either kind of tool", () => {
    const signedIn = token({ scope: "jobs:read" });
    assert.deepEqual(resolveCaller(signedIn), { kind: "oauth", token: signedIn });
    assert.deepEqual(resolveCaller(signedIn, true), { kind: "oauth", token: signedIn });
  });

  it("never runs an account tool on an API key", () => {
    for (const value of [KEY, undefined, "${JOBO_API_KEY}"]) assert.throws(() => resolveCaller(value, true), SignInRequiredError);
  });

  it("refuses when the caller sent none", () => {
    for (const value of [undefined, "", "   "]) {
      assert.throws(
        () => resolveCaller(value),
        (err) => err instanceof ApiKeyError && err.reason === "missing",
      );
    }
  });

  it("refuses a value that is not a Jobo API key, such as an unexpanded placeholder", () => {
    for (const value of ["${JOBO_API_KEY}", "$JOBO_API_KEY", "jbe_live_tooshort", "dev.example"]) {
      assert.throws(
        () => resolveCaller(value),
        (err) => err instanceof ApiKeyError && err.reason === "malformed",
        value,
      );
    }
  });
});

describe("reading an access token, without trusting it", () => {
  it("tells one from an API key", () => {
    assert.equal(isAccessToken(token({})), true);
    for (const value of [KEY, "${JOBO_API_KEY}", "dev.example", "", "a b.c.d"]) assert.equal(isAccessToken(value), false, value);
  });

  it("reads when it expires and what it was granted", () => {
    assert.equal(tokenExpiry(token({ exp: 1800000000 })), 1800000000);
    assert.equal(lacksScope(token({ scope: "jobs:read managed:write" }), "managed:write"), false);
    assert.equal(lacksScope(token({ scope: ["jobs:read"] }), "managed:write"), true);
    assert.equal(lacksScope(token({ scope: "jobs:read" }), "feeds:write"), true);
  });

  it("leaves a token it cannot read to the API, which decides", () => {
    for (const value of ["not.a.token", token({})]) {
      assert.equal(tokenExpiry(value), null);
      assert.equal(lacksScope(value, "managed:write"), false);
    }
  });
});

describe("signInRequiredMessage", () => {
  it("explains an OAuth-issued key without assuming the user configured a header", () => {
    const text = signInRequiredMessage("list_feeds", ENDPOINT);
    assert.ok(text.includes("OAuth connection with the `api` scope"));
    assert.ok(text.includes("If you added an API key header"));
    assert.ok(text.includes("Reconnect to Jobo Developer"));
  });

  it("gives the steps for Claude Code and Codex, and never a header", () => {
    const text = signInRequiredMessage("delete_feed", ENDPOINT);
    assert.ok(text.includes("`delete_feed` was not run"));
    assert.ok(text.includes(`claude mcp add --transport http jobo-developer ${ENDPOINT}\n`));
    assert.ok(text.includes(`codex mcp add jobo-developer --url ${ENDPOINT}\n`));
    assert.ok(!text.includes("Authorization"));
  });

  it("says that a local copy has no sign-in", () => {
    assert.ok(signInRequiredMessage("list_feeds", ENDPOINT, true).includes("runs locally and has no sign-in"));
  });
});

describe("apiKeyErrorMessage", () => {
  it("leads with the sign-in, then says how to add the header and where to create a key", () => {
    const text = apiKeyErrorMessage(new ApiKeyError("missing"), "find_companies", ENDPOINT);
    assert.ok(text.includes("`find_companies`"));
    assert.ok(text.includes("Authorization: Bearer <your key>"));
    assert.ok(text.includes(`claude mcp add --transport http jobo-developer ${ENDPOINT}\n`));
    assert.ok(text.indexOf("sign in, with no key") < text.indexOf("Authorization: Bearer"));
    assert.ok(text.includes('"headers": { "Authorization": "Bearer ${env:JOBO_API_KEY}" }'));
    assert.ok(text.includes(API_KEYS_URL));
    assert.ok(text.includes("`build_search_request`"), "names the tools that work without a key");
  });

  it("explains a malformed key without repeating it", () => {
    const text = apiKeyErrorMessage(new ApiKeyError("malformed"), "find_locations", ENDPOINT);
    assert.ok(text.includes("is not a Jobo API key"));
    assert.ok(text.includes("unexpanded placeholder"));
    assert.ok(text.includes(API_KEYS_URL));
  });
});

describe("local mode, where the key is an environment variable", () => {
  it("takes the key from the environment and ignores a header", () => {
    const before = process.env.JOBO_API_KEY;
    process.env.JOBO_API_KEY = KEY;
    try {
      assert.equal(callerCredential(undefined, true), KEY);
      assert.equal(callerCredential("a-header-value", true), KEY);
      assert.equal(callerCredential("a-header-value", false), "a-header-value", "over HTTP it is the header");
    } finally {
      if (before === undefined) delete process.env.JOBO_API_KEY;
      else process.env.JOBO_API_KEY = before;
    }
  });

  it("says which variable to set, and nothing about a header", () => {
    const text = apiKeyErrorMessage(new ApiKeyError("missing"), "find_companies", ENDPOINT, true);
    assert.ok(text.includes("This server was started without one."));
    assert.ok(text.includes('"env": { "JOBO_API_KEY": "<your key>" }'));
    assert.ok(!text.includes("Authorization"), "a local server has no header to set");
    assert.ok(text.includes(API_KEYS_URL));
    assert.ok(text.includes("`build_search_request`"), "names the tools that work without a key");
  });

  it("explains a malformed value as the variable's value, without repeating it", () => {
    const text = apiKeyErrorMessage(new ApiKeyError("malformed"), "find_locations", ENDPOINT, true);
    assert.ok(text.includes("the value of the JOBO_API_KEY environment variable is not a Jobo API key"));
    assert.ok(text.includes("unexpanded placeholder"));
    assert.ok(!text.includes("Authorization"));
  });
});
