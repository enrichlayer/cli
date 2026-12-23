import { headers, runCli, startApi, startCli, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const NOT_FOUND = { status: 404, body: { code: 404, name: "Not Found", description: "Person not found" }, headers: headers(0, "req-404") };

async function withApi(t, respond) {
  const api = await startApi(respond ?? ((request, n) => ({ body: { profile: request.query.profile }, headers: headers(1, `req-${n}`) })));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

const jsonl = (...objects) => `${objects.map((object) => JSON.stringify(object)).join("\n")}\n`;
const linesOf = (stdout) => stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));

function inputFile(t, text) {
  const file = join(tempDir(t), "input.jsonl");
  writeFileSync(file, text);
  return file;
}

test("a file gives one line of output per input line, in order, with the cost and the request id", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b", workEmail: true, maxAgeSeconds: 60 }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(linesOf(result.stdout), [
    { line: 1, ok: true, input: { profile: "a" }, data: { profile: "a" }, creditCost: 1, requestId: "req-1" },
    { line: 2, ok: true, input: { profile: "b", workEmail: "include", maxAgeSeconds: 60 }, data: { profile: "b" }, creditCost: 1, requestId: "req-2" },
  ]);
  assert.equal(result.stderr, "batch: 2 lines, 2 ok, 0 failed; credits charged: 2.\n");
  assert.deepEqual(api.requests.map((request) => request.query), [{ profile: "a" }, { profile: "b", workEmail: "include", maxAgeSeconds: "60" }]);
});

test("stdin works as the input, blank lines are skipped and counted in the line numbers", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["person", "--input", "-"], { env, input: '{"profile":"a"}\n\n\r\n{"profile":"b"}\r\n' });

  assert.equal(result.code, 0);
  assert.deepEqual(linesOf(result.stdout).map(({ line, input }) => [line, input]), [[1, { profile: "a" }], [4, { profile: "b" }]]);
});

test("flags given with --input are the defaults of every line, and a value in a line wins", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b", maxAgeSeconds: 5 }));

  const result = await runCli(["person", "--input", file, "--work-email", "--max-age-seconds", "60"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map((request) => request.query), [
    { profile: "a", workEmail: "include", maxAgeSeconds: "60" },
    { profile: "b", workEmail: "include", maxAgeSeconds: "5" },
  ]);
});

test("--input works without the flags a command requires, and a required parameter can come from the flags", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ url: "https://www.linkedin.com/company/a" }, { url: "https://www.linkedin.com/company/b" }));

  const own = await runCli(["company", "--input", file], { env });
  const shared = await runCli(["company-posts", "--input", inputFile(t, jsonl({ page: 1 }, { page: 2 })), "--url", "https://www.linkedin.com/company/a"], { env });

  assert.deepEqual([own.code, shared.code], [0, 0]);
  assert.deepEqual(api.requests.map((request) => request.query), [
    { url: "https://www.linkedin.com/company/a" },
    { url: "https://www.linkedin.com/company/b" },
    { url: "https://www.linkedin.com/company/a", page: "1" },
    { url: "https://www.linkedin.com/company/a", page: "2" },
  ]);
});

