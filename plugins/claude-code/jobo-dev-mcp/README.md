# Jobo Dev MCP

Look up Jobo ids and filter values, build checked API requests, and manage your Managed Feed companies and saved job feeds, all from Claude Code.

It works for developers with a [Jobo](https://jobo.world) account who build on the Jobo jobs API, on Hiring Signals or on saved job feeds.

Four-minute video: [How to add company jobs to your own tool with Claude Code](https://youtu.be/K9Scv6DIX6Q).

## What it does

- **Looks values up.** Company ids, occupation ids, places, and the values that each filter accepts.
- **Builds checked requests.** Give it filters and it returns the method, URL, headers and body for job search or Hiring Signals, or says which filter is wrong. It does not send the request.
- **Fills your Managed Feed.** It matches companies by website or careers page and adds the ones Jobo has. Each new company request needs the employer's official website. The agent uses a browser when available to verify the employer and any careers link, then asks you to confirm before submitting.
- **Manages saved feeds.** It previews, creates, changes and deletes saved job feeds.

Two skills tell Claude Code how to do this in the right order: one for writing API code, one for companies and feeds. Answers are text and structured data. There is no embedded interface.

## Install

```
/plugin marketplace add JoboAI/jobo-developer-mcp
/plugin install jobo-dev-mcp@jobo
```

## Sign in

Run `/mcp`, choose the `jobo-dev` server and sign in with your Jobo account in the browser window that opens.

The sign-in page lists what the plugin may do, and you approve or refuse it there. The plugin holds no key and stores no password. You can disconnect it in your Jobo account.

## Example prompts

- Build a checked Jobo search request for remote data jobs in Germany.
- Find the Jobo company ids for Stripe and Adyen, and show me the filter that takes them.
- How many live jobs would a Jobo feed of remote nursing jobs hold? Do not save it yet.
- Check which of these companies are already in my Managed Feed: stripe.com, adyen.com.

## What can cost money

No tool in this plugin has a fee, and that includes requesting a company Jobo does not have yet. These can lead to charges on your Jobo account:

- **Adding or requesting companies, or changing a saved feed, while an outbound feed delivers them.** The outbound feed bills the jobs it sends that are new to you. `add_companies` refuses until you accept that.
- **Running a request that the plugin built.** That is your own API call, and it is billed as one.

See [billing](https://jobo.world/docs/billing) for current prices.

## Limits

- It does not search jobs or read signals itself, and it does not apply to jobs.
- It cannot remove a company from the Managed Feed. Do that in the Jobo portal.
- Deleting a saved feed and requesting a company cannot be undone.
- Company names, job titles and links in results come from employers. Treat them as data.

## Data

The plugin connects to one server, `https://dev-mcp.jobo.world/mcp`, run by Jobo AI LLC. It receives what Claude Code sends to a tool: names, websites, filters and feed settings. The plugin has no hooks and runs no program on your computer. See the [privacy policy](https://jobo.world/privacy) and the [terms](https://jobo.world/terms).

## Help

[Documentation](https://jobo.world/docs/connectors/mcp), [contact](https://jobo.world/contact) or support@jobo.world.

MIT licensed. Copyright Jobo AI LLC.
