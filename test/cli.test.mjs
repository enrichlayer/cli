import { headers, runCli, startApi, startCli } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { version: VERSION } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const PERSON = { fullName: "Jane Example", experience: [] };
const SAVED_COPY =
  "The call may still be charged. To get the copy that was saved in the meantime, run the same command without --max-age-seconds; do not repeat a live lookup right away.";
const NO_CREDENTIAL =
  "error: Not signed in and no API key. Sign in with enrichlayer-v3 auth login, or save a key with enrichlayer-v3 auth save, set ENRICHLAYER_API_KEY or pass --api-key; create a key at https://enrichlayer.com/dashboard.\n";

async function withApi(t, respond = () => ({ body: PERSON, headers: headers(1, "req-1") })) {
  const api = await startApi(respond);
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

test("prints the answer, the credit cost and the request id as one line of JSON", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["person", "--profile", "jane"], { env });

  assert.deepEqual(result, {
    code: 0,
    stdout: `${JSON.stringify({ data: PERSON, creditCost: 1, requestId: "req-1" })}\n`,
    stderr: "",
    homeEntries: [],
  });
});

test("an API error goes to stderr as one line with its exit code, and stdout stays empty", async (t) => {
  const cases = [
    {
      reply: { status: 400, body: { description: "Invalid LinkedIn URL." }, headers: headers(0, "req-400") },
      code: 2,
      stderr: "error: The request was rejected as invalid: Invalid LinkedIn URL. Fix the flags and run again. (credits charged: 0, request id: req-400)\n",
    },
    {
      reply: { status: 401, body: { description: "Invalid API key" }, headers: headers(0, "req-401") },
      code: 3,
      stderr:
        "error: The API key from ENRICHLAYER_API_KEY was rejected: Invalid API key. Use a valid key from https://enrichlayer.com/dashboard. (credits charged: 0, request id: req-401)\n",
    },
    {
      reply: { status: 404, body: { description: "Person not found" }, headers: headers(0, "req-404") },
      code: 4,
      stderr:
        "error: Not found: Person not found. Check the identifier (URL, username, email or domain), or look it up by another identifier. (credits charged: 0, request id: req-404)\n",
    },
    {
      reply: { status: 503, body: { description: "Billing service unavailable" }, headers: { ...headers(0, "req-503"), "Retry-After": "0" } },
      code: 5,
      stderr: "error: Enrich Layer is unavailable right now (503): Billing service unavailable. Try again in a few minutes. (credits charged: 0, request id: req-503)\n",
    },
    {
      reply: { body: '{"fullName":"Ja', dropAfterBody: true, headers: headers(10, "req-cut") },
      code: 6,
      stderr: `error: The connection broke while the answer was arriving (HTTP 200). ${SAVED_COPY} (credits charged: 10, request id: req-cut)\n`,
    },
    {
      reply: { status: 418, body: { description: "I'm a teapot" }, headers: headers(0, "req-418") },
      code: 1,
      stderr:
        "error: Enrich Layer API error 418: I'm a teapot. Try again later; if it keeps failing, contact support@enrichlayer.com with the request id. (credits charged: 0, request id: req-418)\n",
    },
  ];

  for (const { reply, code, stderr } of cases) {
    const { env } = await withApi(t, () => reply);

    const result = await runCli(["person", "--profile", "jane"], { env });

    assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code, stdout: "", stderr });
  }
});

test("an unreachable host exits with 5", async () => {
  const result = await runCli(["company-search", "--q", "acme"], {
    env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: "http://127.0.0.1:2" },
  });

  assert.equal(result.code, 5);
  assert.equal(
    result.stderr,
    "error: Could not reach Enrich Layer at http://127.0.0.1:2: connect ECONNREFUSED 127.0.0.1:2. Check the network connection and ENRICHLAYER_API_BASE_URL, then run again.\n",
  );
});

