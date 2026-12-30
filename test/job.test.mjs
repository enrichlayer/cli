import { headers, runCli, startApi, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const JOB_URL = "https://www.linkedin.com/jobs/view/1";
const JOB = { jobId: "j1_a", title: "Engineer", status: "open", company: { name: "Acme" }, industries: [{ name: "Software" }] };

async function withApi(t, respond = () => ({ body: JOB, headers: headers(1, "req-1") })) {
  const api = await startApi(respond);
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

test("job --url sends the URL and prints the job with the cost and the request id", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["job", "--url", JOB_URL], { env });

  assert.deepEqual([result.code, result.stderr], [0, ""]);
  assert.deepEqual(JSON.parse(result.stdout), { data: JOB, creditCost: 1, requestId: "req-1" });
  assert.deepEqual(api.requests.map(({ method, path, query }) => ({ method, path, query })), [{ method: "GET", path: "/v3/job", query: { url: JOB_URL } }]);
});

test("job --job-id sends the jobId and no url", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["job", "--job-id", "j1_a"], { env });

  assert.equal(result.code, 0);
  assert.deepEqual(api.requests.map(({ query }) => query), [{ jobId: "j1_a" }]);
});

test("job without an identifier or with both is refused before any request", async (t) => {
  const { api, env } = await withApi(t);

  const none = await runCli(["job"], { env });
  const both = await runCli(["job", "--url", JOB_URL, "--job-id", "j1_a"], { env });

  assert.deepEqual([none.code, none.stdout, none.stderr], [2, "", "error: Pass exactly one of --url, --job-id.\n"]);
  assert.deepEqual([both.code, both.stdout, both.stderr], [2, "", "error: Pass exactly one of --url, --job-id — got --url, --job-id.\n"]);
  assert.equal(api.requests.length, 0);
});

test("job --input takes lines with url and with jobId", async (t) => {
  const { api, env } = await withApi(t);
  const file = join(tempDir(t), "jobs.jsonl");
  writeFileSync(file, `${JSON.stringify({ url: JOB_URL })}\n${JSON.stringify({ jobId: "j1_a" })}\n`);

  const result = await runCli(["job", "--input", file], { env });

  assert.deepEqual([result.code, result.stderr], [0, "batch: 2 lines, 2 ok, 0 failed; credits charged: 2.\n"]);
  assert.deepEqual(api.requests.map(({ query }) => query), [{ url: JOB_URL }, { jobId: "j1_a" }]);
});

test("a job that is not found exits with 4, at no cost, and asks to check the URL or the jobId", async (t) => {
  const { env } = await withApi(t, () => ({ status: 404, body: { code: 404, name: "Not Found", description: "Job not found", reason: "job_not_found" }, headers: headers(0, "req-404") }));

  const result = await runCli(["job", "--url", JOB_URL], { env });

  assert.deepEqual(
    [result.code, result.stdout, result.stderr],
    [4, "", "error: Not found: Job not found. Check the job posting URL or the jobId. (credits charged: 0, request id: req-404)\n"],
  );
});

test("job --dry-run prints the request and sends nothing", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["job", "--job-id", "j1_a", "--dry-run"], { env });

  assert.equal(result.code, 0);
  assert.equal(JSON.parse(result.stdout).url, `${api.url}/v3/job?jobId=j1_a`);
  assert.equal(api.requests.length, 0);
});

test("job --format csv prints the picked fields as one row", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["job", "--url", JOB_URL, "--format", "csv", "--fields", "title,status,company.name"], { env });

  assert.deepEqual([result.code, result.stdout], [0, "title,status,company.name\r\nEngineer,open,Acme\r\n"]);
});
