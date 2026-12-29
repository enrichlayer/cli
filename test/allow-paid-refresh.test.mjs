import { headers, runCli, startApi, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const COMPANY_URL = "https://www.linkedin.com/company/acme";

async function withApi(t) {
  const api = await startApi(() => ({ body: { fullName: "Jane Example" }, headers: headers(1, "req-1") }));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

function inputFile(t, lines) {
  const file = join(tempDir(t), "input.jsonl");
  writeFileSync(file, lines.map((line) => JSON.stringify(line)).join("\n"));
  return file;
}

test("person --allow-paid-refresh sends allowPaidRefresh=true", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person", "--profile", "jane", "--max-age-seconds", "60", "--allow-paid-refresh"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ path, query }) => ({ path, query })), [{ path: "/v3/person", query: { profile: "jane", maxAgeSeconds: "60", allowPaidRefresh: "true" } }]);
});

test("person without --allow-paid-refresh does not send it, also with a small --max-age-seconds", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person", "--profile", "jane", "--max-age-seconds", "0"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [{ profile: "jane", maxAgeSeconds: "0" }]);
});

test("--allow-paid-refresh takes no value: false after it is refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const spaced = await runCli(["person", "--profile", "jane", "--allow-paid-refresh", "false"], { env });
  const joined = await runCli(["person", "--profile", "jane", "--allow-paid-refresh=false"], { env });

  assert.deepEqual([spaced.code, spaced.stdout, joined.code, joined.stdout], [2, "", 2, ""]);
  assert.equal(api.requests.length, 0);
});

test("company --allow-paid-refresh sends allowPaidRefresh=true", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["company", "--url", COMPANY_URL, "--max-age-seconds", "60", "--allow-paid-refresh"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ path, query }) => ({ path, query })), [{ path: "/v3/company", query: { url: COMPANY_URL, maxAgeSeconds: "60", allowPaidRefresh: "true" } }]);
});

test("company without --allow-paid-refresh does not send it, also with a small --max-age-seconds", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["company", "--url", COMPANY_URL, "--max-age-seconds", "0"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [{ url: COMPANY_URL, maxAgeSeconds: "0" }]);
});

test("a company batch line takes allowPaidRefresh, and false wins over the flag on the command", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, [{ domain: "a.com" }, { domain: "b.com", allowPaidRefresh: false }]);

  const result = await runCli(["company", "--input", file, "--allow-paid-refresh"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [
    { domain: "a.com", allowPaidRefresh: "true" },
    { domain: "b.com", allowPaidRefresh: "false" },
  ]);
});

test("a batch line takes allowPaidRefresh as true or false, with or without quotes, and a line without it sends nothing", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, [{ profile: "a", allowPaidRefresh: true }, { profile: "b", allowPaidRefresh: "true" }, { profile: "c", allowPaidRefresh: "false" }, { profile: "d", allowPaidRefresh: false }, { profile: "e" }]);

  const result = await runCli(["person", "--input", file], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [
    { profile: "a", allowPaidRefresh: "true" },
    { profile: "b", allowPaidRefresh: "true" },
    { profile: "c", allowPaidRefresh: "false" },
    { profile: "d", allowPaidRefresh: "false" },
    { profile: "e" },
  ]);
});

test("false in a batch line, with or without quotes, wins over --allow-paid-refresh on the command", async (t) => {
  const { api, env } = await withApi(t);
  const file = inputFile(t, [{ profile: "a" }, { profile: "b", allowPaidRefresh: "false" }, { profile: "c", allowPaidRefresh: false }]);

  const result = await runCli(["person", "--input", file, "--allow-paid-refresh"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [
    { profile: "a", allowPaidRefresh: "true" },
    { profile: "b", allowPaidRefresh: "false" },
    { profile: "c", allowPaidRefresh: "false" },
  ]);
});

test("another value of allowPaidRefresh, or the parameter on a line of another command, stops the batch before any request", async (t) => {
  const { api, env } = await withApi(t);

  const person = await runCli(["person", "--input", inputFile(t, [{ profile: "a", allowPaidRefresh: "include" }])], { env });
  const posts = await runCli(["company-posts", "--input", inputFile(t, [{ url: COMPANY_URL, allowPaidRefresh: true }])], { env });

  const end = "error: The input is not valid; nothing was looked up or charged.\n";
  assert.deepEqual([person.code, person.stderr], [2, `error: line 1: "allowPaidRefresh": Expected true, false, "true" or "false".\n${end}`]);
  assert.deepEqual([posts.code, posts.stderr], [2, `error: line 1: "allowPaidRefresh" is not a parameter of /v3/company/posts.\n${end}`]);
  assert.equal(api.requests.length, 0);
});

test("--dry-run shows allowPaidRefresh in the address and sends nothing", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["person", "--profile", "jane", "--allow-paid-refresh", "--dry-run"], { env });

  assert.equal(result.code, 0);
  assert.equal(new URL(JSON.parse(result.stdout).url).search, "?profile=jane&allowPaidRefresh=true");
  assert.equal(api.requests.length, 0);
});
