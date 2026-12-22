/**
 * The saved-feed tools: the conditions a feed takes, what the API returns, and
 * the text an agent reads.
 *
 * `FEED_FIELDS` is the Feed Builder's own field list (`FeedFieldCatalog` in the
 * API). The API checks every condition again and says what is wrong, down to a
 * value no live job has; this copy is what an agent reads before it writes one.
 *
 * Feed names, job titles and company names are printed as data on their own line.
 */

import { COMPANY_REVENUES, COMPANY_SIZES, JOB_SEARCH_FILTERS } from "@jobo-ai/connector-core";
import { z } from "zod";

import { sentence } from "./errors.js";

export const FEED_BASES = ["all", "managed"] as const;
export const FEED_OPERATORS = ["in", "not_in", "any", "none", "gte", "lte", "is"] as const;

/** The API's limits. */
export const MAX_CONDITIONS = 30;
export const MAX_CONDITION_VALUES = 100;
export const MAX_EXCLUDED = 1_000;

/** The fixed values of a search filter, which the feed field of the same meaning shares. */
function fixed(filter: string): string {
  const options = JOB_SEARCH_FILTERS.find((entry) => entry.key === filter)?.options;
  if (!options) throw new Error(`No fixed values for ${filter}`);
  return options.join(", ");
}

const facet = (name: string): string => `look up with \`find_filter_values\`, facet \`${name}\``;

/** Every field a condition can use: its operators, and where its values come from. */
export const FEED_FIELDS = {
  "company.ats": { ops: ["in", "not_in"], values: facet("sources") },
  "company.industry": { ops: ["any", "none"], values: facet("industries") },
  "company.primary_industry": { ops: ["in", "not_in"], values: `the one main industry; ${facet("industries")}` },
  "company.category": { ops: ["any", "none"], values: facet("company_categories") },
  "company.size": { ops: ["in", "gte", "lte"], values: COMPANY_SIZES.join(", ") },
  "company.revenue": { ops: ["in", "gte", "lte"], values: `US$ a year: ${COMPANY_REVENUES.join(", ")}` },
  "company.agency": { ops: ["is"], values: "true or false: a staffing agency" },
  "job.work_model": { ops: ["in", "not_in"], values: fixed("work_model") },
  "job.employment_type": { ops: ["in", "not_in"], values: fixed("employment_type") },
  "job.experience_level": { ops: ["in", "not_in"], values: fixed("experience_level") },
  "job.language": { ops: ["in", "not_in"], values: "ISO 639-1 codes, such as en or de" },
  "job.category": { ops: ["in", "not_in"], values: facet("job_categories") },
  "job.subcategory": { ops: ["in", "not_in"], values: facet("job_subcategories") },
  "job.occupation": { ops: ["in", "not_in"], values: `occupation ids; ${facet("occupations")}` },
  "job.location": { ops: ["in"], values: "takes `locations`, not `values`; look up with `find_locations`" },
  "job.posted_within_days": { ops: ["lte"], values: "one number of days, as text: a window that moves with time" },
  "job.posted_after": { ops: ["gte"], values: "one ISO 8601 date" },
} as const satisfies Record<string, { ops: readonly (typeof FEED_OPERATORS)[number][]; values: string }>;

const FIELD_GUIDE = Object.entries(FEED_FIELDS)
  .map(([field, { ops, values }]) => `- ${field} (${ops.join(", ")}): ${values}`)
  .join("\n");

// ─────────────────────────────────────────────────────────────────────────────
//  Inputs
// ─────────────────────────────────────────────────────────────────────────────

export const feedId = z.guid().describe("The feed's id, from `list_feeds`.");
export const feedRevision = z
  .number()
  .int()
  .min(1)
  .describe("The feed's `revision` as you last read it. If the feed changed since, nothing happens and you are told.");
export const feedBase = z
  .enum(FEED_BASES)
  .describe("Which jobs the feed starts from: `all` for every job in Jobo, `managed` for the companies in the user's Managed Feed.");

