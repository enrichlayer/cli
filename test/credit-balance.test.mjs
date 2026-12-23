import { headers, runCli, startApi, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

async function withApi(t, creditBalance = 1200) {
  const api = await startApi(() => ({ body: { creditBalance }, headers: headers(0, "req-balance") }));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

test("credit-balance sends one GET without parameters and prints the balance", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["credit-balance"], { env });

  assert.deepEqual([result.code, result.stderr], [0, ""]);
  assert.equal(result.stdout, '{"data":{"creditBalance":1200},"creditCost":0,"requestId":"req-balance"}\n');
  assert.deepEqual(
    api.requests.map(({ method, path, query, body }) => ({ method, path, query, body })),
    [{ method: "GET", path: "/v3/credit-balance", query: {}, body: undefined }],
  );
});

test("credit-balance prints a balance of 0", async (t) => {
  const { env } = await withApi(t, 0);

  const result = await runCli(["credit-balance", "--format", "table"], { env });

  assert.deepEqual([result.code, result.stdout], [0, "creditBalance  0\n"]);
});

test("credit-balance --format table prints the balance on one line and the cost to stderr", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["credit-balance", "--format", "table"], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [0, "creditBalance  1200\n", "credits charged: 0, request id: req-balance\n"]);
});

test("credit-balance --format csv prints a header and the balance", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["credit-balance", "--format", "csv"], { env });

  assert.deepEqual([result.code, result.stdout], [0, "creditBalance\r\n1200\r\n"]);
});

test("credit-balance --format yaml prints the whole answer", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["credit-balance", "--format", "yaml"], { env });

  assert.deepEqual([result.code, result.stdout], [0, 'data:\n  creditBalance: 1200\ncreditCost: 0\nrequestId: "req-balance"\n']);
});

test("credit-balance --format jsonl prints the whole answer on one line", async (t) => {
  const { env } = await withApi(t);

  const result = await runCli(["credit-balance", "--format", "jsonl"], { env });

  assert.deepEqual([result.code, result.stdout], [0, '{"data":{"creditBalance":1200},"creditCost":0,"requestId":"req-balance"}\n']);
});

test("credit-balance refuses --input before any request", async (t) => {
  const { api, env } = await withApi(t);
  const file = join(tempDir(t), "input.jsonl");
  writeFileSync(file, "{}\n");

  const result = await runCli(["credit-balance", "--input", file], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [2, "", "error: --input is not available for credit-balance; the command takes no parameters.\n"]);
  assert.equal(api.requests.length, 0);
});

test("credit-balance refuses --max-credits before any request", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["credit-balance", "--max-credits", "5"], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [2, "", "error: --max-credits is not available for credit-balance; the command takes no parameters.\n"]);
  assert.equal(api.requests.length, 0);
});

test("credit-balance refuses --skip before any request", async (t) => {
  const { api, env } = await withApi(t);

  const result = await runCli(["credit-balance", "--skip", "1"], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [2, "", "error: --skip is not available for credit-balance; the command takes no parameters.\n"]);
  assert.equal(api.requests.length, 0);
});

test("credit-balance --help says that the call is free and the balance can lag, and leaves the batch flags out", async () => {
  const result = await runCli(["credit-balance", "--help"]);

  const text = result.stdout.replace(/\s+/g, " ");
  assert.equal(result.code, 0);
  assert.equal(text.includes("The call is free."), true);
  assert.equal(text.includes("The balance can lag behind the latest calls by a few seconds to a few minutes, because credits are deducted in batches."), true);
  assert.deepEqual(["--input", "--max-credits", "--skip"].filter((flag) => text.includes(flag)), []);
});