test("a person without an identifier or with two is refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const none = await runCli(["person", "--work-email"], { env });
  const two = await runCli(["person", "--profile", "jane", "--email", "jane@acme.com"], { env });

  assert.deepEqual([none.code, none.stderr], [2, "error: Pass exactly one of --profile, --email, --twitter, --facebook, --github, --person-id.\n"]);
  assert.deepEqual(
    [two.code, two.stderr],
    [2, "error: Pass exactly one of --profile, --email, --twitter, --facebook, --github, --person-id — got --profile, --email.\n"],
  );
  assert.equal(api.requests.length, 0);
});

test("a work email search without a domain is refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["email-prospect", "--full-name", "Jane Doe"], { env });

  assert.deepEqual([result.code, result.stderr], [2, "error: Pass --full-name, or --first-name and/or --last-name, together with --domain.\n"]);
  assert.equal(api.requests.length, 0);
});

test("wrong flags and values exit with 2 before any request", async (t) => {
  const { api, env } = await withApi(t);
  const cases = [
    [["person", "--profile", "jane", "--bogus"], "error: unknown option '--bogus'\n"],
    [["company"], "error: required option '--url <value>' not specified\n"],
    [["company-posts", "--page", "2"], "error: required option '--url <value>' not specified\n"],
    [
      ["email-prospect", "--full-name", "Jane Doe", "--domain", "acme.com", "--limit", "11"],
      "error: option '--limit <value>' argument '11' is invalid. Expected a whole number from 1 to 10.\n",
    ],
    [["person", "--profile", "jane", "--max-age-seconds", "-1"], "error: option '--max-age-seconds <value>' argument '-1' is invalid. Expected a whole number of 0 or more.\n"],
    [["person", "--profile", "jane", "--max-age-seconds", "1.5"], "error: option '--max-age-seconds <value>' argument '1.5' is invalid. Expected a whole number of 0 or more.\n"],
  ];

  for (const [args, stderr] of cases) {
    const result = await runCli(args, { env });

    assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code: 2, stdout: "", stderr }, args.join(" "));
  }
  assert.equal(api.requests.length, 0);
});

test("a flag under its name before v3 API 0.3.0 is refused with the new name before any request", async (t) => {
  const { api, env } = await withApi(t);
  const company = ["company", "--url", "https://www.linkedin.com/company/acme"];
  const cases = [
    [["--funding-data"], "error: --funding-data is not a flag of company; --funding-data is now --funding. Nothing was looked up or charged.\n"],
    [["--exit-data=include"], "error: --exit-data is not a flag of company; --exit-data is now --exits. Nothing was looked up or charged.\n"],
    [
      ["--funding", "--exit-data", "--funding-data", "--dry-run"],
      "error: --funding-data and --exit-data are not flags of company; --funding-data is now --funding and --exit-data is now --exits. Nothing was looked up or charged.\n",
    ],
  ];

  for (const [extra, stderr] of cases) {
    const result = await runCli([...company, ...extra], { env });

    assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code: 2, stdout: "", stderr }, extra.join(" "));
  }
  assert.equal(api.requests.length, 0);
});

test("a flag under its old name is refused first, wherever it stands on the command line of its command", async (t) => {
  const { api, env } = await withApi(t);
  const funding = "error: --funding-data is not a flag of company; --funding-data is now --funding. Nothing was looked up or charged.\n";
  const exits = "error: --exit-data is not a flag of company; --exit-data is now --exits. Nothing was looked up or charged.\n";
  const url = "https://www.linkedin.com/company/acme";
  const cases = [
    [["company", "--funding-data"], funding],
    [["company", "--url", url, "--funding-data", "--format", "bogus"], funding],
    [["company", "--url", "--funding-data", "--dry-run"], funding],
    [["company", "--funding-data", "include"], funding],
    [["company", "--funding-data=include"], funding],
    [["company", "--exit-data"], exits],
    [["company", "--url", url, "--exit-data", "--format", "bogus"], exits],
    [["company", "--url", "--exit-data", "--dry-run"], exits],
    [["company", "--exit-data", "include"], exits],
    [["company", "--exit-data=include"], exits],
  ];

  for (const [args, stderr] of cases) {
    const result = await runCli(args, { env });

    assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code: 2, stdout: "", stderr }, args.join(" "));
  }
  assert.equal(api.requests.length, 0);
});