test("a failed line is printed with its error, the batch goes on and ends with 7", async (t) => {
  const { api, env } = await withApi(t, (request, n) => (request.query.profile === "nobody" ? NOT_FOUND : { body: { n }, headers: headers(1, `req-${n}`) }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "nobody" }, { profile: "c" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 7);
  assert.deepEqual(linesOf(result.stdout)[1], {
    line: 2,
    ok: false,
    input: { profile: "nobody" },
    error: {
      message:
        "Not found: Person not found. Check the identifier (URL, username, email or domain), or look it up by another identifier. (credits charged: 0, request id: req-404)",
      exitCode: 4,
    },
    creditCost: 0,
    requestId: "req-404",
    mayBeCharged: false,
  });
  assert.deepEqual(linesOf(result.stdout).map((line) => line.ok), [true, false, true]);
  assert.equal(api.requests.length, 3);
  assert.equal(result.stderr, "batch: 3 lines, 2 ok, 1 failed; credits charged: 2.\n");
});

test("not enough credits stops the batch: the later lines are not sent, exit 3", async (t) => {
  const { api, env } = await withApi(t, (_request, n) =>
    n === 2
      ? { status: 403, body: { code: 403, description: "Insufficient credits" }, headers: headers(0, "req-403") }
      : { body: {}, headers: headers(1, `req-${n}`) },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }, { profile: "d" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 3);
  assert.equal(api.requests.length, 2);
  assert.deepEqual(linesOf(result.stdout).map(({ line, ok, mayBeCharged }) => [line, ok, mayBeCharged]), [[1, true, undefined], [2, false, false]]);
  assert.equal(
    result.stderr,
    "batch: 4 lines, 1 ok, 1 failed, 2 not tried; credits charged: 1; stopped: the key, sign-in or account was refused at line 2. Resume with --skip 1.\n",
  );
});

test("a rate limit with a short wait that outlasts the retries stops the batch, exit 5", async (t) => {
  const { api, env } = await withApi(t, () => ({
    status: 429,
    body: { code: 429, description: "Rate limit exceeded" },
    headers: { ...headers(0, "req-429"), "Retry-After": "0" },
  }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 5);
  assert.equal(api.requests.length, 3);
  assert.deepEqual(linesOf(result.stdout).map(({ line, mayBeCharged }) => [line, mayBeCharged]), [[1, false]]);
  assert.equal(result.stderr, "batch: 2 lines, 0 ok, 1 failed, 1 not tried; credits charged: 0; stopped: rate limit reached at line 1. Resume with --skip 0.\n");
});

test("a rate limit without Retry-After stops the batch at once, with no repeat, exit 5, and the resume hint stays right", async (t) => {
  const { api, env } = await withApi(t, (_request, n) =>
    n === 1 ? { body: {}, headers: headers(1, "req-1") } : { status: 429, body: { code: 429, description: "Rate limit exceeded" }, headers: headers(0, "req-429") },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 5);
  assert.equal(api.requests.length, 2);
  assert.deepEqual(linesOf(result.stdout).map(({ line, ok, mayBeCharged }) => [line, ok, mayBeCharged]), [[1, true, undefined], [2, false, false]]);
  assert.equal(result.stderr, "batch: 3 lines, 1 ok, 1 failed, 1 not tried; credits charged: 1; stopped: rate limit reached at line 2. Resume with --skip 1.\n");
});

test("a rate limit on the last line still gives the resume hint, so that the refused line is run again", async (t) => {
  const { env } = await withApi(t, (_request, n) =>
    n < 3 ? { body: {}, headers: headers(1, `req-${n}`) } : { status: 429, body: { code: 429, description: "Rate limit exceeded" }, headers: headers(0, "req-429") },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 5);
  assert.equal(result.stderr, "batch: 3 lines, 2 ok, 1 failed; credits charged: 2; stopped: rate limit reached at line 3. Resume with --skip 2.\n");
});

test("a refusal of the key on the last line gives the resume hint too", async (t) => {
  const { env } = await withApi(t, (_request, n) =>
    n < 2 ? { body: {}, headers: headers(1, `req-${n}`) } : { status: 403, body: { code: 403, description: "Insufficient credits" }, headers: headers(0, "req-403") },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 3);
  assert.equal(result.stderr, "batch: 2 lines, 1 ok, 1 failed; credits charged: 1; stopped: the key, sign-in or account was refused at line 2. Resume with --skip 1.\n");
});

test("a rate limit that does not state the cost may have been charged, so the hint goes past that line", async (t) => {
  const { env } = await withApi(t, (_request, n) =>
    n < 2 ? { body: {}, headers: headers(1, `req-${n}`) } : { status: 429, body: { code: 429, description: "Rate limit exceeded" } },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 5);
  assert.deepEqual(linesOf(result.stdout).map(({ line, mayBeCharged }) => [line, mayBeCharged]), [[1, undefined], [2, true]]);
  assert.equal(result.stderr, "batch: 3 lines, 1 ok, 1 failed, 1 not tried; credits charged: 1; stopped: rate limit reached at line 2. Resume with --skip 2.\n");
});

test("a rate limit on the last line that does not state the cost gives no hint, as before", async (t) => {
  const { env } = await withApi(t, (_request, n) => (n < 2 ? { body: {}, headers: headers(1, `req-${n}`) } : { status: 429, body: { description: "Rate limit exceeded" } }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.stderr, "batch: 2 lines, 1 ok, 1 failed; credits charged: 1; stopped: rate limit reached at line 2.\n");
});

test("with --skip the hint counts the skipped lines and names the refused line", async (t) => {
  const { api, env } = await withApi(t, (_request, n) =>
    n < 2 ? { body: {}, headers: headers(1, `req-${n}`) } : { status: 429, body: { description: "Rate limit exceeded" }, headers: headers(0, "req-429") },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }, { profile: "d" }));

  const result = await runCli(["person", "--input", file, "--skip", "1"], { env });

  assert.equal(result.code, 5);
  assert.deepEqual(api.requests.map((request) => request.query.profile), ["b", "c"]);
  assert.equal(result.stderr, "batch: 4 lines, 1 skipped, 1 ok, 1 failed, 1 not tried; credits charged: 1; stopped: rate limit reached at line 3. Resume with --skip 2.\n");
});

test("a broken answer is marked as maybe charged, is sent once, and the next line is still sent", async (t) => {
  const { api, env } = await withApi(t, (request, n) =>
    n === 1 ? { body: '{"profile":"', dropAfterBody: true, headers: headers(10, "req-cut") } : { body: {}, headers: headers(1, "req-2") },
  );
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const result = await runCli(["person", "--input", file], { env });

  const [first, second] = linesOf(result.stdout);
  assert.deepEqual([result.code, api.requests.length, first.ok, first.error.exitCode, first.creditCost, first.requestId, first.mayBeCharged, second.ok], [7, 2, false, 6, 10, "req-cut", true, true]);
  assert.equal(result.stderr, "batch: 2 lines, 1 ok, 1 failed; credits charged: 11.\n");
});

test("a 5xx that cost something, or does not say, is sent once and marked as maybe charged", async (t) => {
  const { api, env } = await withApi(t, (_request, n) => ({
    status: 503,
    body: { code: 503, description: "Unavailable" },
    headers: n === 1 ? headers(2, "req-1") : {},
  }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const result = await runCli(["person", "--input", file], { env });

  const lines = linesOf(result.stdout);
  assert.deepEqual([result.code, api.requests.length], [7, 2]);
  assert.deepEqual(lines.map(({ creditCost, mayBeCharged }) => [creditCost, mayBeCharged]), [[2, true], [null, true]]);
});

test("--max-credits stops before the next call once the charged credits reach it", async (t) => {
  const { api, env } = await withApi(t, (_request, n) => ({ body: {}, headers: headers(2, `req-${n}`) }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }, { profile: "d" }));

  const result = await runCli(["person", "--input", file, "--max-credits", "3"], { env });

  assert.equal(result.code, 7);
  assert.equal(api.requests.length, 2);
  assert.equal(result.stderr, "batch: 4 lines, 2 ok, 0 failed, 2 not tried; credits charged: 4; stopped: --max-credits 3 reached. Resume with --skip 2.\n");
});

test("--max-credits with --skip names the number of lines that are done, the skipped ones included", async (t) => {
  const { env } = await withApi(t, (_request, n) => ({ body: {}, headers: headers(2, `req-${n}`) }));
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }, { profile: "d" }));

  const result = await runCli(["person", "--input", file, "--skip", "1", "--max-credits", "2"], { env });

  assert.equal(result.stderr, "batch: 4 lines, 1 skipped, 1 ok, 0 failed, 2 not tried; credits charged: 2; stopped: --max-credits 2 reached. Resume with --skip 2.\n");
});

