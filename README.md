# Jobo Developer MCP Server

Remote MCP server for people writing code against the Jobo REST API. It sits in a coding agent (Claude
Code, Cursor and the like) and answers the questions an integration raises: which company id, which
occupation id, which exact filter value, which field of the request body. It can check a set of filters and
write out the request for them, for job search and for Hiring Signals. For a signed-in user it also adds
companies to their Managed Feed and makes, changes and deletes their saved feeds. It never runs a job search
and never reads a signal.

Two videos of about four minutes show it at work:
[add company jobs to your own tool with Claude Code](https://youtu.be/K9Scv6DIX6Q) and
[add a jobs tab to an app with Codex](https://youtu.be/bVXVNsUkSOg).

- **Transport:** Streamable HTTP, single `/mcp` endpoint, stateless. Serves MCP spec **2026-07-28** natively
  and every 2025-era client through the built-in legacy fallback (SDK v2 `createMcpHandler`, one factory
  for both eras). Same stack as the job-search server in `../mcp`.
- **Auth:** sign in with your Jobo account (OAuth 2.1) and choose which permissions to grant. A Jobo API key sent as
  `Authorization: Bearer <key>` runs the three `find_` lookups only. Five tools need neither.
- **Cost:** the tools are free. An outbound feed that delivers the Managed Feed or a saved feed also
  delivers, and bills, the new jobs that a company or a changed condition brings into it. No tool calls an endpoint that bills for jobs or signals, and a
  test fails if one ever does.

## Which Jobo MCP server is this?

There are three, split by who is asking:

| Server | For | Auth |
| --- | --- | --- |
| Job search, `jobs-mcp.jobo.world` (`../mcp`) | An assistant answering a job seeker: `search`, `fetch`, `search_jobs`. | OAuth sign-in |
| Analytics, `mcp.jobo.world` | SQL over the analytics data. | OAuth sign-in |
| **Developer (this one)** | A coding agent writing an integration against the REST API, or filling its user's feeds. | OAuth sign-in, or an API key for the lookups |

The job-search server keeps its own `find_companies`, `find_filter_values` and `list_filters`, because an
assistant needs them while it searches. The same lookups are here for a different reader: this server's
tools say which filter a value goes into and where that sits in the request body, and its answers are
meant to be written into code.

## Setup

The hosted server runs at `https://dev-mcp.jobo.world/mcp`. Add it and sign in through the browser.
The permissions start checked. Clear any you don't want to grant. If an older OAuth connection shows
only the `api` scope, reconnect and approve the permissions you want to use.
To run your own copy, see [Self-hosting](#self-hosting), or
[Local mode](#local-mode-stdio) for a client that starts the server itself. Every coding agent and IDE
with a Jobo guide has its exact setup at `jobo.world/integrations/<client>`, or from `jobo mcp <client>`.

### Claude Code

```bash
claude mcp add --transport http jobo-developer https://dev-mcp.jobo.world/mcp
claude mcp login jobo-developer
```

Add `--scope user` to the first command for every project. In a session, `/mcp` shows the server and starts
the same sign-in. To share the server with a team, commit a `.mcp.json`; each person signs in on their own
account:

```json
{
  "mcpServers": {
    "jobo-developer": {
      "type": "http",
      "url": "https://dev-mcp.jobo.world/mcp"
    }
  }
}
```

### Codex

```bash
codex mcp add jobo-developer --url https://dev-mcp.jobo.world/mcp
```

Codex opens the sign-in when it adds the server. If it does not, run `codex mcp login jobo-developer`.

### Any other client

Point it at `https://dev-mcp.jobo.world/mcp` over Streamable HTTP and sign in when it asks.

### With an API key

For a client that cannot sign in, or a setup that already sends a key: create one at
[enterprise.jobo.world/api-keys](https://enterprise.jobo.world/api-keys), put it in the `JOBO_API_KEY`
environment variable, and send it as one static header, `Authorization: Bearer <key>`. (`X-Api-Key: <key>`,
the header the REST API itself takes, works too.)

```bash
claude mcp add --transport http jobo-developer https://dev-mcp.jobo.world/mcp \
  --header "Authorization: Bearer $JOBO_API_KEY"
```

The key runs the three `find_` tools. The company and saved-feed tools answer it with the steps to sign in:
they change the account, and their permissions are ones its owner approves on the consent screen.

If a lookup says the value it received "is not a Jobo API key", the client most likely sent the
placeholder as text: check that `JOBO_API_KEY` is set in the environment the client starts from.

### Things to ask for

> Match the companies in companies.csv with Jobo and add the ones you find to my Managed Feed. Show me
> the rest before you request them.

> Make a Jobo feed of remote nursing jobs in Germany, without staffing agencies. Show me how many live jobs
> it has before you save it.

## Tools

### Lookups and request builders

All read-only. Connecting to the hosted server takes a sign-in or an API key; "nothing" below means the tool itself
uses neither, so it also runs in [local mode](#local-mode-stdio) without a key.

| Tool | Needs | What it returns |
| --- | --- | --- |
| `find_companies` | sign-in or key | Company name or domain prefix → each company's ids, domain, HQ country and live job count. |
| `find_filter_values` | sign-in or key | Values of one open-vocabulary filter (`sources`, `skills`, `industries`, `company_categories`, `job_categories`, `job_subcategories`, `occupations`) with live job counts. For `occupations`, a role name finds the occupation id. |
| `find_locations` | sign-in or key | How a place name resolves: the labels the job index stores, the string the search `location` filter takes, and the object the feed's `locations` takes. |
| `list_filters` | nothing | The fixed vocabularies: work models, employment types, experience levels, company categories, languages, sort orders, description formats, `include_fields`, and the feed's company size and revenue bands. |
| `describe_search_filters` | nothing | The whole job-search filter contract: each filter's name, type, accepted values or lookup tool, `exclude_` twin, where it goes in the `POST /api/jobs/search` body (with an example), and its `jobo` CLI flag. |
| `build_search_request` | nothing | A set of filters, checked against the contract → the exact request (method, URL, headers, JSON body), a `curl` command, a PowerShell command and a `jobo` CLI command. **It does not send the request.** |
| `describe_signal_filters` | nothing | The Hiring Signals contract for `GET /api/signals` and `GET /api/companies/{id}/signals`: each filter's type, values or range and what it matches, which filters the per-company endpoint takes, the focus-filter rule, paging, what a read costs, and how to poll for new signals. |
| `build_signals_request` | nothing | A set of signals filters, checked against that contract → the `GET` request (URL with its query string, headers), a `curl` command, a PowerShell command and a `jobo signals` command. **It does not send the request.** |

A sandbox key (`jbe_test_…`) cannot use the lookups: the sandbox serves job search and lookups by id only.
It cannot read signals either.

### The Managed Feed's companies

Sign-in only, permission `managed:write`.

You can start matching with a careers link. A name helps identify the company. **Every new company request requires
the employer's own website.** If a browser is available, use it to find or verify the official site, check the employer
and region, and follow its careers link to confirm any public job board. If the identity or website is unclear, ask
the user and skip that row until confirmed. Never guess a domain or use a recruiting platform as the company website.

Run `match_companies` again after correcting any links. Show the user the companies and links marked `can_request`
and get their confirmation before submitting. A request cannot be undone.

| Tool | Changes | What it does |
| --- | --- | --- |
| `match_companies` | nothing | Up to 100 companies, by website or careers page → one status each: `matched`, `already_added`, `already_requested`, `choose`, `not_found`, `needs_website`, `duplicate` (a new company listed twice; one the catalog has keeps its own status on every row) or `invalid`. `delivery` says what outbound feeds would bill if the `matched` ones are added, or is null when that is nothing. A name alone never matches. |
| `add_companies` | the Managed Feed | Adds up to 500 companies the catalog has, by the ids `match_companies` returned. The call has no fee. When an outbound feed would bill for these companies' jobs, it is refused until `accept_delivery_billing` is sent. One unknown id refuses the call; adding a company twice changes nothing. |
| `request_new_companies` | the Managed Feed | Up to 50 companies at no fee. Each row takes the verified `website` and an optional public `careers_url`. Omit `accepted_max_cost_credits` for free requests. Jobo reviews each new board and adds approved companies automatically. An outbound feed that delivers the Managed Feed then sends the added companies' jobs too, and bills the new ones. |
| `check_company_requests` | nothing | The latest requests, or one with every company in it: `looking`, `in_review`, `added` or `not_added`, with the reason. |

Adding companies bills jobs when a running outbound feed delivers the Managed Feed, or a saved feed based on it, unless
the account is on the Unlimited plan. `match_companies` then returns `delivery`: the outbound feeds, the `matched` companies'
live jobs and the most those can cost. The cost is an upper limit, so the figures of several calls add up: a list of
hundreds is matched in parts, the user answers once, and the companies are added with one yes. The API checks this
itself. Without the yes it adds nothing and answers with the same figures (`delivery_not_accepted`). It cannot tell
who gave the yes; that is what the instructions, and a client that asks before a destructive tool, are for.

### Saved feeds

Sign-in only, permission `feeds:write`. These are the feeds of the account's Feed Builder.

| Tool | Changes | What it does |
| --- | --- | --- |
| `list_feeds`, `get_feed` | nothing | The account's feeds, or one with its conditions, excluded companies, revision and the outbound feeds that deliver it. |
| `preview_feed` | nothing | Live jobs a feed holds, with a few of them: for conditions not saved yet, or for a saved feed. Each sample shows the place that fits, how many more the job lists, and its work model. |
| `create_feed` | adds a feed | Name, base (`all` or `managed`), conditions, excluded companies. |
| `update_feed` | a feed | Only what is sent changes; `conditions` replaces the whole list. Takes the `revision` read, so a change made elsewhere in between is not overwritten. |
| `delete_feed` | removes a feed | Takes the id, the revision and the exact name. No undo. |

A condition is `{field, op, values}` (`locations` for `job.location`). The fields, their operators and where
their values come from are in the tools' input schema, generated from `src/feeds.ts`. The API checks
every value but places and refuses one it does not know. ATS sources, industries, categories and occupations are checked
against what live jobs have, and the refusal names the closest ones, if there are any. Work models, languages, sizes and the like
are checked against a fixed list.

Places are not checked, because a real place can have no live job today. How `job.location` matches:

- A job fits when any one of its places fits as a whole. One listed in Jakarta and Copenhagen fits both, so a
  preview for Jakarta counts Denmark among its countries. That is the job's other place, not a wrong match.
- `region` beside a `city` narrows it in the US, Canada and Australia only. Elsewhere the city and country decide.
- The country `Remote` alone means jobs with the remote work model.
- `job.work_model` is the job's own, not one place's. A job that states none is in no `in` count, so remote,
  hybrid and onsite can add up to less than the total.

When an outbound feed delivers a feed, changing its jobs makes that outbound feed send everything again and
bills the jobs new to the account. `update_feed` is refused with that explanation until `accept_resend` is
sent, and `delete_feed` is refused altogether. `delete_feed` and `request_new_companies` also carry
`anthropic/requiresUserInteraction`, which makes Claude Code ask before every call.

Every tool sets `readOnlyHint`, `destructiveHint` and `openWorldHint` itself. Destructive are `update_feed` and
`delete_feed`, which overwrite and remove, and also `add_companies` and `request_new_companies`, because what they
start (a delivery, a request) cannot be taken back with a tool. `src/server.test.ts` lists all of them.

A call that changes the account is sent once and never retried. If its answer is lost, the error says it may
have gone through and which tool shows whether it did.

### Occupations by name

The API's facet search matches occupation ids, not names, so `find_filter_values` with facet `occupations`
and a `q` matches the role name against the taxonomy (`GET /api/occupations`) and reads the facet once for
live job counts. The two calls are not equals:

- The taxonomy is the answer. If it cannot be had, the lookup fails. It is cached in memory for five
  minutes, since it is the same for every caller and only changes when the API ships a new one.
- The counts are a label. They are read on every lookup, on the caller's key. If the API cannot give them
  (a 5xx, a 429, a timeout), the matches still come back, with `count: null` and a line saying so. A
  refusal is not treated that way: a missing or rejected key, or a 404, fails the lookup, so the cached
  taxonomy is never served to a caller the API would turn away.

### `build_search_request`

Parameters are the contract's filter names (`work_model`, `q`, `min_salary_usd`), plus `page`, `page_size`,
`include_fields` and `include_facets`. The tool's input schema is generated from the contract, so
`tools/list` shows every filter with its values.

It reports two kinds of finding:

- An **error** is a break of something the contract defines: an unknown filter, a wrong type, a value
  outside a closed vocabulary, a malformed date or number, an impossible range, a page size out of bounds.
  One error and no request is built. The commonest slips get a direct answer: pass `work_models` (the
  body's spelling) and it names `work_model`; pass the flat `skills_exclude`, which the API ignores without
  failing, and it names `exclude_skills`; pass `"120000"` for a number and it says to send `120000`.
  The published schema carries each parameter's JSON type as a hint and enforces none of them, so that a
  wrong type reaches the tool and gets this answer instead of the SDK's generic validation error.
- Dates are checked by hand, not with `Date.parse`: `2026-02-31` is refused instead of rolling over to
  March, and a date-time with no zone is read as UTC, so a range compares the same on every machine.
- A **warning** is something the server can only guess at offline: a value of an open vocabulary (it names
  the lookup tool to confirm it with), a company given by name instead of id, a request with no narrowing
  filter. The request is still built.

The body comes from `toJobSearchBody` in `@jobo-ai/connector-core`, the function `jobo-cli`, the n8n node
and the other connectors build their search body with. Both commands read the key from the `JOBO_API_KEY`
environment variable: the `curl` command is written for a POSIX shell (bash, zsh), and the PowerShell one
(`Invoke-RestMethod`, Windows PowerShell 5.1 and PowerShell 7) reads `$env:JOBO_API_KEY` and sends the body
in ASCII, so 5.1's string encoding cannot change it. In `request.headers` the key is a description, not a
value to paste. The result also states the most the request can bill, which is `page_size` jobs, and no
price: the rate depends on the account.

### Hiring Signals

A signal is one event at one company, detected from its job postings: a hiring surge, a first job in a
country, a leadership search, a new technology, a slowdown. `describe_signal_filters` and
`build_signals_request` cover the two endpoints that read them. Neither calls them, and nothing on this
server can (see [the billed-endpoint guard](#the-billed-endpoint-guard)).

`build_signals_request` takes the filter names as the API spells them (`types`, `domains`, `job_regions`),
plus `company_id`, `sort`, `limit` and `cursor`. Lists are arrays; the tool joins them with commas. It refuses, with
a message that says what to send instead:

- an unknown filter (`type` names `types`, `q` names `roles`, `location` names the job and headquarters
  location filters);
- a value outside `types`, `seniority` or `company_sizes`, with the nearest valid one;
- a list value that contains a comma (the API would read it as two), or more than 100 values;
- a number out of range (`min_strength` 1 to 100, `limit` 1 to 200 and so on), a day that is not
  `yyyy-MM-dd`, and a `created_after` without a time and seconds, which the API refuses too;
- with `company_id`, every filter `GET /api/companies/{id}/signals` does not take, by name. That endpoint
  takes only `types`, `min_strength`, `detected_after`, `detected_before` and `created_after`, and ignores
  anything else without an error;
- a `sort` other than `detected_desc` (the default, newest detection day first) or `created_asc` (the order
  signals were stored in, oldest first). The API answers any other value with a 400. Both endpoints take
  it; the default is left out of the URL.

It warns on a read with no narrowing filter, on `created_after` without `sort=created_asc` (the default order
cannot be resumed from a timestamp), and on `sort=created_asc` with neither `created_after` nor `cursor`
(the read starts at the oldest signal there is, and each one is billed). Its notes state the focus-filter
rule when a focus filter is set, how to poll, and that a request whose answer was lost must not be sent
again. The result gives `limit` as the most the request can bill, and no price: a signal costs ten times a
job on the account's own pricing, and a signal read again is billed again.

How both tools tell an agent to poll: keep the `created_at` of the last signal processed, as the string the
API sent (it has microseconds, and a date type that keeps milliseconds drops digits, so that signal comes
back and is billed again); request `sort=created_asc&created_after=<that value>&limit=<n>`; process in order.
There is no overlap and no list of seen ids. When `has_more` is true, continue now with `cursor` and the same
`sort` (a cursor belongs to the sort it was issued under), or stop and continue next time from the kept
`created_at`. The first poll starts from a time: without `created_after` the stored order starts at the
oldest signal there is. Signals stored before 2026-11-24 share one `created_at` per batch, and only a cursor
continues inside one. For `sort=created_asc` the `jobo signals` command the tool writes carries
`--sort created_asc`, which needs jobo-cli 0.6.0 or later.

The signals contract is not in the pinned `@jobo-ai/connector-core` (0.5.0). `src/signals-contract.ts` holds
a copy of core's filter list and type labels, with their wording, until core 0.7.0 is on npm; its test fails
when the copy drifts from `../contracts/signals.json`.

## What costs money

On this server, no tool call. What an added company or a changed feed can cost afterwards is under
[Saved feeds](#saved-feeds): an outbound feed delivers and bills the jobs new to the account. In the API it describes:

| Call | Cost |
| --- | --- |
| Job search: `GET /api/jobs`, `POST /api/jobs/search` | Every job returned, after the plan's included jobs, at the account's pay-as-you-go rate. An empty page is free. |
| Feed: `POST /api/jobs/feed` | Every job that is new to the account, at the same rate. |
| Geocoding: `GET /api/locations/geocode` | Per lookup. |
| Hiring Signals: `GET /api/signals`, `GET /api/companies/{id}/signals` | Every signal returned, at ten times the price of a job: the plan's included signals first, then the wallet. No per-signal charge on Unlimited. A request that returns nothing is free; a signal read again is billed again. |
| Lookups by id, and the endpoints behind this server's tools | Free. |

The current published rates are on [Billing](https://jobo.world/docs/billing). The server writes no price
into its instructions or results: the API charges by the account's pricing and plan, which it cannot see.
The server's instructions tell the agent the same, and tell it to get the user's yes before it runs a command
`build_search_request` or `build_signals_request` returns.

### The billed-endpoint guard

A tool here cannot name an upstream path. It names an entry in `ENDPOINTS` (`src/upstream.ts`), declared per
tool in `TOOL_CATALOG` (`src/server.ts`). A signed-in call goes to the API's `/api/mcp/…` routes with the user's token;
a lookup on an API key goes to the free route a key may call:

| Tool | Signed in | With an API key |
| --- | --- | --- |
| `find_companies` | `GET /api/mcp/companies/suggest` | `GET /api/connectors/companies/suggest` |
| `find_filter_values` | `GET /api/mcp/filter-options/{facet}`, `GET /api/mcp/occupations` | `GET /api/connectors/filter-options/{facet}`, `GET /api/occupations` |
| `find_locations` | `GET /api/mcp/locations/suggest` | `GET /api/connectors/locations/suggest` |
| The company tools | `/api/mcp/managed-companies…` | none |
| The saved-feed tools | `/api/mcp/feeds…` | none |

Three checks keep it that way: `upstream.test.ts` fails if `ENDPOINTS` holds a search, job feed, geocode or
signals path; `server.test.ts` calls every tool in `tools/list` against a stub API and fails if any request is
billed, or uses a method or path the tool did not declare (and fails if a new tool is not in that test); and
`callApi` refuses a billed path at run time.

## Auth model

Connecting takes a sign-in or an API key. An empty `POST /mcp` probe and a handshake (`initialize`, `server/discover`)
without credentials receive an HTTP `401` and a `WWW-Authenticate` challenge. The same applies to any tool
that needs a credential. Clients use this challenge to start sign-in and select the scopes to request.

`tools/list` and the five contract tools are the same for every caller and touch no upstream, so a stateless call
that skips the handshake is answered without a credential. Jobo's website assistant reads the tool list that way.

The challenge names `/.well-known/oauth-protected-resource` and asks for all three permissions on one consent screen.
`jobs:read` enables live lookups, `managed:write` manages companies and `feeds:write` manages saved feeds.
An expired token gets a `401`. A token missing a permission for the requested tools gets a `403` with
`insufficient_scope` and only the missing scopes in the challenge.

The sign-in server is Jobo's portal (`OAUTH_AUTH_SERVER_URL`). This server forwards the token and does not verify
it: it reads the expiry and the permissions only to answer sooner, and the API's own check is the one that
grants anything. Every account route works on the user the token names, and no request can name another.

An API key on a company or saved-feed tool gets a tool error with the sign-in steps, not a `401`, and is not
forwarded.

The key is read from each request, forwarded to the Jobo API as `X-Api-Key`, and never stored, logged or
echoed. The same holds for a token, sent on as `Authorization: Bearer`. Validation is the API's: this server only checks the key's shape first (the check every Jobo
connector runs), so a mistyped key or an unexpanded `${JOBO_API_KEY}` fails with an explanation and never
leaves.

The hosted server reaches the API from inside the cluster, and the API blocks an address for five minutes
after 60 refused keys in five minutes. So that one client looping on a bad key cannot block everyone's
lookups:

- A key or token the API refuses is answered from memory for a minute, without a request. Only a SHA-256
  hash of it is kept, in memory, bounded in size (`src/rejected-keys.ts`).
- Each lookup carries the caller's address as `X-Forwarded-For`: the chain the edge proxy sent, whose last
  entry is the address the proxy saw, or the socket's address when nothing is in front. The API takes the
  last entry as the client.

What a call runs on is decided by one function, `resolveCaller` in `src/auth.ts`.

## Discovery

- `GET /mcp/server-card`: the MCP Server Card
  ([SEP-2127](https://modelcontextprotocol.io/seps/2127-mcp-server-cards)): name, title, version,
  description, icons, the endpoint URL and the protocol versions it answers. Static, CORS-open, cacheable.
- `GET /.well-known/ai-catalog.json`: points at the card, for a client that knows only the host.
- `tools/list` on `/mcp`, with no key. Each tool carries
  `"world.jobo/api-key": "required" | "not-needed" | "not-accepted"` in its `_meta`, and `securitySchemes` with the
  permission it needs.
- `GET /.well-known/oauth-protected-resource`: where to sign in and for which permissions.

The card is built from the same constants as `server/discover`, and a test fails when it drifts from
`server.json` or `package.json`.

## Self-hosting

```bash
npx jobo-developer-mcp
```

Starts the server on `$PORT` (default `3003`); point your client at `http://localhost:3003/mcp`. Set
`MCP_PUBLIC_URL` to the address the client uses, or it will refuse the sign-in; an API-key header needs no such
setting. From a checkout, `npm ci && npm run build && npm start` does the
same, and a `Dockerfile` is included.

| Variable | Default | Notes |
| --- | --- | --- |
| `JOBO_API_URL` | `https://connect.jobo.world` | Where the lookups go. |
| `MCP_PUBLIC_URL` | `https://dev-mcp.jobo.world` | The public base URL: the resource a client signs in for, the Server Card, and the setup steps the errors print. |
| `OAUTH_AUTH_SERVER_URL` | `https://enterprise.jobo.world` | Where a client is sent to sign in. |
| `PORT` | `3003` | The job-search server uses 3002, the analytics server 3001. |

The requests `build_search_request` and `build_signals_request` write always point at the public API (`https://connect.jobo.world`),
whatever `JOBO_API_URL` is, since that may be an internal address.

## Local mode: stdio

For a client that starts its MCP servers as child processes, and for directories that build a server and
inspect it. `--stdio` lists the same tools over stdin and stdout; nothing listens on a port. 0.2.0 is the first
version with it. There is no sign-in over stdio, so the company and saved-feed tools answer with how to use the
hosted server.

```json
{
  "mcpServers": {
    "jobo-developer": {
      "command": "npx",
      "args": ["-y", "jobo-developer-mcp", "--stdio"],
      "env": {
        "JOBO_API_KEY": "<your key>"
      }
    }
  }
}
```

The key is the `JOBO_API_KEY` environment variable, not a header: there is no HTTP request to carry one.
Leave it out and the server still starts and lists its tools. The five contract tools (`list_filters`,
`describe_search_filters`, `build_search_request`, `describe_signal_filters`, `build_signals_request`) work
as they are, and the three `find_` tools answer with a tool error that names the
variable to set. `JOBO_API_URL` applies as it does when self-hosting; `PORT` and `MCP_PUBLIC_URL` do nothing
here.

From a checkout: `npm ci && npm run build && node dist/index.js --stdio`.

## Directory files

| File | For | What it is |
| --- | --- | --- |
| `server.json` | The MCP Registry | The manifest: the hosted endpoint, and the npm package's two ways to run (HTTP and `--stdio`). |
| `glama.json` | Glama | Names the GitHub accounts that may manage a Glama listing of this repository, because it belongs to an organization. |
| `llms-install.md` | Coding agents, Cline's marketplace | Install steps written for an agent to follow. |
| `.claude-plugin/marketplace.json` | Claude Code | The plugin list that `/plugin marketplace add JoboAI/jobo-developer-mcp` reads. |
| `.agents/plugins/marketplace.json` | Codex | The same for `codex plugin marketplace add JoboAI/jobo-developer-mcp`. Without it, Codex reads the list above and installs the plugin for Claude Code. |
| `plugins/claude-code/` | Claude Code | The **Jobo Dev MCP** plugin: this server's address and two skills. |
| `plugins/codex/` | Codex, ChatGPT | The **Jobo Dev** plugin: the same, for Codex. `submission/mcp.json` replaces the plugin's own in the ZIP for OpenAI. |
| `plugins/pack.mjs` | The person who submits | Writes both ZIP files to `plugins/dist/`. It uploads nothing. |

`src/plugins.test.ts` holds both plugins to this server's tools and address and to the limits of the two directories. The skills are
the same in both: change one copy, and the test fails until the other follows.

## Development

```bash
npm ci && npm run build && npm test
```

```bash
npm run dev
```

The tests need no credentials and no network: `server.test.ts` runs the real app on a socket in front of
a stub of the Jobo API, and refuses to start if the upstream is anything but that stub.

### Layout

| File | What it holds |
| --- | --- |
| `src/index.ts` | The HTTP app: `/mcp` and its sign-in gate, the protected-resource metadata, the Server Card, the AI Catalog, `/health`. |
| `src/server.ts` | The tools, `TOOL_CATALOG`, the server instructions. |
| `src/auth.ts` | Who a call is made as: reading the header, `resolveCaller`, the permissions, the setup steps. |
| `src/companies.ts` | The company tools' output as text. |
| `src/feeds.ts` | The saved-feed fields, inputs and output as text. |
| `src/errors.ts` | What a refusal from the API tells the agent to do next. |
| `src/upstream.ts` | `ENDPOINTS`, the billed-path list, the one function that calls the API. |
| `src/contract.ts` | The filter contract read for a developer: descriptions, body fields, fixed vocabularies. |
| `src/request.ts` | `build_search_request`: validation, the body, `curl` and the CLI command. |
| `src/signals-contract.ts` | The Hiring Signals contract: a copy of core's filter list and type labels, and the rules in words. |
| `src/signals-request.ts` | `build_signals_request`: validation, the query string, the commands. |
| `src/format.ts` | Tool output as text. |
| `src/discovery.ts` | Server Card and AI Catalog. |

### Shared with the job-search server, by copy

`src/discovery.ts` (Server Card, AI Catalog, ETag matching) is a copy of `../mcp/src/discovery.ts`, and
the `Retry-After` parsing and the retry of gateway statuses in `src/upstream.ts` follow
`../mcp/src/upstream.ts`. They are copied, not imported, because each server is built by its own
Dockerfile from its own directory and `../mcp` is mirrored to a public repository on its own; neither can
reach into the other.

`callApi` has since parted from that server's in two places, on purpose: it does not retry a timeout (one
15-second wait, not three), and a `200` whose body is not JSON is reported as that, once, instead of being
retried and then called an unreachable API. The lookup
renderers in `src/format.ts` started from that server's and were rewritten for this server's reader.

The filter contract is not copied. It comes from `@jobo-ai/connector-core`, pinned exactly in
`package.json`; `contract.test.ts` fails when the installed version differs from `../contracts/filters.json`
or gains a filter that cannot be placed in the request body.

## Registry

Published to npm as **`jobo-developer-mcp`** and to the official MCP Registry as
**`world.jobo/developer`** (the `mcpName` in `package.json`; `server.json` in this directory is the
registry manifest). The tag `dev-mcp-vX.Y.Z` publishes npm first, then pushes `server.json` to the registry
under the DNS-verified `world.jobo/*` namespace: see `../RELEASING.md`. The version in `package.json`,
`server.json` (twice) and `src/config.ts` has to match, and a test fails when it does not.
