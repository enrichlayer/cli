import { headers, startApi, testClient } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { apiKeyCredentials } from "../build/auth/api-key.js";
import { V3TimeoutError } from "../build/client.js";
import { describeFailure } from "../build/errors.js";

const FROM_ENV = { keySource: "ENRICHLAYER_API_KEY", hasMaxAgeSeconds: true };
const SAVED_COPY =
  "The call may still be charged. To get the copy that was saved in the meantime, run the same command without --max-age-seconds; do not repeat a live lookup right away.";

async function failureFor(reply, { context = FROM_ENV, baseUrl, credentials, path = "/v3/person" } = {}) {
  const api = await startApi(() => reply);
  try {
    const callV3 = testClient(baseUrl ?? api.url, credentials ? { credentials } : {});
    await callV3({ path, params: { profile: "jane" } });
  } catch (error) {
    return describeFailure(error, context);
  } finally {
    await api.close();
  }
  assert.fail("the call did not fail");
}

test("400 asks to fix the flags", async () => {
  const failure = await failureFor({
    status: 400,
    body: { code: 400, name: "Bad Request", description: "Invalid LinkedIn URL." },
    headers: headers(0, "req-400"),
  });

  assert.deepEqual(failure, {
    message: "The request was rejected as invalid: Invalid LinkedIn URL. Fix the flags and run again. (credits charged: 0, request id: req-400)",
    exitCode: 2,
  });
});

test("401 names where the rejected key came from", async () => {
  const failure = await failureFor(
    { status: 401, body: { code: 401, name: "Unauthorized", description: "Invalid API key" }, headers: headers(0, "req-401") },
    { context: { keySource: "--api-key", hasMaxAgeSeconds: true } },
  );

  assert.deepEqual(failure, {
    message:
      "The API key from --api-key was rejected: Invalid API key. Use a valid key from https://enrichlayer.com/dashboard. (credits charged: 0, request id: req-401)",
    exitCode: 3,
  });
});

test("403 without credits asks to top up", async () => {
  const failure = await failureFor({
    status: 403,
    body: { code: 403, name: "Forbidden", description: "Insufficient credits" },
    headers: headers(0, "req-403"),
  });

  assert.deepEqual(failure, {
    message:
      "Not enough credits: Insufficient credits. Top up the account at https://enrichlayer.com/dashboard, then run again. (credits charged: 0, request id: req-403)",
    exitCode: 3,
  });
});

test("other 403 is access denied for the path", async () => {
  const failure = await failureFor({
    status: 403,
    body: { code: 403, name: "Forbidden", description: "Forbidden" },
    headers: headers(0, "req-403b"),
  });

  assert.deepEqual(failure, {
    message:
      "Access denied for /v3/person: Forbidden. This key or its account cannot use this endpoint; use a key that can, or contact support@enrichlayer.com. (credits charged: 0, request id: req-403b)",
    exitCode: 3,
  });
});

test("404 is not found", async () => {
  const failure = await failureFor({
    status: 404,
    body: { code: 404, name: "Not Found", description: "Person not found" },
    headers: headers(0, "req-404"),
  });

  assert.deepEqual(failure, {
    message:
      "Not found: Person not found. Check the identifier (URL, username, email or domain), or look it up by another identifier. (credits charged: 0, request id: req-404)",
    exitCode: 4,
  });
});

test("409 of a person with the age of the stored copy tells how to accept it and how to pay for a live lookup", async () => {
  const failure = await failureFor({
    status: 409,
    body: { code: 409, name: "FreshnessConflictError", description: "A fresh profile could not be fetched", cachedProfileAgeSeconds: 864000 },
    headers: headers(0, "req-409p"),
  });

  assert.deepEqual(failure, {
    message:
      "No stored copy is as fresh as you asked. The newest is 10 days old (864000 s). To accept it, pass --max-age-seconds 950400. If you want fresher data and accept that it costs more, pass --allow-paid-refresh. If you already passed it, the live lookup did not succeed: run again later. (credits charged: 0, request id: req-409p)",
    exitCode: 5,
  });
});

