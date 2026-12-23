/**
 * The managed-company tools' answers: what the API returns, and the text an
 * agent reads. Every text ends in what can follow and what that needs, because
 * that is where an agent would otherwise guess: which rows are the user's pick,
 * which are free, and the exact total a request has to carry.
 *
 * Company names, websites and links come from the catalog and from the user's
 * own list. They are printed as data on their own line.
 */

import { sentence } from "./errors.js";

/** A match only checks the catalog. The agent checks the employer before seeking consent. */
export const VERIFY_COMPANY_WEBSITE =
  "Each new company requires its official website. Before asking for confirmation, use a browser if available " +
  "to verify the employer's identity and website. Follow the site's Careers link to check any `careers_url`. " +
  "If unsure, leave the row out and ask the user for the correct details instead of guessing. " +
  "Run `match_companies` again with any corrected links.";

export interface Company {
  id: string;
  name: string;
  website: string | null;
  job_board_url: string | null;
  country: string | null;
  added: boolean;
}

export interface CompanyMatch {
  /** 1-based position in the list that was sent. */
  row: number;
  name: string | null;
  website: string | null;
  careers_url: string | null;
  status: string;
  reason: string;
  can_request: boolean;
  companies: Company[];
  request_id?: string;
}

/** What outbound feeds bill if the `matched` companies of one call are added. */
export interface Delivery {
  outbound_feeds: string[];
  company_count: number;
  /** Null when the live jobs could not be counted. */
  live_jobs: number | null;
  max_cost_credits: number | null;
  max_cost_usd: number | null;
}

export interface MatchResponse {
  results: CompanyMatch[];
  counts: Record<string, number>;
  can_request_count: number;
  new_company_fee_credits: number;
  max_cost_credits: number;
  max_cost_usd: number;
  balance_credits: number;
  /** Null when adding the `matched` companies bills nothing. */
  delivery?: Delivery | null;
}

/** Older APIs may offer a careers-only row for submission. Keep both forms of the answer consistent with the request schema. */
export function requireRequestWebsites(match: MatchResponse): MatchResponse {
  if (!match.results.some((row) => row.can_request && !row.website?.trim())) return match;
  const results = match.results.map((row) =>
    row.can_request && !row.website?.trim()
      ? { ...row, can_request: false, status: "needs_website", reason: "A new request requires the employer's official website." }
      : row,
  );
  const counts: Record<string, number> = {};
  for (const row of results) counts[row.status] = (counts[row.status] ?? 0) + 1;
  const can_request_count = results.filter((row) => row.can_request).length;
  const max_cost_credits = can_request_count * match.new_company_fee_credits;
  return { ...match, results, counts, can_request_count, max_cost_credits, max_cost_usd: max_cost_credits / 1000 };
}

export interface AddResponse {
  added: Company[];
  already_added: Company[];
}

interface AddedCompany {
  id: string;
  name: string;
}

/** The answer of `add_companies`. A match already showed the rest, and hundreds of companies have to fit in one answer. */
export interface AddedCompanies {
  added_count: number;
  already_added_count: number;
  added: AddedCompany[];
  already_added: AddedCompany[];
}

export function toAdded(result: AddResponse): AddedCompanies {
  const brief = (rows: Company[]): AddedCompany[] => rows.map(({ id, name }) => ({ id, name }));
  return {
    added_count: result.added.length,
    already_added_count: result.already_added.length,
    added: brief(result.added),
    already_added: brief(result.already_added),
  };
}

export interface CompanyRequest {
  id: string;
  status: string;
  reason: string;
  created_at: string;
  completed_at: string | null;
  company_count: number;
  looking_count: number;
  in_review_count: number;
  added_count: number;
  not_added_count: number;
  credits_charged: number;
}

export interface RequestResponse {
  request: CompanyRequest;
  max_cost_credits: number;
  max_cost_usd: number;
}

export interface RequestListResponse {
  requests: CompanyRequest[];
}

export interface RequestDetailResponse {
  request: CompanyRequest;
  companies: {
    input: string;
    status: string;
    reason: string;
    company: { id: string; name: string; website: string | null; job_board_url: string | null } | null;
    credits_charged: number;
  }[];
  next_after: number | null;
}