test("--skip sends only the later lines and numbers them as in the file", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }, { profile: "c" }));

  const result = await runCli(["person", "--input", file, "--skip", "2"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map((request) => request.query.profile), ["c"]);
  assert.deepEqual(linesOf(result.stdout).map((line) => line.line), [3]);
  assert.equal(result.stderr, "batch: 3 lines, 2 skipped, 1 ok, 0 failed; credits charged: 1.\n");
});

test("a wrong input is refused with the line numbers before any request, exit 2", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(
    t,
    '{"profile":"a"}\n{"profile":\n[1]\n{"profile":"a","bogus":1}\n{"profile":"a","maxAgeSeconds":"60"}\n{"profile":"a","workEmail":"maybe"}\n{"workEmail":true}\n{"profile":"a","email":"a@b.co"}\n',
  );

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 2);
  assert.equal(result.stdout, "");
  assert.equal(
    result.stderr,
    [
      "error: line 2: not valid JSON (Unexpected end of JSON input).",
      "error: line 3: expected a JSON object.",
      'error: line 4: "bogus" is not a parameter of /v3/person.',
      'error: line 5: "maxAgeSeconds": Expected a whole number of 0 or more.',
      'error: line 6: "workEmail": Expected "include" or true.',
      "error: line 7: Pass exactly one of --profile, --email, --twitter, --facebook, --github, --person-id.",
      "error: line 8: Pass exactly one of --profile, --email, --twitter, --facebook, --github, --person-id — got --profile, --email.",
      "error: The input is not valid; nothing was looked up or charged.",
      "",
    ].join("\n"),
  );
  assert.equal(api.requests.length, 0);
});

