import "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { NOT_OFFERED_PATHS, renderParams } from "../scripts/params-source.mjs";
import { GENERATED_PATH, readSpec } from "../scripts/spec-files.mjs";

test("src/generated/v3-params.ts is generated from the current spec/v3-openapi.json", async () => {
  const committed = await readFile(GENERATED_PATH, "utf8");
  assert.equal(committed, renderParams(await readSpec()), "run `npm run gen:params` and commit the result");
});

test("renderParams leaves out the API's rule for several identifiers", () => {
  const rule = "If several identifiers are given, only the first in the order github, email, profile, facebook, twitter is used";
  const spec = {
    info: { version: "0" },
    paths: {
      "/v3/person": {
        get: {
          parameters: [
            { name: "email", in: "query", schema: { type: "string" }, description: `Email address. ${rule}` },
            { name: "profile", in: "query", schema: { type: "string" }, description: `LinkedIn username or profile URL. ${rule}.` },
          ],
        },
      },
    },
  };
  const described = renderParams(spec).split("\n").filter((line) => line.includes('"description"'));
  assert.deepEqual(described, [
    '    {"name":"email","required":false,"type":"string","description":"Email address."},',
    '    {"name":"profile","required":false,"type":"string","description":"LinkedIn username or profile URL."},',
  ]);
});

test("renderParams turns the scalar properties of a JSON request body into parameters and leaves the objects out", () => {
  const spec = {
    info: { version: "0" },
    paths: {
      "/v3/example/search": {
        post: {
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["filters"],
                  properties: {
                    filters: { type: "object", properties: { name: { type: "string" } } },
                    pageSize: { type: "integer", minimum: 0, maximum: 100, default: 10, description: "Results per page." },
                    nextToken: { type: "string", description: "Token of the next page" },
                    enrich: { type: "object", properties: { work: { type: "string" } } },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
  const rendered = renderParams(spec).split("\n").filter((line) => line.includes('"name"'));
  assert.deepEqual(rendered, [
    '    {"name":"pageSize","required":false,"type":"integer","minimum":0,"maximum":100,"default":10,"description":"Results per page.","inBody":true},',
    '    {"name":"nextToken","required":false,"type":"string","description":"Token of the next page.","inBody":true},',
  ]);
});

test("renderParams leaves out the paths the CLI does not offer", () => {
  const callbackUrl = { name: "callbackUrl", in: "query", schema: { type: "string" } };
  const q = { name: "q", in: "query", required: true, schema: { type: "string" } };
  const spec = {
    info: { version: "0" },
    paths: { ...Object.fromEntries(NOT_OFFERED_PATHS.map((path) => [path, { get: { parameters: [callbackUrl] } }])), "/v3/example": { get: { parameters: [q] } } },
  };

  assert.deepEqual(NOT_OFFERED_PATHS, ["/v3/person/async", "/v3/company/async", "/v3/requests/{requestId}"]);
  assert.equal(renderParams(spec), renderParams({ ...spec, paths: { "/v3/example": spec.paths["/v3/example"] } }));
});

test("renderParams adds the advice on the cost to allowPaidRefresh", () => {
  const allowPaidRefresh = { name: "allowPaidRefresh", in: "query", schema: { type: "string", enum: ["true", "false"], default: "false" }, description: "Allow a paid live refresh." };
  const spec = { info: { version: "0" }, paths: { "/v3/person": { get: { parameters: [allowPaidRefresh] } } } };
  const rendered = renderParams(spec).split("\n").filter((line) => line.includes('"allowPaidRefresh"'));

  assert.deepEqual(rendered, [
    '    {"name":"allowPaidRefresh","required":false,"type":"string","enum":["true","false"],"default":"false","description":"Allow a paid live refresh. Use it only when you need fresher data and accept that the call costs more."},',
  ]);
});