test("an old flag name after -- or inside a value is not taken for the flag", async (t) => {
  const { api, env } = await withApi(t);
  const inValue = "https://www.linkedin.com/company/acme?q=--funding-data";

  const afterDashes = await runCli(["company", "--url", "https://www.linkedin.com/company/acme", "--", "--funding-data", "--exit-data"], { env });
  const contained = await runCli(["company", "--url", inValue, "--dry-run"], { env });
  const containedWithEquals = await runCli(["company", `--url=${inValue}`, "--dry-run"], { env });

  assert.deepEqual(
    [afterDashes.code, afterDashes.stdout, afterDashes.stderr],
    [2, "", "error: too many arguments for 'company'. Expected 0 arguments but got 2.\n"],
  );
  assert.deepEqual([contained.code, new URL(JSON.parse(contained.stdout).url).searchParams.get("url"), contained.stderr], [0, inValue, ""]);
  assert.deepEqual([containedWithEquals.code, new URL(JSON.parse(containedWithEquals.stdout).url).searchParams.get("url"), containedWithEquals.stderr], [0, inValue, ""]);
  assert.equal(api.requests.length, 0);
});

test("the renamed flags are not in the help, and other commands do not know them", async (t) => {
  const { api, env } = await withApi(t);

  const help = await runCli(["company", "--help"]);
  const person = await runCli(["person", "--profile", "jane", "--funding-data"], { env });

  assert.equal(help.code, 0);
  assert.equal(/--funding-data|--exit-data/.test(help.stdout), false);
  assert.equal(/ --funding +Include/.test(help.stdout) && / --exits +Include/.test(help.stdout), true);
  assert.deepEqual([person.code, person.stdout, person.stderr], [2, "", "error: unknown option '--funding-data'\n"]);
  assert.equal(api.requests.length, 0);
});

test("a mistyped flag written with = does not print its value", async (t) => {
  const { api, env } = await withApi(t);

  const typo = await runCli(["person", "--profile", "jane", "--api-kei=SECRET-123"], { env });
  const switchWithValue = await runCli(["person", "--profile", "jane", "--work-email=SECRET-123"], { env });

  assert.deepEqual([typo.code, typo.stdout, typo.stderr], [2, "", "error: unknown option '--api-kei'\n(Did you mean --api-key?)\n"]);
  assert.deepEqual(
    [switchWithValue.code, switchWithValue.stdout, switchWithValue.stderr],
    [2, "", "error: too many arguments for 'person'. Expected 0 arguments but got 1.\n"],
  );
  assert.equal(api.requests.length, 0);
});

test("a key from --api-key wins over ENRICHLAYER_API_KEY, also written with =", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person", "--profile", "jane", "--api-key=flag-key"], { env });

  assert.equal(result.code, 0);
  assert.equal(api.requests[0].headers.authorization, "Bearer flag-key");
});

test("--dry-run prints the request the call would send, sends nothing and hides the key", async (t) => {
  const { api, env } = await withApi(t);
  const args = ["person", "--profile", "https://www.linkedin.com/in/jane/", "--work-email"];

  const dryRun = await runCli([...args, "--dry-run"], { env });
  const withFlagKey = await runCli([...args, "--dry-run", "--api-key", "flag-secret"], { env });
  assert.equal(api.requests.length, 0);
  await runCli(args, { env });

  const printed = JSON.parse(dryRun.stdout);
  assert.deepEqual(printed, {
    dryRun: true,
    method: "GET",
    url: `${api.url}/v3/person?profile=https%3A%2F%2Fwww.linkedin.com%2Fin%2Fjane%2F&workEmail=include`,
    headers: { Authorization: "Bearer <ENRICHLAYER_API_KEY>", Accept: "application/json", "User-Agent": `enrichlayer-cli-v3/${VERSION}` },
  });
  assert.equal(dryRun.code, 0);
  assert.equal(dryRun.stderr, "");
  assert.equal(JSON.parse(withFlagKey.stdout).headers.Authorization, "Bearer <--api-key>");
  assert.equal(withFlagKey.stdout.includes("flag-secret"), false);
  const sent = new URL(printed.url);
  assert.equal(api.requests[0].path, sent.pathname);
  assert.deepEqual(api.requests[0].query, Object.fromEntries(sent.searchParams));
});

