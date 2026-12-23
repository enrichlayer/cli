import { headers, runCli, startApi, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const BODY = { filters: { currentRole: { title: "head of talent" } }, pageSize: 2 };
const FREE = { "X-EnrichLayer-Free-Results-Limit": "1000", "X-EnrichLayer-Free-Results-Remaining": "998", "X-EnrichLayer-Free-Results-Reset": "86000" };
const PAGE = {
  results: [
    { personId: "p1", firstName: "Jane", lastNameMasked: "D***e", location: { city: "Accra" }, currentRoles: [{ title: "Head of Talent", company: { name: "Acme" } }] },
    { personId: "p2", firstName: "Joe", lastNameMasked: "R***s", location: { city: "Kumasi" }, currentRoles: [] },
  ],
  totalCount: 40,
  totalCountRelation: "eq",
  nextToken: "next-1",
};

async function withApi(t, respond) {
  const api = await startApi(respond ?? (() => ({ body: PAGE, headers: { ...headers(0, "req-search"), ...FREE } })));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

function bodyFile(t, body) {
  const file = join(tempDir(t), "search.json");
  writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
  return file;
}

test("a body file is sent as the JSON body of a POST, and the answer carries the free results", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    data: PAGE,
    creditCost: 0,
    freeResults: { limit: 1000, remaining: 998, resetSeconds: 86000 },
    requestId: "req-search",
  });
  const [request] = api.requests;
  assert.deepEqual([request.method, request.path, request.query], ["POST", "/v3/person/search", {}]);
  assert.equal(request.headers["content-type"], "application/json");
  assert.equal(request.headers.authorization, "Bearer test-key");
  assert.deepEqual(JSON.parse(request.body), BODY);
});

test("--body - reads the request from stdin", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person-search", "--body", "-"], { env, input: JSON.stringify(BODY) });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(api.requests[0].body), BODY);
});

test("--page-size and --next-token replace the same keys of the body", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person-search", "--body", bodyFile(t, { ...BODY, nextToken: "old" }), "--page-size", "0", "--next-token", "next-1"], { env });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(api.requests[0].body), { filters: BODY.filters, pageSize: 0, nextToken: "next-1" });
});

test("enrich in the body is sent as it is", async (t) => {
  const { api, env } = await withApi(t);
  const body = { filters: BODY.filters, pageSize: 3, enrich: { workEmail: "include" } };

  await runCli(["person-search", "--body", bodyFile(t, body)], { env });

  assert.deepEqual(JSON.parse(api.requests[0].body), body);
});

test("--page-size outside 0 to 100 is refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY), "--page-size", "101"], { env });

  assert.deepEqual([result.code, api.requests.length], [2, 0]);
  assert.match(result.stderr, /Expected a whole number from 0 to 100\./);
});

test("a missing --body, a bad body and a body without filters are refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const missing = await runCli(["person-search"], { env });
  const notJson = await runCli(["person-search", "--body", bodyFile(t, "{filters")], { env });
  const array = await runCli(["person-search", "--body", bodyFile(t, "[]")], { env });
  const noFilters = await runCli(["person-search", "--body", bodyFile(t, { pageSize: 5 })], { env });
  const filtersText = await runCli(["person-search", "--body", bodyFile(t, { filters: "jane" })], { env });
  const noFile = await runCli(["person-search", "--body", join(tempDir(t), "missing.json")], { env });

  assert.deepEqual(
    [missing, notJson, array, noFilters, filtersText].map(({ code, stderr }) => [code, stderr.split("\n")[0].replace(/(not valid JSON: ).*(\. Nothing)/, "$1…$2")]),
    [
      [2, "error: required option '--body <file>' not specified"],
      [2, "error: The body is not valid JSON: …. Nothing was sent or charged."],
      [2, "error: The body must be a JSON object. Nothing was sent or charged."],
      [2, 'error: The body needs "filters": an object with at least one field. Nothing was sent or charged.'],
      [2, 'error: The body needs "filters": an object with at least one field. Nothing was sent or charged.'],
    ],
  );
  assert.equal(noFile.code, 2);
  assert.match(noFile.stderr, /^error: Could not read .*missing\.json \(ENOENT\)\.\n$/);
  assert.equal(api.requests.length, 0);
});

test("--input, --max-credits and --skip are refused for person-search", async (t) => {
  const { api, env } = await withApi(t);
  const file = bodyFile(t, BODY);

  const results = [];
  for (const flags of [["--input", file], ["--max-credits", "5"], ["--skip", "1"]]) results.push(await runCli(["person-search", "--body", file, ...flags], { env }));

  assert.deepEqual(
    results.map(({ code, stderr }) => [code, stderr]),
    [
      [2, "error: --input is not available for person-search; page with --next-token.\n"],
      [2, "error: --max-credits is not available for person-search; page with --next-token.\n"],
      [2, "error: --skip is not available for person-search; page with --next-token.\n"],
    ],
  );
  assert.equal(api.requests.length, 0);
});

test("--dry-run prints the POST with the body and a placeholder for the key, and sends nothing", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY), "--page-size", "5", "--dry-run"], { env });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    dryRun: true,
    method: "POST",
    url: `${api.url}/v3/person/search`,
    headers: { Authorization: "Bearer <ENRICHLAYER_API_KEY>", Accept: "application/json", "Content-Type": "application/json", "User-Agent": JSON.parse(result.stdout).headers["User-Agent"] },
    body: { ...BODY, pageSize: 5 },
  });
  assert.equal(result.stdout.includes("test-key"), false);
  assert.equal(api.requests.length, 0);
});