test("409 of a person without the age asks to raise --max-age-seconds", async () => {
  const failure = await failureFor({
    status: 409,
    body: { code: 409, name: "FreshnessConflictError", description: "A fresh profile could not be fetched" },
    headers: headers(0, "req-409q"),
  });

  assert.deepEqual(failure, {
    message:
      "No stored copy is as fresh as you asked. To accept an older copy, raise --max-age-seconds. If you want fresher data and accept that it costs more, pass --allow-paid-refresh. If you already passed it, the live lookup did not succeed: run again later. (credits charged: 0, request id: req-409q)",
    exitCode: 5,
  });
});

test("409 of a company with a copy of up to 30 days tells how to accept it and how to pay for a live lookup", async () => {
  const failure = await failureFor({
    status: 409,
    body: { code: 409, name: "Conflict", description: "A fresh profile could not be fetched", cachedProfileAgeSeconds: 2592000 },
    headers: headers(0, "req-409"),
  }, { path: "/v3/company" });

  assert.deepEqual(failure, {
    message:
      "No stored copy is as fresh as you asked. The newest is 30 days old (2592000 s). To accept it, pass --max-age-seconds 2678400. If you want fresher data and accept that it costs more, pass --allow-paid-refresh. If you already passed it, the live lookup did not succeed: run again later. (credits charged: 0, request id: req-409)",
    exitCode: 5,
  });
});

test("409 of a company with a copy older than 30 days says that the live lookup failed and does not suggest to pay", async () => {
  const failure = await failureFor({
    status: 409,
    body: { code: 409, name: "Conflict", description: "A fresh profile could not be fetched", cachedProfileAgeSeconds: 5184000 },
    headers: headers(0, "req-409o"),
  }, { path: "/v3/company" });

  assert.deepEqual(failure, {
    message:
      "The newest stored copy is 60 days old (5184000 s), and a live lookup did not succeed. Run again later, or pass --max-age-seconds 5270400 to accept the stored copy. (credits charged: 0, request id: req-409o)",
    exitCode: 5,
  });
});

test("409 of a company without the age asks to raise --max-age-seconds", async () => {
  const failure = await failureFor({
    status: 409,
    body: { code: 409, name: "Conflict", description: "A fresh profile could not be fetched" },
    headers: headers(0, "req-409b"),
  }, { path: "/v3/company" });

  assert.deepEqual(failure, {
    message:
      "No stored copy is as fresh as you asked. To accept an older copy, raise --max-age-seconds. If you want fresher data and accept that it costs more, pass --allow-paid-refresh. If you already passed it, the live lookup did not succeed: run again later. (credits charged: 0, request id: req-409b)",
    exitCode: 5,
  });
});

test("a 429 without Retry-After says nothing was repeated and names no window", async () => {
  const failure = await failureFor({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Rate limit exceeded" },
    headers: headers(0, "req-429"),
  });

  assert.deepEqual(failure, {
    message:
      "Rate limit reached: Rate limit exceeded. The limit is counted per account and can be low. Nothing was repeated. Wait before the next call and do not run this one again straight away. (credits charged: 0, request id: req-429)",
    exitCode: 5,
  });
});

test("a 429 with a Retry-After of five minutes is the per-account limit and names the wait", async () => {
  const failure = await failureFor({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Rate limit exceeded" },
    headers: { ...headers(0, "req-429w"), "Retry-After": "287" },
  });

  assert.deepEqual(failure, {
    message:
      "Rate limit reached: Rate limit exceeded. The limit is counted per account and can be low. Wait 287 s before the next call; a call made sooner is refused too. (credits charged: 0, request id: req-429w)",
    exitCode: 5,
  });
});

test("used-up free results are told by the free-results headers, whatever the text says", async () => {
  const failure = await failureFor({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Too many requests" },
    headers: { ...headers(0, "req-fh"), "Retry-After": "3600", "X-EnrichLayer-Free-Results-Limit": "1000", "X-EnrichLayer-Free-Results-Remaining": "0", "X-EnrichLayer-Free-Results-Reset": "3600" },
  });

  assert.deepEqual(failure, {
    message:
      "Free search results used up: Too many requests. They reset in 3600 s (about 1 h); run the search again after that. (credits charged: 0, request id: req-fh)",
    exitCode: 5,
  });
});

