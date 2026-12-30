# Changelog

## 0.6.0

### Added

- **Two videos in the README**: adding company jobs to your own tool with Claude Code, and a jobs tab with Codex.

- **`company_is_agency` in `describe_search_filters` and `build_search_request`**: false leaves out jobs posted by
  recruitment and staffing agencies, true returns only theirs.

- **`add_companies` is refused until the user agrees to what outbound feeds bill.** When a running outbound feed delivers
  the Managed Feed, or a saved feed based on it, the API adds nothing without `accept_delivery_billing: true` and says
  what it would cost. Accounts that would not be billed notice nothing.
- **`match_companies` says so up front**, in `delivery`: the outbound feeds, the live jobs of the `matched` companies and
  the most those can cost. The figures of several calls add up, so a list of hundreds takes one question.
- **Plugins for Claude Code (Jobo Dev MCP) and Codex (Jobo Dev)** in `plugins/`: this server's address and two skills each.
  Both apps can add this repository by name and install from it.

### Changed

- **New company requests require the employer's own `website`.** A `careers_url` is optional. Agents can still match
  existing companies by careers link. The Claude Code and Codex guides tell agents to verify the employer and links
  with a browser when available and show the proposed requests for confirmation.
- **Requesting a new company is free.** Jobo dropped the fee on 2026-12-23. `request_new_companies` no longer needs
  `accepted_max_cost_credits`, and neither its texts nor the answers of `match_companies` name a price. If the API ever
  reports a fee, the answers show it and the total has to be sent, as before.
- **`add_companies` takes 500 companies per call**, up from 100. Its answer now has the counts, and the id and name of each
  company, so that a long list fits.

- **`preview_feed` says why a sample or a country is there.** A job can list several places, and it counts when any
  one of them fits. A sample now shows the place that fits first, how many more the job lists and its work model, and
  the country line says that it counts every place.
- **The feed tools say how places match**: as a whole, by name or by country and state code, with `region` narrowing a `city` in the US,
  Canada and Australia only. `create_feed` no longer says that it checks places; it checks the other values.
- **`add_companies` and `request_new_companies` are marked destructive** (`destructiveHint: true`). The first can make
  an outbound feed deliver and bill the added companies' jobs, the second sends a request that no tool takes back.
  A client may now ask before it runs them.
- **The request builders say when they rewrite a value.** `Remote` was turned into `remote` without a word; a warning
  now names each such value. Only the case of a language or country code is still corrected silently. `list_filters` no longer calls the display values invalid: the API understands
  them, but only the lowercase ones are documented.
- **Tool descriptions and instructions state facts.** They say what a tool does, what it changes, what it
  costs and what the API refuses. They tell the model to get the
  user's yes before a request for new companies, a re-send or a delete, before it adds companies whose jobs an outbound feed may bill,
  and before it runs a billed command. The instructions name no other server, and an
  answer about a low balance no longer links to a page that sells credits.
- **What a new company can cost once it is added is said everywhere.** When an outbound feed delivers the Managed Feed, or
  a saved feed based on it, an added company's jobs are delivered and the new ones billed. `match_companies`,
  `add_companies`, `request_new_companies` and their answers now say so.
- **A fault inside this server is reported as one**, where it used to read "Could not reach the Jobo API".
- **An occupation is found by the words of its id too.** `backend developer` found nothing, because that occupation's id is
  `jobo:backend-developer` and its name "Backend Engineer". A signed-in search needs the matching change in the Jobo API.
- **`match_companies` says what `duplicate` covers**: a new company listed twice. One the catalog has keeps its own status on
  every row.

## 0.5.0

Sign in with your Jobo account, and the server works on it: ten new tools add companies to your Managed Feed
and make, change and delete your saved feeds.

### Added

- **Sign-in (OAuth).** Add the URL with no header and the client opens Jobo's sign-in. One consent screen covers
  every tool, with three permissions: `jobs:read`, `managed:write` and `feeds:write`. The server publishes
  `/.well-known/oauth-protected-resource`.
- **Managed Feed companies**: `match_companies` (free, changes nothing), `add_companies` (free),
  `request_new_companies` (a fee for each company added after review) and `check_company_requests`. A request has to carry
  the exact total the user accepted. A company name alone never matches.
- **Saved feeds**: `list_feeds`, `get_feed`, `preview_feed`, `create_feed`, `update_feed` and `delete_feed`. A change or a
  delete carries the feed's revision, a delete also its exact name, and a change that would make an outbound feed
  send everything again is refused until the user accepts that.