test("a 400 names the field and exits 2", async (t) => {
  const { env } = await withApi(t, () => ({
    status: 400,
    body: { code: 400, name: "Bad Request", description: "filters.currentRole.titel is not a known field" },
    headers: headers(0, "req-400"),
  }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.deepEqual(
    [result.code, result.stderr],
    [2, "error: The request was rejected as invalid: filters.currentRole.titel is not a known field. Fix the flags and run again. (credits charged: 0, request id: req-400)\n"],
  );
});

test("a 410 says the search ended and exits 2", async (t) => {
  const { api, env } = await withApi(t, () => ({
    status: 410,
    body: { code: 410, name: "Gone", description: "Search expired. Restart without nextToken." },
    headers: headers(0, "req-410"),
  }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY), "--next-token", "old"], { env });

  assert.deepEqual(
    [result.code, result.stderr, api.requests.length],
    [2, "error: The search ended: Search expired. Restart without nextToken. Run again without --next-token. (credits charged: 0, request id: req-410)\n", 1],
  );
});

test("a 429 for used-up free results is not repeated, says when they reset and exits 5", async (t) => {
  const { api, env } = await withApi(t, () => ({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Free search results used up. They reset in 1209600 seconds." },
    headers: { ...headers(0, "req-free"), "Retry-After": "1209600", ...FREE, "X-EnrichLayer-Free-Results-Remaining": "0" },
  }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.deepEqual(
    [result.code, result.stderr, api.requests.length],
    [
      5,
      "error: Free search results used up: Free search results used up. They reset in 1209600 seconds. They reset in 1209600 s (about 14 days); run the search again after that. (credits charged: 0, request id: req-free)\n",
      1,
    ],
  );
});

test("a 429 for the per-account limit with a short wait is repeated twice and keeps the rate limit text", async (t) => {
  const { api, env } = await withApi(t, () => ({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Rate limit exceeded" },
    headers: { ...headers(0, "req-rate"), "Retry-After": "0" },
  }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.equal(result.code, 5);
  assert.match(result.stderr, /^error: Rate limit reached: Rate limit exceeded\./);
  assert.equal(api.requests.length, 3);
});

test("a 429 without Retry-After is not repeated and exits 5", async (t) => {
  const { api, env } = await withApi(t, () => ({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Rate limit exceeded" },
    headers: headers(0, "req-nowait"),
  }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.deepEqual(
    [result.code, result.stderr, api.requests.length],
    [
      5,
      "error: Rate limit reached: Rate limit exceeded. The limit is counted per account and can be low. Nothing was repeated. Wait before the next call and do not run this one again straight away. (credits charged: 0, request id: req-nowait)\n",
      1,
    ],
  );
});

test("a 5xx that was charged is not repeated", async (t) => {
  const { api, env } = await withApi(t, () => ({ status: 503, body: { code: 503, description: "Unavailable" }, headers: headers(2, "req-503") }));

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY)], { env });

  assert.deepEqual([result.code, api.requests.length], [5, 1]);
});

test("--format table gives a row per person with the totals repeated, and the free results go to stderr", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(
    ["person-search", "--body", bodyFile(t, BODY), "--format", "table", "--fields", "personId,firstName,lastNameMasked,location.city,currentRoles.0.title,currentRoles.0.company.name,totalCount,nextToken"],
    { env },
  );

  assert.equal(result.code, 0, result.stderr);
  assert.equal(
    result.stdout,
    [
      "personId  firstName  lastNameMasked  location.city  currentRoles.0.title  currentRoles.0.company.name  totalCount  nextToken",
      "p1        Jane       D***e           Accra          Head of Talent        Acme                         40          next-1",
      "p2        Joe        R***s           Kumasi                                                            40          next-1",
      "",
    ].join("\n"),
  );
  assert.equal(result.stderr, "credits charged: 0, free results left: 998 of 1000, reset in 86000 s, request id: req-search\n");
});

test("--format csv has a row per person", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["person-search", "--body", bodyFile(t, BODY), "--format", "csv", "--fields", "personId,totalCount"], { env });

  assert.equal(result.stdout, "personId,totalCount\r\np1,40\r\np2,40\r\n");
});

test("a count only answer with no results is one row of totals", async (t) => {
  const { env } = await withApi(t, () => ({ body: { results: [], totalCount: 12, totalCountRelation: "eq", nextToken: null }, headers: headers(0, "req-count") }));

  const result = await runCli(["person-search", "--body", bodyFile(t, { ...BODY, pageSize: 0 }), "--format", "json"], { env });

  assert.deepEqual(JSON.parse(result.stdout), {
    data: { results: [], totalCount: 12, totalCountRelation: "eq", nextToken: null },
    creditCost: 0,
    requestId: "req-count",
  });
});

test("person --person-id sends personId, and is one of the identifiers of which exactly one is given", async (t) => {
  const { api, env } = await withApi(t, () => ({ body: { fullName: "Jane Example" }, headers: headers(1, "req-person") }));

  const result = await runCli(["person", "--person-id", "p1"], { env });
  const twice = await runCli(["person", "--person-id", "p1", "--profile", "jane"], { env });

  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(api.requests.map((request) => request.query), [{ personId: "p1" }]);
  assert.deepEqual(
    [twice.code, twice.stderr],
    [2, "error: Pass exactly one of --profile, --email, --twitter, --facebook, --github, --person-id — got --profile, --person-id.\n"],
  );
});