/** Strict, like the company inputs: a dropped field here would be a filter lost without a word. */
export const feedConditions = z
  .array(
    z.strictObject({
      field: z.enum(Object.keys(FEED_FIELDS) as [string, ...string[]]),
      op: z.enum(FEED_OPERATORS),
      values: z.array(z.string().trim().min(1)).min(1).max(MAX_CONDITION_VALUES).optional().describe("A job needs to fit one of them."),
      locations: z
        .array(z.strictObject({ country: z.string().trim().min(1), region: z.string().optional(), city: z.string().optional() }))
        .min(1)
        .max(MAX_CONDITION_VALUES)
        .optional()
        .describe("For `job.location` only, as `find_locations` returns them. The country is required."),
    }),
  )
  .max(MAX_CONDITIONS)
  .describe(
    `Up to ${MAX_CONDITIONS} conditions. A job must meet all of them; an empty list keeps every job. One condition per field and ` +
      `operator. Fields, with their operators and values:\n${FIELD_GUIDE}`,
  );

export const excludedCompanies = z
  .array(z.guid())
  .max(MAX_EXCLUDED)
  .describe(
    "Companies whose jobs never appear in the feed, whatever the conditions say. Ids from `find_companies`: pass every id it returns for a company.",
  );

// ─────────────────────────────────────────────────────────────────────────────
//  Answers
// ─────────────────────────────────────────────────────────────────────────────

export interface FeedSummary {
  id: string;
  name: string;
  description: string | null;
  base: string;
  condition_count: number;
  excluded_company_count: number;
  revision: number;
  outbound_feeds: string[];
  live_jobs?: number;
  updated_at: string;
}

export interface FeedListResponse {
  feeds: FeedSummary[];
}

export interface FeedResponse {
  feed: FeedSummary;
  conditions: Record<string, unknown>[];
  excluded_companies: { id: string; name: string | null; website: string | null }[];
}

export interface FeedPreviewResponse {
  live_jobs: number;
  companies: number;
  updated_in_last_month: number;
  top_sources: string[];
  top_countries: string[];
  top_industries: string[];
  sample_jobs: { title: string; company: string; location: string | null; date_posted: string | null }[];
}

export interface FeedDeletedResponse {
  id: string;
  name: string;
}

/** One problem of a refused feed, pointing into the conditions that were sent. */
export interface FeedProblem {
  path: string;
  message: string;
}

export const renderProblems = (problems: FeedProblem[]): string[] =>
  problems.map((problem) => `- ${problem.path}: ${sentence(problem.message)}`);

const number = (value: number): string => value.toLocaleString("en-US");
const count = (n: number, one: string, many = `${one}s`): string => `${number(n)} ${n === 1 ? one : many}`;

const readPath = (id: string): string => `POST /api/jobs/feed/${id}`;

/** What the feed starts from and how it is narrowed, on one line. */
function contents(feed: FeedSummary): string {
  const narrowed = [
    feed.condition_count === 0 ? "no conditions" : count(feed.condition_count, "condition"),
    ...(feed.excluded_company_count > 0 ? [`${count(feed.excluded_company_count, "company", "companies")} excluded`] : []),
  ].join(", ");
  return `${feed.base === "managed" ? "Jobs of the Managed Feed's companies" : "All jobs"}, ${narrowed}`;
}

const deliveredBy = (feed: FeedSummary): string => feed.outbound_feeds.map((name) => `"${name}"`).join(", ");

export function renderFeedList({ feeds }: FeedListResponse): string {
  if (feeds.length === 0) {
    return "This account has no saved feeds yet. To make one, try conditions with `preview_feed`, then save them with `create_feed`.";
  }
  return [
    `${count(feeds.length, "saved feed")}, last changed first:`,
    ...feeds.map((feed) =>
      [
        `- ${feed.name}`,
        contents(feed),
        ...(feed.live_jobs === undefined ? [] : [`${count(feed.live_jobs, "live job")} at its last preview`]),
        ...(feed.outbound_feeds.length > 0 ? [`delivered by the outbound feed ${deliveredBy(feed)}`] : []),
        `revision ${feed.revision}`,
        `id ${feed.id}`,
      ].join(" · "),
    ),
    "",
    "`get_feed` shows a feed's conditions, `preview_feed` what it holds now.",
  ].join("\n");
}