- **Strict inputs** on the new tools: an unknown field, a value no live job has, or half a preview is refused with
  what to send instead.

### Changed

- **Connecting now takes a sign-in or an API key.** `initialize` and `server/discover` with neither answer with an
  HTTP 401 and a sign-in challenge. A client that was added with no key signs in the next time it connects; one that
  sends a key sees no change.
- **A tool that needs a credential and gets none answers with the same 401**, where it used to return a tool error.
  That is what starts a client's sign-in.
- **An API key runs the three `find_` lookups only**, as before. The new tools answer it with the steps to sign in.
- `_meta["world.jobo/api-key"]` has a third value, `not-accepted`, for the tools that need the sign-in.
- **Local mode (`--stdio`)** has no sign-in: the new tools are listed and say how to use the hosted server.

## 0.4.0

Hiring Signals: the two signals tools know `sort`, and the polling advice is the stored-order one. The old
advice (pass `created_after` minus five minutes and skip ids already held) bills every signal in the overlap
again; the API's `sort=created_asc` makes it unnecessary.

### Added

- **`sort`** on `build_signals_request`, for both endpoints: `detected_desc` (the default, newest detection
  day first) or `created_asc` (the order signals were stored in, oldest first). Any other value is an error
  and no request is built, as the API answers it with a 400 naming `sort`. The default is left out of the
  URL; `created_asc` is put in. Nothing is sent, as before.
- **`describe_signal_filters` describes `sort`** under `paging`, beside `limit` and `cursor`: both values,
  the default, the one to poll in, and that a `next_cursor` belongs to the sort it was issued under.
- **Two warnings from `build_signals_request`**: `created_after` without `sort=created_asc` (the default order
  cannot be resumed from a timestamp; add `sort: "created_asc"`), and `sort=created_asc` with neither
  `created_after` nor `cursor` (the read starts at the oldest signal there is and bills each one).

### Changed

- **The polling recipe**, in `describe_signal_filters`, in `build_signals_request`'s notes and in its
  `created_after` error: keep the `created_at` of the last signal processed as the string the API sent,
  request `sort=created_asc&created_after=<that value>&limit=<n>`, process in order. No overlap and no list of
  seen ids. When `has_more` is true, continue with `cursor` and the same `sort`, or next time from the kept
  `created_at`. Signals stored before 2026-11-24 share one `created_at` per batch, and only a cursor continues
  inside one.
- **The `jobo signals` command `build_signals_request` writes carries `--sort created_asc`** when the request
  does. That flag is in jobo-cli 0.6.0 and later.
- **The tool descriptions and the server instructions** say to poll in stored order.
- **The drift test** holds the sort values, the default and the poll order to `contracts/signals.json`.

## 0.3.0

Hiring Signals: two tools that describe and write the requests for `GET /api/signals` and
`GET /api/companies/{id}/signals`. Neither sends them, and no tool on this server can.

### Added

- **`describe_signal_filters`** (no key): every signals filter with its type, values or range and what it
  matches; which filters the per-company endpoint takes; the focus-filter rule (a signal is returned when it
  agrees with every focus filter its type carries, and its type carries at least one of those set); paging;
  what a read costs; and how to poll for new signals with `created_after` without paying twice for more than
  a five-minute overlap.
- **`build_signals_request`** (no key): checks a set of signals filters, an optional `company_id`, `limit`
  and `cursor`, and returns the `GET` request, a `curl` command, a PowerShell command and a `jobo signals`
  command. It refuses an unknown filter, a value outside `types`, `seniority` or `company_sizes`, a list
  value with a comma, more than 100 values, a number out of range, a date in the wrong shape, and, with
  `company_id`, each filter the per-company endpoint does not take, by name. The result gives `limit` as the
  most the request can bill.

### Changed

- **The billed-endpoint guard covers signals.** `/api/signals` and `/api/companies/{id}/signals` are billed
  paths: every signal returned costs ten times a job, and a signal read again is billed again. A test fails
  if either is ever reachable from this server.
- **The server instructions** name the two signals tools and say what a signal read costs.

The pinned `@jobo-ai/connector-core` (0.5.0) has no signals. `src/signals-contract.ts` holds a copy of
core's signals filters and type labels until core 0.7.0 is on npm; a test fails when the copy drifts from
`contracts/signals.json`.

## 0.2.1

Fixes from a code review: refused keys, the caller's address, and the request `build_search_request` writes.