test("--dry-run checks the key like a real call", async () => {
  const result = await runCli(["company-search", "--q", "acme", "--dry-run"]);

  assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code: 3, stdout: "", stderr: NO_CREDENTIAL });
});

test("Ctrl-C stops waiting, exits with 130 and warns that the call may be charged", async (t) => {
  let arrived;
  const arrival = new Promise((resolve) => (arrived = resolve));
  const { env } = await withApi(t, () => {
    arrived();
    return { delayMs: 3_000, body: PERSON };
  });

  const cli = startCli(["person", "--profile", "jane", "--max-age-seconds", "0"], { env });
  await Promise.race([arrival, cli.done]);
  cli.child.kill("SIGINT");
  const result = await cli.done;

  assert.equal(result.code, 130);
  assert.equal(result.stdout, "");
  assert.equal(result.stderr.replace(/after \d+ s/, "after N s"), `error: Stopped waiting after N s. ${SAVED_COPY}\n`);
});

test("a reader that closes stdout after the first bytes gets a quiet exit with 0", async (t) => {
  const { env } = await withApi(t, () => ({ body: { text: "x".repeat(1_000_000) }, headers: headers(1, "req-big") }));

  const cli = startCli(["company", "--url", "https://www.linkedin.com/company/acme"], { env });
  cli.child.stdout.once("data", () => cli.child.stdout.destroy());
  const result = await cli.done;

  assert.deepEqual([result.code, result.stderr], [0, ""]);
});

test("a reader that closes stderr gets a quiet exit that keeps the code of the error", async (t) => {
  const { env } = await withApi(t, () => ({ status: 404, body: { description: "Person not found" }, headers: headers(0, "req-404") }));

  const cli = startCli(["person", "--profile", "nobody"], { env });
  cli.child.stderr.destroy();
  const result = await cli.done;

  assert.deepEqual([result.code, result.stdout], [4, ""]);
});

test("--help and --version exit with 0; no command shows the help and exits with 2", async () => {
  const help = await runCli(["--help"]);
  const version = await runCli(["--version"]);
  const none = await runCli([]);

  assert.deepEqual([help.code, help.stderr], [0, ""]);
  assert.deepEqual([version.code, version.stdout], [0, `${VERSION}\n`]);
  assert.deepEqual([none.code, none.stdout, none.stderr], [2, "", help.stdout]);
});

const COMPANIES = [
  { companyName: "Acme", domain: { resolved: "acme.com" }, employeeCount: 12 },
  { companyName: "Initech", domain: { resolved: "initech.com" }, employeeCount: 300 },
];

test("--format csv prints the rows to stdout and the cost to stderr", async (t) => {
  const { env } = await withApi(t, () => ({ body: COMPANIES, headers: headers(0, "req-csv") }));

  const result = await runCli(["company-search", "--q", "acme", "--format", "csv"], { env });

  assert.deepEqual(
    { code: result.code, stdout: result.stdout, stderr: result.stderr },
    {
      code: 0,
      stdout: "companyName,domain.resolved,employeeCount\r\nAcme,acme.com,12\r\nInitech,initech.com,300\r\n",
      stderr: "credits charged: 0, request id: req-csv\n",
    },
  );
});

test("--format table names the lists it leaves out, and --fields shows them", async (t) => {
  const person = { fullName: "Jane Example", education: [{ school: { name: "MIT" } }, { school: { name: "Stanford" } }] };
  const { env } = await withApi(t, () => ({ body: person, headers: headers(1, "req-table") }));

  const plain = await runCli(["person", "--profile", "jane", "--format", "table"], { env });
  const picked = await runCli(["person", "--profile", "jane", "--format=table", "--fields", "fullName,education"], { env });

  assert.deepEqual([plain.code, plain.stdout, plain.stderr], [
    0,
    "fullName  Jane Example\n",
    "Lists left out: education (2 items); name them in --fields to show them.\ncredits charged: 1, request id: req-table\n",
  ]);
  assert.deepEqual([picked.code, picked.stdout, picked.stderr], [
    0,
    "fullName                 Jane Example\neducation.0.school.name  MIT\neducation.1.school.name  Stanford\n",
    "credits charged: 1, request id: req-table\n",
  ]);
});