function renderFeed({ feed, conditions, excluded_companies: excluded }: FeedResponse): string[] {
  const lines = [`${feed.name} · revision ${feed.revision} · id ${feed.id}`, `${contents(feed)}.`];
  if (feed.description) lines.push(`Description: ${feed.description}`);
  if (conditions.length > 0) lines.push("", "Conditions:", ...conditions.map((condition) => `- ${JSON.stringify(condition)}`));
  if (excluded.length > 0) {
    const more = feed.excluded_company_count - excluded.length;
    lines.push(
      "",
      `Excluded companies${more > 0 ? ` (the latest ${number(excluded.length)} of ${number(feed.excluded_company_count)})` : ""}:`,
      ...excluded.map((company) => `- ${company.name ?? "No longer in the catalog"}${company.website ? ` (${company.website})` : ""} · id ${company.id}`),
    );
  }
  return lines;
}

const resendNote = (feed: FeedSummary): string =>
  `Delivered by the outbound feed ${deliveredBy(feed)}: changing its source, conditions or excluded companies sends the whole feed ` +
  "again there, and jobs new to the account are billed. It cannot be deleted while it is delivered.";

export function renderFeedDetail(result: FeedResponse): string {
  return [
    ...renderFeed(result),
    "",
    ...(result.feed.outbound_feeds.length > 0 ? [resendNote(result.feed), ""] : []),
    `To change it, call \`update_feed\` with revision ${result.feed.revision}. \`conditions\` replaces the whole list, so send the ones above ` +
      "with your change made in them.",
  ].join("\n");
}

export function renderFeedSaved(result: FeedResponse, verb: "Created" | "Updated"): string {
  const { feed } = result;
  return [
    `${verb} the saved feed. ${verb === "Created" ? "Nothing was billed." : "The change itself is free."}`,
    ...renderFeed(result),
    "",
    verb === "Created"
      ? `Next: your user's code reads its jobs with \`${readPath(feed.id)}\` and their API key. Each job new to the account is billed, like on ` +
        "the main feed; keep `batch_size` small while testing."
      : `Code reads it with \`${readPath(feed.id)}\` as before. If its source, conditions or excluded companies changed, a scan in progress has to ` +
        "start again: the API answers it with `feed_changed`.",
  ].join("\n");
}

export function renderFeedPreview(preview: FeedPreviewResponse, saved: boolean): string {
  if (preview.live_jobs === 0) {
    return (
      "No live job fits this feed right now. Nothing was saved or billed. Take out the narrowest condition and preview again, or tell " +
      "your user which condition leaves nothing."
    );
  }
  const top = (label: string, values: string[]): string[] => (values.length > 0 ? [`${label}: ${values.join(", ")}.`] : []);
  return [
    `${count(preview.live_jobs, "live job")} at ${count(preview.companies, "company", "companies")}. ${number(preview.updated_in_last_month)} of the ` +
      "jobs were new or updated in the last 30 days, about what a month of syncing reads.",
    ...top("Most jobs from", preview.top_sources),
    ...top("Countries", preview.top_countries),
    ...top("Industries", preview.top_industries),
    "",
    "A few of its jobs:",
    ...preview.sample_jobs.map((job) =>
      `- ${[job.title, job.company, job.location, job.date_posted && `posted ${job.date_posted.slice(0, 10)}`].filter(Boolean).join(" · ")}`,
    ),
    "",
    saved
      ? "Nothing was billed. Reading the feed is: each job new to the account is billed once per 30 days."
      : "Nothing was saved or billed. Next: show your user the count and a few of these jobs. When it is what they want, save it with " +
        "`create_feed` or `update_feed` and the same conditions. Reading the feed bills each job new to the account.",
  ].join("\n");
}

export const renderFeedDeleted = (feed: FeedDeletedResponse): string =>
  `Deleted the saved feed "${feed.name}" (id ${feed.id}). Code that calls \`${readPath(feed.id)}\` now gets a 404: point your user to any in this project.`;