### Added

- **`build_search_request` returns a PowerShell command** next to the `curl` one, for Windows PowerShell 5.1
  and PowerShell 7. It reads the key from `$env:JOBO_API_KEY` and sends the body in ASCII.

### Changed

- **The request's `X-Api-Key` header is described, not written as `$JOBO_API_KEY`.** That is POSIX shell
  syntax, and pasted into JavaScript or PowerShell it was sent as those characters. The header now says the
  key is read from the `JOBO_API_KEY` environment variable, and the text result shows how in Node and Python.
- **No fixed price.** The billing note and the server instructions no longer say 3 credits a job: the rate
  depends on the account's pricing. They say a search is billed per job returned, included jobs first, at
  the account's pay-as-you-go rate as published on the billing page. `billing` in the result drops
  `max_credits` and `max_usd` and keeps `max_jobs_billed`.

### Fixed

- **One client with a bad key no longer gets everyone's lookups blocked.** The API blocks an address for
  five minutes after 60 refused keys in five minutes, and every hosted caller reached it from this server's
  address. A key the API refuses is now answered from memory for a minute, with the API's own words and
  without a request; only a SHA-256 hash of the key is kept. The hosted server also sends the caller's
  address upstream as `X-Forwarded-For`.
- **A bug no longer passes for an outage.** Any `TypeError` used to count as "the API is unavailable", so a
  fault in this server's own code made `find_filter_values` drop the live counts without a word. Only a
  connection that failed on every try counts now.

## 0.2.0

Local mode: run the server over stdio, with the key in an environment variable.

### Added

- **`--stdio`** serves MCP over stdin and stdout instead of HTTP, for clients that start a server as a
  child process and for directories that build and inspect one. `npx jobo-developer-mcp --stdio`.
- **The key comes from `JOBO_API_KEY` in local mode.** There is no HTTP request, so no header. Without it
  the server starts, lists its six tools and answers the three contract tools; the three `find_` tools say
  which variable to set.
- `server.json` lists the stdio way of running the package next to the HTTP one.
- `glama.json` and `llms-install.md`, for directories that read a repository.

### Changed

- In local mode the tool descriptions, the server instructions and the key errors name the environment
  variable instead of the `Authorization` header, and requests to the Jobo API carry `(stdio)` in the
  `User-Agent`.

Nothing changes for the hosted server or for `npx jobo-developer-mcp` without the flag.

## 0.1.0

First version. A developer-facing MCP server: reference lookups for writing code against the Jobo REST
API, for use inside a coding agent. Separate from the job-search server, which is unchanged.

### Added

- **`find_companies`:** company name or domain prefix → each company's ids, domain, HQ country and live job
  count.
- **`find_filter_values`:** values of one open-vocabulary filter (sources, skills, industries, company
  categories, job categories and subcategories, occupations) with live job counts. For occupations, a role
  name finds the occupation id: the taxonomy is cached for five minutes, and the matches still come back,
  without counts, when the API cannot give the counts.
- **`find_locations`:** how a place name resolves, with the string the search `location` filter takes and
  the object the feed's `locations` takes. The free place lookup, not the billed geocoder.
- **`list_filters`:** the fixed vocabularies, from the shared connector contract. No key.
- **`describe_search_filters`:** the whole job-search filter contract: name, type, accepted values or
  lookup tool, `exclude_` twin, body field with an example, CLI flag. No key.
- **`build_search_request`:** checks a set of filters against the contract and returns the request for
  `POST /api/jobs/search`, a `curl` command and a `jobo` CLI command. It does not send the request. No key.
  A wrong type, an unknown name or a date that is not on the calendar is answered with what to send instead.
- **Auth by API key:** the caller's Jobo API key as `Authorization: Bearer <key>` (or `X-Api-Key`),
  forwarded to the API as `X-Api-Key`. No OAuth. A lookup with no key returns a tool error that shows the
  header to add and where to create a key.
- **Discovery with no key:** the handshake and `tools/list`, a Server Card at `/mcp/server-card` and an AI
  Catalog at `/.well-known/ai-catalog.json`.
- **A guard against billed endpoints:** tools can only name one of four free endpoints, and tests fail if
  any tool reaches job search, the feed or the geocoder.
- Server instructions that say what the server is for, that job search lives on the job-search server and
  the REST API, and which calls are billed.
- `server.json`, the registry manifest for `world.jobo/developer`, and an `npx jobo-developer-mcp` entry
  point for running a copy yourself.