test("a 429 whose free-results headers show results left is the per-account limit even if the text mentions free results", async () => {
  const failure = await failureFor({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Free search results used up" },
    headers: { ...headers(0, "req-fl"), "Retry-After": "40", "X-EnrichLayer-Free-Results-Limit": "1000", "X-EnrichLayer-Free-Results-Remaining": "5", "X-EnrichLayer-Free-Results-Reset": "3600" },
  });

  assert.match(failure.message, /^Rate limit reached: /);
});

test("5xx after the retries asks to try again later", async () => {
  const failure = await failureFor({
    status: 503,
    body: { code: 503, name: "Service Unavailable", description: "Billing service unavailable" },
    headers: headers(0, "req-503"),
  });

  assert.deepEqual(failure, {
    message: "Enrich Layer is unavailable right now (503): Billing service unavailable. Try again in a few minutes. (credits charged: 0, request id: req-503)",
    exitCode: 5,
  });
});

test("another status is an unexpected error with the request id", async () => {
  const failure = await failureFor({ status: 418, body: { description: "I'm a teapot" }, headers: headers(0, "req-418") });

  assert.deepEqual(failure, {
    message:
      "Enrich Layer API error 418: I'm a teapot. Try again later; if it keeps failing, contact support@enrichlayer.com with the request id. (credits charged: 0, request id: req-418)",
    exitCode: 1,
  });
});

test("an answer that is not JSON is an unexpected error", async () => {
  const failure = await failureFor({ body: "<html>gateway</html>" });

  assert.deepEqual(failure, {
    message:
      "Enrich Layer API error 200: The answer is not valid JSON. Try again later; if it keeps failing, contact support@enrichlayer.com with the request id. (credits charged: unknown)",
    exitCode: 1,
  });
});

test("an answer cut off on the way may be charged", async () => {
  const failure = await failureFor({ body: '{"fullName":"Ja', dropAfterBody: true, headers: headers(10, "req-cut") });

  assert.deepEqual(failure, {
    message: `The connection broke while the answer was arriving (HTTP 200). ${SAVED_COPY} (credits charged: 10, request id: req-cut)`,
    exitCode: 6,
  });
});

test("a timeout may be charged; without --max-age-seconds the advice is short", () => {
  assert.deepEqual(describeFailure(new V3TimeoutError(301_400), FROM_ENV), {
    message: `Enrich Layer did not answer within 301 s. ${SAVED_COPY}`,
    exitCode: 6,
  });
  assert.deepEqual(describeFailure(new V3TimeoutError(301_400), { ...FROM_ENV, hasMaxAgeSeconds: false }), {
    message: "Enrich Layer did not answer within 301 s. The call may still be charged.",
    exitCode: 6,
  });
});

test("an unreachable host asks to check the network and ENRICHLAYER_API_BASE_URL", async () => {
  const failure = await failureFor({ body: {} }, { baseUrl: "http://127.0.0.1:2" });

  assert.deepEqual(failure, {
    message:
      "Could not reach Enrich Layer at http://127.0.0.1:2: connect ECONNREFUSED 127.0.0.1:2. Check the network connection and ENRICHLAYER_API_BASE_URL, then run again.",
    exitCode: 5,
  });
});

test("no key and a key with bad characters exit with the key code", async () => {
  assert.deepEqual(await failureFor({ body: {} }, { credentials: apiKeyCredentials({ env: {} }) }), {
    message: "No API key. Set ENRICHLAYER_API_KEY, pass --api-key, or save a key with enrichlayer-v3 auth save; create a key at https://enrichlayer.com/dashboard.",
    exitCode: 3,
  });
  assert.deepEqual(await failureFor({ body: {} }, { credentials: apiKeyCredentials({ flag: "bad key" }) }), {
    message:
      "The API key from --api-key contains a space, a line break or another character an API key cannot have. Copy the key again from https://enrichlayer.com/dashboard.",
    exitCode: 3,
  });
});

test("used-up free results without the free-results headers are told by the text of the answer", async () => {
  const failure = await failureFor({
    status: 429,
    body: { code: 429, name: "Too Many Requests", description: "Free search results used up. They reset in 1209600 seconds." },
    headers: { ...headers(0, "req-ft"), "Retry-After": "1209600" },
  });

  assert.deepEqual(failure, {
    message:
      "Free search results used up: Free search results used up. They reset in 1209600 seconds. They reset in 1209600 s (about 14 days); run the search again after that. (credits charged: 0, request id: req-ft)",
    exitCode: 5,
  });
});