test("a line without a required parameter is refused, and so are an empty input, a missing file and too large a --skip", async (t) => {
  const { api, env } = await withApi(t);

  const missing = await runCli(["company", "--input", inputFile(t, jsonl({ funding: true }))], { env });
  const empty = await runCli(["person", "--input", "-"], { env, input: "\n" });
  const absent = await runCli(["person", "--input", join(tempDir(t), "nope.jsonl")], { env });
  const skipped = await runCli(["person", "--input", inputFile(t, jsonl({ profile: "a" })), "--skip", "2"], { env });

  assert.deepEqual(
    [missing, empty, absent, skipped].map(({ code, stderr }) => [code, stderr.replace(/ \S*nope\.jsonl/, " <file>")]),
    [
      [2, 'error: line 1: "url" is missing.\nerror: The input is not valid; nothing was looked up or charged.\n'],
      [2, "error: The input has no lines.\n"],
      [2, "error: Could not read <file> (ENOENT).\n"],
      [2, "error: --skip 2 is more than the 1 lines of the input.\n"],
    ],
  );
  assert.equal(api.requests.length, 0);
});

test("--format, --fields, --max-credits and --skip are refused when they do not fit", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ profile: "a" }));

  const results = [
    await runCli(["person", "--input", file, "--format", "table"], { env }),
    await runCli(["person", "--input", file, "--fields", "fullName"], { env }),
    await runCli(["person", "--profile", "a", "--max-credits", "5"], { env }),
    await runCli(["person", "--profile", "a", "--skip", "1"], { env }),
    await runCli(["person", "--input", file, "--max-credits", "0"], { env }),
  ];

  assert.deepEqual(results.map(({ code, stdout }) => [code, stdout]), Array(5).fill([2, ""]));
  assert.deepEqual(
    results.map(({ stderr }) => stderr),
    [
      "error: --input prints one JSON line per input line; --format and --fields do not apply.\n",
      "error: --input prints one JSON line per input line; --format and --fields do not apply.\n",
      "error: --max-credits and --skip work only with --input.\n",
      "error: --max-credits and --skip work only with --input.\n",
      "error: option '--max-credits <n>' argument '0' is invalid. Expected a whole number of 1 or more.\n",
    ],
  );
  assert.equal(api.requests.length, 0);
});

test("--dry-run with --input prints one request per line, sends nothing and does not show the key", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b", workEmail: true }));

  const result = await runCli(["person", "--input", file, "--dry-run", "--max-age-seconds", "60"], { env });

  const headersOf = { Authorization: "Bearer <ENRICHLAYER_API_KEY>", Accept: "application/json" };
  assert.equal(result.code, 0);
  assert.deepEqual(
    linesOf(result.stdout).map(({ line, dryRun, input, method, url, headers: sent }) => ({ line, dryRun, input, method, url: url.replace(/^http:\/\/127\.0\.0\.1:\d+/, ""), authorization: sent.Authorization })),
    [
      { line: 1, dryRun: true, input: { profile: "a" }, method: "GET", url: "/v3/person?maxAgeSeconds=60&profile=a", authorization: headersOf.Authorization },
      { line: 2, dryRun: true, input: { profile: "b", workEmail: "include" }, method: "GET", url: "/v3/person?maxAgeSeconds=60&profile=b&workEmail=include", authorization: headersOf.Authorization },
    ],
  );
  assert.equal(result.stdout.includes("test-key"), false);
  assert.equal(api.requests.length, 0);
});

test("--dry-run with an invalid input exits with 2", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["person", "--input", "-", "--dry-run"], { env, input: '{"bogus":1}\n' });

  assert.deepEqual([result.code, result.stdout], [2, ""]);
});

test("Ctrl-C writes the line in flight as maybe charged, skips the rest and exits with 130", async (t) => {
  let arrived;
  const arrival = new Promise((resolve) => (arrived = resolve));
  const { api, env } = await withApi(t, () => {
    arrived();
    return { delayMs: 3_000, body: {} };
  });
  const file = inputFile(t, jsonl({ profile: "a" }, { profile: "b" }));

  const cli = startCli(["person", "--input", file], { env });
  await Promise.race([arrival, cli.done]);
  cli.child.kill("SIGINT");
  const result = await cli.done;

  assert.equal(result.code, 130);
  assert.equal(api.requests.length, 1);
  assert.deepEqual(linesOf(result.stdout), [
    {
      line: 1,
      ok: false,
      input: { profile: "a" },
      error: { message: "Stopped waiting. The call may still be charged.", exitCode: 130 },
      creditCost: null,
      requestId: null,
      mayBeCharged: true,
    },
  ]);
  assert.equal(result.stderr, "batch: 2 lines, 0 ok, 1 failed, 1 not tried; credits charged: 0; stopped: stopped with Ctrl-C. Resume with --skip 1.\n");
});