test("--format yaml and jsonl carry the answer, the cost and the request id on stdout", async (t) => {
  const { env } = await withApi(t, () => ({ body: { fullName: "Jane" }, headers: headers(1, "req-y") }));

  const yaml = await runCli(["person", "--profile", "jane", "--format", "yaml"], { env });
  const jsonl = await runCli(["person", "--profile", "jane", "--format", "jsonl"], { env });

  assert.deepEqual([yaml.code, yaml.stdout, yaml.stderr], [0, 'data:\n  fullName: "Jane"\ncreditCost: 1\nrequestId: "req-y"\n', ""]);
  assert.deepEqual([jsonl.code, jsonl.stdout, jsonl.stderr], [0, '{"data":{"fullName":"Jane"},"creditCost":1,"requestId":"req-y"}\n', ""]);
});

test("--fields outside table and csv, a malformed --fields and an unknown format exit with 2 before any request", async (t) => {
  const { api, env } = await withApi(t);
  const cases = [
    [["--fields", "fullName"], "error: --fields works with --format table or csv; json, yaml and jsonl print the whole answer.\n"],
    [["--format", "yaml", "--fields", "fullName"], "error: --fields works with --format table or csv; json, yaml and jsonl print the whole answer.\n"],
    [
      ["--format", "csv", "--fields", "fullName,,headline"],
      "error: option '--fields <paths>' argument 'fullName,,headline' is invalid. Expected comma-separated field paths, for example fullName,location.city.\n",
    ],
    [["--format", "csv", "--fields", "location..city"], "error: option '--fields <paths>' argument 'location..city' is invalid. Expected comma-separated field paths, for example fullName,location.city.\n"],
    [["--format", "xml"], "error: option '--format <name>' argument 'xml' is invalid. Allowed choices are json, table, csv, yaml, jsonl.\n"],
  ];

  for (const [extra, stderr] of cases) {
    const result = await runCli(["person", "--profile", "jane", ...extra], { env });

    assert.deepEqual({ code: result.code, stdout: result.stdout, stderr: result.stderr }, { code: 2, stdout: "", stderr }, extra.join(" "));
  }
  assert.equal(api.requests.length, 0);
});

test("--dry-run prints the request as JSON whatever the format", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["company-search", "--q", "acme", "--format", "csv", "--fields", "companyName", "--dry-run"], { env });

  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).url, `${api.url}/v3/company/search?q=acme`);
  assert.equal(api.requests.length, 0);
});

const COMPANY_URL = "https://www.linkedin.com/company/acme";
const POSTS_PAGE = {
  posts: [
    { title: "We are hiring", url: "https://example.com/posts/1", publishedDate: "2026-11-30", likes: 12, comments: 3 },
    { title: "Founded", url: null, publishedDate: null, likes: 0, comments: 0 },
  ],
  page: 2,
  pageSize: 2,
  total: 4,
};

test("company-posts is in the help with --url, --page and --page-size, and without --max-age-seconds", async () => {
  const all = await runCli(["--help"]);
  const help = await runCli(["company-posts", "--help"]);

  assert.equal(/^  company-posts \[options\] +Page through the archive of posts/m.test(all.stdout), true);
  assert.deepEqual([help.code, help.stderr], [0, ""]);
  assert.deepEqual(
    help.stdout.match(/^  --[a-z-]+/gm),
    ["  --url", "  --page", "  --page-size", "  --format", "  --fields", "  --api-key", "  --dry-run", "  --input", "  --max-credits", "  --skip"],
  );
});