const number = (value: number): string => value.toLocaleString("en-US");
const plural = (n: number, one: string, many: string): string => (n === 1 ? one : many);
const companies = (n: number): string => `${number(n)} ${plural(n, "company", "companies")}`;

/** 1,500 credits (US$1.50). A credit is a tenth of a US cent. */
export function cost(credits: number): string {
  return `${number(credits)} credits (US$${(credits / 1000).toFixed(2)})`;
}

/** What the caller sent for a row, on one line. */
const sent = (row: CompanyMatch): string =>
  [row.name, row.website, row.careers_url].filter((value) => value).join(" · ") || "(empty)";

function describeCompany(company: Company): string {
  const facts = [company.website, company.country, company.job_board_url].filter(Boolean).join(", ");
  return `${company.name}${facts ? ` (${facts})` : ""}${company.added ? " · already in the feed" : ""} · id ${company.id}`;
}

export function renderMatchRow(row: CompanyMatch): string {
  return [
    `${row.row}. ${sent(row)} → ${row.status}. ${sentence(row.reason)}${row.request_id ? ` Request ${row.request_id}.` : ""}`,
    ...row.companies.map((company) => `   - ${describeCompany(company)}`),
  ].join("\n");
}

/** What a company in the Managed Feed can cost, whichever way it got there. */
const DELIVERED_TOO =
  "An outbound feed that delivers the Managed Feed, or a saved feed based on it, also sends the jobs of a company that is added, and " +
  "the ones new to the account are billed.";

/**
 * What adding the `matched` companies makes outbound feeds bill, and how one yes covers a long
 * list. The figures are per call and add up, so an agent can ask once for all of it.
 */
function renderDelivery(delivery: Delivery, balance: number): string {
  const { outbound_feeds: feeds, live_jobs: jobs, max_cost_credits: most } = delivery;
  const names = feeds.map((name) => `"${name}"`).join(", ");
  const figures =
    jobs === null || most === null
      ? "Their live jobs could not be counted just now."
      : `They have ${number(jobs)} live ${plural(jobs, "job", "jobs")}: at most ${cost(most)}, less for jobs received in the last 30 days.` +
        (most > balance ? ` The balance is ${cost(balance)}, and an outbound feed pauses when it runs out.` : "");
  return (
    `Adding the ${companies(delivery.company_count)} from \`matched\` rows is billed through ${plural(feeds.length, "the outbound feed", "the outbound feeds")} ` +
    `${names}, which also ${plural(feeds.length, "sends", "send")} their jobs. ${figures} Jobs posted later are billed as they are sent. ` +
    "`add_companies` takes the user's yes to this as `accept_delivery_billing: true`. For a list matched in several calls these figures add up, " +
    "so one question with the totals covers the whole list."
  );
}

export function renderMatches(match: MatchResponse): string {
  const has = (status: string): boolean => (match.counts[status] ?? 0) > 0;
  const next: string[] = [];
  if (has("matched")) {
    next.push("`matched`: in the catalog. `add_companies` adds them with the ids above, at no fee.");
  }
  if (has("choose")) {
    next.push("`choose`: several companies fit, and only the user knows which one they mean. Adding it has no fee.");
  }
  if (has("needs_website") || has("invalid")) {
    next.push("`needs_website` and `invalid`: check the links and match again with the company's own website. A job board or social profile cannot replace it.");
  }
  if (has("needs_website") || has("invalid") || match.can_request_count > 0) {
    next.push(VERIFY_COMPANY_WEBSITE);
  }
  if (match.can_request_count > 0) {
    const fee = match.new_company_fee_credits > 0;
    next.push(
      fee
        ? `\`not_found\`: ${companies(match.can_request_count)} can be requested, at ${cost(match.new_company_fee_credits)} each and only ` +
          `for those that get added: at most ${cost(match.max_cost_credits)}. The balance is ${cost(match.balance_credits)}. ` +
          "Show the user the companies, verified links and this total, and wait for their yes. `request_new_companies` takes it as " +
          `\`accepted_max_cost_credits: ${match.max_cost_credits}\`; for fewer companies, ${match.new_company_fee_credits} times their number.`
        : `\`not_found\`: ${companies(match.can_request_count)} can be requested with \`request_new_companies\`, at no fee. ` +
          "Show the user the companies and verified links and wait for their yes. No tool takes a request back.",
    );
    if (match.results.some((row) => row.can_request && row.companies.length > 0)) {
      next.push("Some `not_found` rows list companies already in the catalog that may be the one meant. Adding one of those has no fee.");
    }
    if (fee && match.balance_credits < match.max_cost_credits) {
      next.push("The balance does not cover that total. A request for fewer companies costs less.");
    }
  }
  if (match.delivery) {
    next.push(renderDelivery(match.delivery, match.balance_credits) + (has("choose") ? " A company picked from a `choose` row comes on top." : ""));
  }
  if (match.can_request_count > 0) {
    next.push(DELIVERED_TOO);
  }
  const counts = Object.entries(match.counts).map(([status, n]) => `${number(n)} ${status}`).join(", ");
  return [
    `Matched ${companies(match.results.length)}: ${counts}. Nothing was added, requested or charged.`,
    "",
    ...match.results.map(renderMatchRow),
    ...(next.length > 0 ? ["", "What each status means here:", ...next.map((line) => `- ${line}`)] : []),
  ].join("\n");
}

