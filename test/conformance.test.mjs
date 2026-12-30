import { runCli, startApi } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandDefs } from "../build/commands.js";
import { buildProgram, commandName, flagFor, optionFor } from "../build/program.js";
import { NOT_OFFERED_PATHS } from "../scripts/params-source.mjs";
import { readSpec } from "../scripts/spec-files.mjs";

const spec = await readSpec();
const offeredPaths = Object.keys(spec.paths).filter((path) => !NOT_OFFERED_PATHS.includes(path));
const program = buildProgram({ run: async () => {}, auth: async () => {}, mcpInstall: () => {}, skillGet: () => {}, skillVersion: () => {}, setup: async () => {} });
const COMMON_FLAGS = ["--format", "--fields", "--api-key", "--dry-run", "--input", "--max-credits", "--skip", "--body"];

const BODY_FILE = join(mkdtempSync(join(tmpdir(), "enrichlayer-cli-conformance-")), "body.json");
const BODY = { filters: { firstName: "jane" } };
writeFileSync(BODY_FILE, JSON.stringify(BODY));

const FEWEST_FLAGS = {
  "/v3/person": ["--profile", "jane"],
  "/v3/person/search": ["--body", BODY_FILE],
  "/v3/company": ["--url", "https://www.linkedin.com/company/acme"],
  "/v3/company/posts": ["--url", "https://www.linkedin.com/company/acme"],
  "/v3/company/search": ["--q", "acme"],
  "/v3/company/logo": ["--q", "acme.com"],
  "/v3/job": ["--url", "https://www.linkedin.com/jobs/view/1"],
  "/v3/email/prospect": ["--full-name", "Jane Doe", "--domain", "acme.com"],
  "/v3/email/validate": ["--email", "jane@acme.com"],
  "/v3/limits": [],
  "/v3/credit-balance": [],
};

const ONE_OF = { "/v3/person": ["profile", "email", "twitter", "facebook", "github", "personId"], "/v3/company": ["url", "domain"], "/v3/job": ["url", "jobId"] };

function bodyParams(path) {
  const schema = spec.paths[path].post?.requestBody?.content?.["application/json"]?.schema ?? {};
  return Object.entries(schema.properties ?? {})
    .filter(([, property]) => ["string", "integer"].includes(property.type))
    .map(([name, property]) => ({ name, in: "body", required: schema.required?.includes(name) === true, schema: property }));
}

function specParams(path) {
  const item = spec.paths[path];
  const params = [...(item.parameters ?? []), ...(item.get?.parameters ?? [])];
  for (const param of params) assert.equal(param.$ref, undefined, `${path}: $ref params are not handled by this check`);
  return [...params.filter((param) => param.in === "query"), ...bodyParams(path)];
}


function isSection(param) {
  const values = param.schema.enum;
  return values !== undefined && [...values].sort().join() === "exclude,include" && param.schema.default === "exclude";
}

function isSwitch(param) {
  const values = param.schema.enum;
  return values !== undefined && [...values].sort().join() === "false,true" && param.schema.default === "false";
}

function sample(param) {
  const flag = `--${flagFor(param.name)}`;
  if (isSwitch(param)) return { args: [flag], sent: "true" };
  if (isSection(param)) return { args: [flag], sent: "include" };
  if (param.schema.enum) return { args: [flag, param.schema.enum[0]], sent: param.schema.enum[0] };
  if (param.schema.type === "integer") {
    const value = String(param.schema.minimum ?? 1);
    return { args: [flag, value], sent: value };
  }
  return { args: [flag, `${param.name}-value`], sent: `${param.name}-value` };
}

function commandFor(path) {
  return program.commands.find((command) => command.name() === commandName(path));
}

async function withApi(t) {
  const api = await startApi(() => ({ body: {} }));
  t.after(api.close);
  return { api, env: { ENRICHLAYER_API_KEY: "test-key", ENRICHLAYER_API_BASE_URL: api.url } };
}

test("flag names are the spec names in words joined by hyphens", () => {
  assert.deepEqual(
    ["maxAgeSeconds", "full_name", "workEmail", "q", "socialLink"].map(flagFor),
    ["max-age-seconds", "full-name", "work-email", "q", "social-link"],
  );
});

test("there is one command for every path of the v3 spec except the ones not offered, and no command for a path it does not have", () => {
  const paths = [...offeredPaths].sort();

  assert.deepEqual(commandDefs.map((def) => def.path).sort(), paths);
  assert.deepEqual(
    program.commands.map((command) => command.name()).filter((name) => !["auth", "mcp", "setup", "skill"].includes(name)).sort(),
    paths.map((path) => path.slice("/v3/".length).replaceAll("/", "-")).sort(),
  );
  assert.deepEqual(Object.keys(FEWEST_FLAGS).sort(), paths);
});

test("every command has a flag for each spec parameter and no other", () => {
  for (const path of offeredPaths) {
    const command = commandFor(path);
    const params = specParams(path);
    const flags = command.options.map((option) => option.long);

    assert.deepEqual(
      flags.filter((flag) => !COMMON_FLAGS.includes(flag)).sort(),
      params.map((param) => `--${flagFor(param.name)}`).sort(),
      `${path}: flags`,
    );
    assert.equal(new Set(flags).size, flags.length, `${path}: flag names repeat`);
    for (const param of params) {
      const option = command.options.find((candidate) => candidate.long === `--${flagFor(param.name)}`);
      assert.equal(option.isBoolean(), isSection(param) || isSwitch(param), `${path} ${param.name}: flag without a value`);
      if (param.schema.enum && !isSection(param) && !isSwitch(param)) assert.deepEqual(option.argChoices, param.schema.enum, `${path} ${param.name}: allowed values`);
    }
  }
});