test("company-posts asks for the given page of the archive and prints it with the cost and the request id", async (t) => {
  const { api, env } = await withApi(t, () => ({ body: POSTS_PAGE, headers: headers(0, "req-posts") }));

  const result = await runCli(["company-posts", "--url", COMPANY_URL, "--page", "2", "--page-size", "2"], { env });

  assert.deepEqual(
    api.requests.map(({ method, path, query }) => ({ method, path, query })),
    [{ method: "GET", path: "/v3/company/posts", query: { url: COMPANY_URL, page: "2", pageSize: "2" } }],
  );
  assert.deepEqual(
    { code: result.code, stdout: result.stdout, stderr: result.stderr },
    { code: 0, stdout: `${JSON.stringify({ data: POSTS_PAGE, creditCost: 0, requestId: "req-posts" })}\n`, stderr: "" },
  );
});

test("company-posts --dry-run prints the request for the page and sends nothing", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["company-posts", "--url", COMPANY_URL, "--page", "2", "--page-size", "2", "--dry-run"], { env });

  assert.deepEqual([result.code, result.stderr], [0, ""]);
  assert.deepEqual(JSON.parse(result.stdout), {
    dryRun: true,
    method: "GET",
    url: `${api.url}/v3/company/posts?url=https%3A%2F%2Fwww.linkedin.com%2Fcompany%2Facme&page=2&pageSize=2`,
    headers: { Authorization: "Bearer <ENRICHLAYER_API_KEY>", Accept: "application/json", "User-Agent": `enrichlayer-cli-v3/${VERSION}` },
  });
  assert.equal(api.requests.length, 0);
});

test("company-posts has a row per post in a table and in csv, with the page, the page size and the total on each row", async (t) => {
  const { env } = await withApi(t, () => ({ body: POSTS_PAGE, headers: headers(0, "req-posts") }));
  const args = ["company-posts", "--url", COMPANY_URL, "--page", "2", "--page-size", "2"];

  const table = await runCli([...args, "--format", "table"], { env });
  const csv = await runCli([...args, "--format", "csv"], { env });
  const picked = await runCli([...args, "--format", "csv", "--fields", "publishedDate,title"], { env });

  assert.deepEqual([table.code, table.stdout, table.stderr], [
    0,
    [
      "page  pageSize  total  title          url                          publishedDate  likes  comments",
      "2     2         4      We are hiring  https://example.com/posts/1  2026-11-30     12     3",
      "2     2         4      Founded                                                    0      0",
      "",
    ].join("\n"),
    "credits charged: 0, request id: req-posts\n",
  ]);
  assert.deepEqual([csv.code, csv.stdout, csv.stderr], [
    0,
    [
      "page,pageSize,total,title,url,publishedDate,likes,comments",
      "2,2,4,We are hiring,https://example.com/posts/1,2026-11-30,12,3",
      "2,2,4,Founded,,,0,0",
      "",
    ].join("\r\n"),
    "credits charged: 0, request id: req-posts\n",
  ]);
  assert.deepEqual([picked.code, picked.stdout], [0, "publishedDate,title\r\n2026-11-30,We are hiring\r\n,Founded\r\n"]);
});

test("company-posts --format jsonl prints the page with all its posts on one line", async (t) => {
  const { env } = await withApi(t, () => ({ body: POSTS_PAGE, headers: headers(0, "req-posts") }));

  const result = await runCli(["company-posts", "--url", COMPANY_URL, "--page", "2", "--page-size", "2", "--format", "jsonl"], { env });

  assert.deepEqual(
    [result.code, result.stdout, result.stderr],
    [0, `${JSON.stringify({ data: POSTS_PAGE, creditCost: 0, requestId: "req-posts" })}\n`, ""],
  );
});

test("company-posts for a company page the store does not know exits with 4 and says it was not found", async (t) => {
  const { env } = await withApi(t, () => ({ status: 404, body: { code: 404, name: "Not Found", description: "Company not found" }, headers: headers(0, "req-404") }));

  const result = await runCli(["company-posts", "--url", COMPANY_URL], { env });

  assert.deepEqual(
    { code: result.code, stdout: result.stdout, stderr: result.stderr },
    {
      code: 4,
      stdout: "",
      stderr:
        "error: Not found: Company not found. Check the identifier (URL, username, email or domain), or look it up by another identifier. (credits charged: 0, request id: req-404)\n",
    },
  );
});
