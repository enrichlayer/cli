import type { V3Path } from "./generated/v3-params.js";

export interface CommandDef {
  path: V3Path;
  description: string;
  rows?: string;
  body?: true;
  renamedParams?: Record<string, string>;
  checkParams?: (params: Record<string, unknown>) => string | null;
}

const PERSON_IDENTIFIERS = ["profile", "email", "twitter", "facebook", "github", "personId"];
const COMPANY_IDENTIFIERS = ["url", "domain"];
const JOB_IDENTIFIERS = ["url", "jobId"];

function flagOf(name: string): string {
  return `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

function isGiven(value: unknown): boolean {
  return typeof value === "string" ? value.trim() !== "" : value !== undefined;
}

function exactlyOneOf(names: string[]): NonNullable<CommandDef["checkParams"]> {
  return (params) => {
    const given = names.filter((name) => isGiven(params[name])).map(flagOf);
    if (given.length === 1) return null;
    return `Pass exactly one of ${names.map(flagOf).join(", ")}${given.length > 1 ? ` — got ${given.join(", ")}` : ""}.`;
  };
}

const SECTIONS = "Section flags add data to the answer and to the cost of the call.";

function freshness(promise: string): string {
  return [
    "--max-age-seconds is the oldest stored copy you accept.",
    `Leave it out unless you need fresher data: we keep ${promise}, at no extra cost.`,
    "If our copy is within that promise but older than --max-age-seconds, the command fails with a free 409 (exit code 5).",
    "With --allow-paid-refresh it does a live lookup instead, which costs more and can take up to 5 minutes.",
  ].join(" ");
}

const VERDICTS = "valid, invalid, catchall, malformed or another value";

export const commandDefs: CommandDef[] = [
  {
    path: "/v3/person",
    description: [
      "Look up one person by exactly one identifier: --profile (LinkedIn profile URL or username), --email, --twitter, --facebook, --github or --person-id (the personId of a person-search result).",
      SECTIONS,
      "--personal-email and --work-email return only addresses validated as deliverable.",
      freshness("profiles within 90 days for people in the US and 180 days for everyone else"),
    ].join(" "),
    checkParams: exactlyOneOf(PERSON_IDENTIFIERS),
  },
  {
    path: "/v3/person/search",
    rows: "results",
    body: true,
    description: [
      "Search people by filters and get a page of teasers: personId, first name, masked last name, location and current roles.",
      "--body is a JSON file, or - for stdin, with the request: filters (required), exclude, pageSize, nextToken and enrich.",
      "--page-size and --next-token replace the same keys of the body, so the next page is the same command with --next-token.",
      "A search without enrich costs no credits; each person returned uses one of the plan's free results, and the answer shows how many are left in freeResults.",
      "--page-size 0 returns only the count (totalCount) and uses one free result.",
      "enrich in the body returns full profiles; every enriched person is charged like the person command, and a page can have at most 25.",
      "Pass the personId of a teaser to person --person-id for its profile.",
      "A change to filters, exclude or enrich between pages ends the search (exit code 2); run it again without --next-token.",
    ].join(" "),
  },
  {
    path: "/v3/company",
    renamedParams: { fundingData: "funding", exitData: "exits" },
    description: [
      "Look up a company by exactly one identifier: --url (LinkedIn company or showcase page URL) or --domain (website domain, such as microsoft.com).",
      SECTIONS,
      freshness("company profiles within 30 days"),
    ].join(" "),
    checkParams: exactlyOneOf(COMPANY_IDENTIFIERS),
  },
  {
    path: "/v3/company/posts",
    rows: "posts",
    description: [
      "Page through the archive of posts of a company page (--url), newest first with undated posts last.",
      "--url is the same LinkedIn company or showcase page URL as for the company command; --page is counted from 1 and --page-size is from 1 to 100.",
      "Each page is free.",
      "The archive is served from Enrich Layer's store only, with no live lookup, so the command has no --max-age-seconds.",
      "A 404 (not found) means the store does not know the company page; the company command may still find such a company.",
      "The archive keeps growing, so a page can shift between two requests.",
      "The company command with --activities returns the first 10 posts of page 1.",
    ].join(" "),
  },
  {
    path: "/v3/company/search",
    description:
      "Search companies by name (--q). Returns up to 10 matches with the company name, logo URL, domain, industry, size, location and LinkedIn URL; pass the LinkedIn URL to the company command for the full profile.",
  },
  {
    path: "/v3/company/logo",
    description: "Find companies by name or domain (--q) and get their logo URLs, with the company name, domain and LinkedIn URL.",
  },
  {
    path: "/v3/job",
    description: [
      "Look up one job posting by exactly one identifier: --url (LinkedIn job posting URL) or --job-id (the jobId of an earlier job answer).",
      "A posting that has closed is still returned, with status closed.",
      "A job that is not found is not charged (exit code 4).",
      "A posting too new for our store is fetched when you ask for it; its firstSeenAt, applicantCount and recruiter are null until our store has it.",
    ].join(" "),
    checkParams: exactlyOneOf(JOB_IDENTIFIERS),
  },
  {
    path: "/v3/email/prospect",
    rows: "emails",
    description: [
      "Find work email candidates for a person at a company: pass --full-name, or --first-name and/or --last-name, together with --domain.",
      `Each candidate has a validation verdict in validity — ${VERDICTS}; only valid is confirmed deliverable.`,
    ].join(" "),
    checkParams: (params) =>
      (isGiven(params.full_name) || isGiven(params.first_name) || isGiven(params.last_name)) && isGiven(params.domain)
        ? null
        : "Pass --full-name, or --first-name and/or --last-name, together with --domain.",
  },
  {
    path: "/v3/email/validate",
    description: `Check whether one email address is deliverable. emailStatus is the verdict — ${VERDICTS}; when the domain belongs to a known company, a company summary is attached.`,
  },
  {
    path: "/v3/limits",
    description: [
      "Show the rate limits of the account, how much of each is left, and the credit balance.",
      "The call is free and does not count against any limit.",
      "Run it before a long batch to choose how fast to send requests.",
    ].join(" "),
  },
  {
    path: "/v3/credit-balance",
    description: [
      "Show the credits the account has left, from top-ups and from its subscription.",
      "The call is free.",
      "The balance can lag behind the latest calls by a few seconds to a few minutes, because credits are deducted in batches.",
    ].join(" "),
  },
];
