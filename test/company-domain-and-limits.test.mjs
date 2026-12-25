import { headers, runCli, startApi } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

const LIMITS = {
  requests: { limit: 1500, remaining: 1490, reset: 1798164000, windowSeconds: 300, requestsPerMinute: 300 },
  creditBalance: 1200,
};

async function withApi(t, body, cost = 0) {
  const api = await startApi(() => ({ body, headers: headers(cost, "req-1") }));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

test("company --domain sends the domain and no url", async (t) => {
  const { api, env } = await withApi(t, { name: "Acme" }, 1);

  const result = await runCli(["company", "--domain", "acme.com"], { env });

  assert.deepEqual([result.code, result.stdout], [0, '{"data":{"name":"Acme"},"creditCost":1,"requestId":"req-1"}\n']);
  assert.deepEqual(api.requests.map(({ path, query }) => ({ path, query })), [{ path: "/v3/company", query: { domain: "acme.com" } }]);
});

test("company with both --url and --domain is refused before any request", async (t) => {
  const { api, env } = await withApi(t, {});

  const result = await runCli(["company", "--url", "https://www.linkedin.com/company/acme", "--domain", "acme.com"], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [2, "", "error: Pass exactly one of --url, --domain — got --url, --domain.\n"]);
  assert.equal(api.requests.length, 0);
});

test("limits sends one GET without parameters and prints the limits", async (t) => {
  const { api, env } = await withApi(t, LIMITS);

  const result = await runCli(["limits"], { env });

  assert.deepEqual([result.code, result.stderr], [0, ""]);
  assert.deepEqual(JSON.parse(result.stdout), { data: LIMITS, creditCost: 0, requestId: "req-1" });
  assert.deepEqual(api.requests.map(({ method, path, query }) => ({ method, path, query })), [{ method: "GET", path: "/v3/limits", query: {} }]);
});

test("limits refuses --input before any request", async (t) => {
  const { api, env } = await withApi(t, LIMITS);

  const result = await runCli(["limits", "--input", "-"], { env });

  assert.deepEqual([result.code, result.stdout, result.stderr], [2, "", "error: --input is not available for limits; the command takes no parameters.\n"]);
  assert.equal(api.requests.length, 0);
});