export function renderAdded(result: AddedCompanies): string {
  const list = (heading: string, rows: AddedCompany[]): string[] =>
    rows.length > 0 ? ["", `${heading} ${rows.map((company) => company.name).join(" · ")}`] : [];
  const lines = [
    `Added ${companies(result.added_count)} to the Managed Feed. Nothing was charged for adding.` +
      (result.already_added_count > 0 ? ` ${companies(result.already_added_count)} ${plural(result.already_added_count, "was", "were")} already there.` : ""),
    ...list("Added:", result.added),
    ...list("Already there:", result.already_added),
  ];
  lines.push(
    "",
    `\`POST /api/jobs/feed/managed\` reads their jobs, billed like any other feed job. ${DELIVERED_TOO}`,
  );
  return lines.join("\n");
}

function renderRequestLine(request: CompanyRequest): string {
  const parts = [
    `${number(request.added_count)} added`,
    ...(request.looking_count > 0 ? [`${number(request.looking_count)} being looked up`] : []),
    ...(request.in_review_count > 0 ? [`${number(request.in_review_count)} in review`] : []),
    ...(request.not_added_count > 0 ? [`${number(request.not_added_count)} not added`] : []),
  ];
  return (
    `Request ${request.id}: ${request.status}. ${companies(request.company_count)}: ${parts.join(", ")}. ` +
    `${request.credits_charged > 0 ? `Charged: ${cost(request.credits_charged)}. ` : ""}${sentence(request.reason)}`
  );
}

export function renderRequested(result: RequestResponse): string {
  const fee =
    result.max_cost_credits > 0
      ? `The fee is at most ${cost(result.max_cost_credits)}, and only for companies that get added.`
      : "There is no fee.";
  return [
    `Requested ${companies(result.request.company_count)}. ${fee} ${DELIVERED_TOO}`,
    renderRequestLine(result.request),
    "",
    `The request is in. Jobo reviews each new job board before adding it, so it is not instant. \`check_company_requests\` with request_id ` +
      `"${result.request.id}" shows how it is doing. The same companies are refused while this request is open, so it does not need to be sent again.`,
  ].join("\n");
}

export function renderRequestList(result: RequestListResponse): string {
  if (result.requests.length === 0) return "This account has not requested any companies yet.";
  return [
    `The account's latest ${plural(result.requests.length, "request", `${number(result.requests.length)} requests`)}, newest first:`,
    ...result.requests.map((request) => `- ${renderRequestLine(request)}`),
    "",
    "With a `request_id`, this tool shows each company in it.",
  ].join("\n");
}

export function renderRequestDetail(result: RequestDetailResponse): string {
  const lines = [renderRequestLine(result.request), ""];
  for (const row of result.companies) {
    const company = row.company ? ` ${row.company.name} · id ${row.company.id}.` : "";
    const charged = row.credits_charged > 0 ? ` Charged ${cost(row.credits_charged)}.` : "";
    lines.push(`- ${row.input} → ${row.status}. ${sentence(row.reason)}${company}${charged}`);
  }
  if (result.next_after != null) {
    lines.push("", `More companies follow, from \`after: ${result.next_after}\`.`);
  }
  return lines.join("\n");
}