test("a command without a parameter the spec requires is refused before any request, and the other flags are enough otherwise", async (t) => {
  const { api, env } = await withApi(t);

  for (const path of offeredPaths) {
    for (const param of specParams(path).filter((candidate) => candidate.required === true)) {
      const flag = `--${flagFor(param.name)}`;
      const at = FEWEST_FLAGS[path].indexOf(flag);
      const others = FEWEST_FLAGS[path].filter((_, index) => index !== at && index !== at + 1);

      const result = await runCli([commandName(path), ...others], { env });

      assert.deepEqual([result.code, result.stderr], [2, `error: required option '${flag} <value>' not specified\n`], `${path} ${param.name}`);
    }
  }
  assert.equal(api.requests.length, 0);
});

test("whole numbers outside the spec bounds are refused before any request, and the bounds pass", async (t) => {
  const { api, env } = await withApi(t);

  for (const path of offeredPaths) {
    for (const param of specParams(path).filter((candidate) => candidate.schema.type === "integer")) {
      const flag = `--${flagFor(param.name)}`;
      const base = [commandName(path), ...FEWEST_FLAGS[path]];
      const { minimum, maximum } = param.schema;

      for (const outside of [minimum === undefined ? undefined : minimum - 1, maximum === undefined ? undefined : maximum + 1]) {
        if (outside === undefined) continue;
        const result = await runCli([...base, flag, String(outside)], { env });
        assert.equal(result.code, 2, `${path} ${param.name}=${outside}: exit code`);
      }
      for (const bound of [minimum, maximum]) {
        if (bound === undefined) continue;
        const result = await runCli([...base, flag, String(bound), "--dry-run"], { env });
        assert.equal(result.code, 0, `${path} ${param.name}=${bound}: exit code`);
        const dryRun = JSON.parse(result.stdout);
        if (param.in === "body") assert.equal(dryRun.body[param.name], bound);
        else assert.equal(new URL(dryRun.url).searchParams.get(param.name), String(bound));
      }
    }
  }
  assert.equal(api.requests.length, 0);
});

test("a command sends every given parameter under its spec name, and nothing else", async (t) => {
  const { api, env } = await withApi(t);

  for (const path of offeredPaths) {
    const params = specParams(path);
    const oneOf = ONE_OF[path] ?? [undefined];
    const sentNames = new Set();

    for (const chosen of oneOf) {
      const given = params.filter((param) => !ONE_OF[path]?.includes(param.name) || param.name === chosen);
      const samples = given.map((param) => [param.name, sample(param)]);
      const result = await runCli([commandName(path), ...(spec.paths[path].post ? ["--body", BODY_FILE] : []), ...samples.flatMap(([, { args }]) => args)], { env });
      const request = api.requests.at(-1);

      assert.equal(result.code, 0, `${path}: exit code, stderr ${result.stderr}`);
      const isBodied = ([name]) => params.find((param) => param.name === name).in === "body";
      const bodied = samples.filter(isBodied);
      const queried = samples.filter((entry) => !isBodied(entry));
      assert.equal(request.method, spec.paths[path].post ? "POST" : "GET");
      assert.equal(request.path, path);
      assert.deepEqual(request.query, Object.fromEntries(queried.map(([name, { sent }]) => [name, sent])), `${path}: query`);
      if (spec.paths[path].post)
        assert.deepEqual(
          JSON.parse(request.body),
          { ...BODY, ...Object.fromEntries(bodied.map(([name, { sent }]) => [name, params.find((param) => param.name === name).schema.type === "integer" ? Number(sent) : sent])) },
          `${path}: body`,
        );
      for (const name of Object.keys(request.query)) sentNames.add(name);
      for (const [name] of bodied) sentNames.add(name);
    }
    assert.deepEqual([...sentNames].sort(), params.map((param) => param.name).sort(), `${path}: every parameter sent`);
  }
});

test("a command with the fewest flags sends only them", async (t) => {
  const { api, env } = await withApi(t);

  for (const [path, args] of Object.entries(FEWEST_FLAGS)) {
    await runCli([commandName(path), ...args], { env });

    const expected = {};
    for (let index = 0; index < args.length; index += 2) {
      const param = specParams(path).find((candidate) => `--${flagFor(candidate.name)}` === args[index]);
      if (param) expected[param.name] = args[index + 1];
    }
    assert.deepEqual(api.requests.at(-1).query, expected, `${path}: query`);
    if (spec.paths[path].post) assert.deepEqual(JSON.parse(api.requests.at(-1).body), BODY, `${path}: body`);
  }
});

test("a parameter type the CLI cannot parse stops building the commands", () => {
  assert.throws(() => optionFor("/v3/example", { name: "isActive", required: false, type: "boolean" }), {
    message: "/v3/example isActive: unsupported parameter type boolean",
  });
});
