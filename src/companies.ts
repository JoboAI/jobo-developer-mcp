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

export interface MatchResponse {
  results: CompanyMatch[];
  counts: Record<string, number>;
  can_request_count: number;
  new_company_fee_credits: number;
  max_cost_credits: number;
  max_cost_usd: number;
  balance_credits: number;
}

export interface AddResponse {
  added: Company[];
  already_added: Company[];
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

/** What a company in the Managed Feed can cost beyond any fee, whichever way it got there. */
const DELIVERED_TOO =
  "An outbound feed that delivers the Managed Feed, or a saved feed based on it, also sends the jobs of a company that is added, and " +
  "the ones new to the account are billed.";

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
    next.push("`needs_website` and `invalid`: these need the company's real website or careers page, from the user.");
  }
  if (match.can_request_count > 0) {
    next.push(
      `\`not_found\`: ${companies(match.can_request_count)} can be requested, at ${cost(match.new_company_fee_credits)} each and only ` +
        `for those that get added: at most ${cost(match.max_cost_credits)}. The balance is ${cost(match.balance_credits)}. ` +
        "Show the user the companies and this total, and wait for their yes. `request_new_companies` takes it as " +
        `\`accepted_max_cost_credits: ${match.max_cost_credits}\`; for fewer companies, ${match.new_company_fee_credits} times their number.`,
    );
    if (match.results.some((row) => row.can_request && row.companies.length > 0)) {
      next.push("Some `not_found` rows list companies already in the catalog that may be the one meant. Adding one of those has no fee.");
    }
    if (match.balance_credits < match.max_cost_credits) {
      next.push("The balance does not cover that total. A request for fewer companies costs less.");
    }
  }
  if (has("matched") || has("choose") || match.can_request_count > 0) {
    next.push(`Beyond the fee: ${DELIVERED_TOO.charAt(0).toLowerCase()}${DELIVERED_TOO.slice(1)}`);
  }
  const counts = Object.entries(match.counts).map(([status, n]) => `${number(n)} ${status}`).join(", ");
  return [
    `Matched ${companies(match.results.length)}: ${counts}. Nothing was added, requested or charged.`,
    "",
    ...match.results.map(renderMatchRow),
    ...(next.length > 0 ? ["", "What each status means here:", ...next.map((line) => `- ${line}`)] : []),
  ].join("\n");
}

export function renderAdded(result: AddResponse): string {
  const lines = [`Added ${companies(result.added.length)} to the Managed Feed. Nothing was charged.`];
  for (const company of result.added) lines.push(`- ${describeCompany({ ...company, added: false })}`);
  if (result.already_added.length > 0) {
    lines.push("", "Already there:");
    for (const company of result.already_added) lines.push(`- ${describeCompany({ ...company, added: false })}`);
  }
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
    `Charged so far: ${cost(request.credits_charged)}. ${sentence(request.reason)}`
  );
}

export function renderRequested(result: RequestResponse): string {
  return [
    `Requested ${companies(result.request.company_count)}. The fee is at most ${cost(result.max_cost_credits)}, and only for companies that get added. ${DELIVERED_TOO}`,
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
