# Installing the Jobo developer MCP server

For an AI agent setting this server up for a developer. It gives a coding agent tools for writing code against
the Jobo jobs API: company ids, filter values, places, the filter contracts, and checked search and Hiring
Signals requests. For a signed-in user it also adds companies to their Managed Feed and manages their saved
feeds. It never searches jobs and never reads signals.

## Option 1: the hosted server, with a sign-in (recommended)

Streamable HTTP at `https://dev-mcp.jobo.world/mcp`. No key and no header.

Claude Code:

```bash
claude mcp add --transport http jobo-developer https://dev-mcp.jobo.world/mcp
claude mcp login jobo-developer
```

Codex (`codex mcp login jobo-developer` if the browser does not open by itself):

```bash
codex mcp add jobo-developer --url https://dev-mcp.jobo.world/mcp
```

Any other client:

```json
{
  "mcpServers": {
    "jobo-developer": {
      "url": "https://dev-mcp.jobo.world/mcp"
    }
  }
}
```

The developer signs in and approves the permissions in their own browser. Do not do that step for them.

## Option 2: the hosted server, with an API key

For a client that cannot sign in. The key runs `find_companies`, `find_filter_values` and `find_locations`; the company and
saved-feed tools need the sign-in.

```json
{
  "mcpServers": {
    "jobo-developer": {
      "url": "https://dev-mcp.jobo.world/mcp",
      "headers": {
        "Authorization": "Bearer <the developer's Jobo API key>"
      }
    }
  }
}
```

The developer creates a key at https://enterprise.jobo.world/api-keys. Ask them to put it in the `JOBO_API_KEY`
environment variable; if the client expands environment variables in its config, write the variable instead of
the key. Never write the key into a file that could be committed.

## Option 3: local, over stdio

For a client that starts servers as child processes. Needs Node.js 20 or later. There is no sign-in here, so it
has the same reach as an API key.

```json
{
  "mcpServers": {
    "jobo-developer": {
      "command": "npx",
      "args": ["-y", "jobo-developer-mcp", "--stdio"],
      "env": {
        "JOBO_API_KEY": "<the developer's Jobo API key>"
      }
    }
  }
}
```

## Check it works

1. List the server's tools. There are eighteen.
2. Call `list_filters` with no arguments. It needs no credential and returns the fixed filter vocabularies.
3. Call `find_companies` with `{"q": "stripe"}`. It returns companies with their ids.
4. Signed in, call `list_feeds`. It returns the developer's saved feeds, or says there are none.

If a tool answers that it needs a sign-in or a key, the error text says what to do.

## Requesting a new company

Use `match_companies` first. You can start with a careers link, but each `request_new_companies` row requires the
employer's own `website`. If you have a browser, use it to research the employer and verify the official site.
Follow its careers link to check that any optional `careers_url` is the right public job board. Never guess.
Ask the developer about uncertain rows and leave them out until resolved.

Recheck corrected rows with `match_companies`. Show the developer the proposed companies and links marked
`can_request` and wait for confirmation. Requests are free and cannot be withdrawn.
