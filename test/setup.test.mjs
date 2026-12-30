import { runCli, startApi, tempDir } from "./helpers.mjs";
import { startIssuer } from "./fake-issuer.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { saveKeyFile } from "../build/auth/key-file.js";
import { CredentialStore } from "../build/auth/token-store.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const LOGIN = "enrichlayer-v3 auth login";
const SAVE_SKILL = "enrichlayer-v3 skill get -o <skills dir>/enrichlayer/SKILL.md";
const FLAG_KEY = "sk-secret-flag";
const ENV_KEY = "sk-secret-env";
const FILE_KEY = "sk-secret-file";

/** A config folder that can hold a key file and a sign-in, and a run of setup that sees it. */
async function setupIn(t) {
  const issuer = await startIssuer(t);
  const api = await startApi(() => ({ body: {} }));
  t.after(api.close);
  const xdg = tempDir(t);
  const folder = join(xdg, "enrichlayer-v3");
  const keyFile = join(folder, "credentials.json");
  const tokens = issuer.tokens(-1_000);
  const secrets = [FLAG_KEY, ENV_KEY, FILE_KEY, tokens.accessToken, tokens.refreshToken];
  return {
    keyFile,
    sessionFile: join(folder, "session.json"),
    saveKey: () => saveKeyFile(keyFile, FILE_KEY),
    signIn: () => new CredentialStore(folder).write(tokens),
    async setup(args = [], env = {}) {
      const result = await runCli(["setup", ...args], { xdg, env: { ENRICHLAYER_AUTH_URL: issuer.url, ENRICHLAYER_API_BASE_URL: api.url, ...env } });
      for (const secret of secrets) assert.ok(!(result.stdout + result.stderr).includes(secret), `a secret was printed: ${result.stdout}${result.stderr}`);
      assert.equal(api.requests.length, 0);
      assert.equal(issuer.state.requests.length, 0);
      return result;
    },
  };
}

const json = async (run) => {
  const { code, stdout, stderr } = await run;
  assert.equal(stderr, "");
  return { code, report: JSON.parse(stdout) };
};

test("without a credential setup exits with 3 and says to sign in, then to save the skill", async (t) => {
  const { setup } = await setupIn(t);

  assert.deepEqual(await json(setup(["--format", "json"])), { code: 3, report: { version, credential: { status: "missing" }, next: [LOGIN, SAVE_SKILL] } });
  const { code, stdout } = await setup();
  assert.deepEqual([code, stdout], [3, `enrichlayer-v3 ${version}\nCredential: none. Sign in, or set ENRICHLAYER_API_KEY.\nNext:\n  ${LOGIN}\n  ${SAVE_SKILL}\n`]);
});

test("setup names the credential a call would use: the flag, the variable, the key file, then the sign-in", async (t) => {
  const { keyFile, saveKey, signIn, setup } = await setupIn(t);
  const available = (source) => ({ code: 0, report: { version, credential: { status: "available", source }, next: [SAVE_SKILL] } });
  const env = { ENRICHLAYER_API_KEY: ENV_KEY };

  // An access token that has expired is renewed by the next call, not by setup.
  await signIn();
  assert.deepEqual(await json(setup(["--format", "json"])), available("the stored sign-in"));
  saveKey();
  assert.deepEqual(await json(setup(["--format", "json"])), available(`the key file ${keyFile}`));
  assert.deepEqual(await json(setup(["--format", "json"], env)), available("ENRICHLAYER_API_KEY"));
  assert.deepEqual(await json(setup(["--format", "json", "--api-key", FLAG_KEY], env)), available("--api-key"));

  const { code, stdout } = await setup([], env);
  assert.deepEqual([code, stdout], [0, `enrichlayer-v3 ${version}\nCredential: ENRICHLAYER_API_KEY (not checked with the API)\nNext:\n  ${SAVE_SKILL}\n`]);
});

test("a key that cannot be used is reported with its fix, and signing in is not suggested", async (t) => {
  const { keyFile, saveKey, setup } = await setupIn(t);
  saveKey();
  chmodSync(keyFile, 0o644);

  const file = await json(setup(["--format", "json"]));
  const variable = await json(setup(["--format", "json"], { ENRICHLAYER_API_KEY: `${ENV_KEY} x` }));

  assert.equal(file.code, 3);
  assert.equal(file.report.credential.status, "unusable");
  assert.match(file.report.credential.problem, /can be read by other users \(mode 0644\)\. Run chmod 600 /);
  assert.deepEqual(file.report.next, [SAVE_SKILL]);
  assert.deepEqual([variable.code, variable.report.credential.source, variable.report.credential.status], [3, "ENRICHLAYER_API_KEY", "unusable"]);
});

test("a sign-in that cannot be used is reported, and the next step is to sign in", async (t) => {
  const { sessionFile, signIn, setup } = await setupIn(t);
  await signIn();
  chmodSync(sessionFile, 0o644);

  const { code, report } = await json(setup(["--format", "json"]));

  assert.deepEqual([code, report.credential.status, report.credential.source, report.next], [3, "unusable", "the stored sign-in", [LOGIN, SAVE_SKILL]]);
});

test("--client puts the skills folder of the agent in the next step, and an unknown agent is refused", async (t) => {
  const { setup } = await setupIn(t);
  const folders = { "claude-code": "~/.claude/skills", codex: "~/.agents/skills", vscode: "~/.copilot/skills", cursor: "~/.cursor/skills" };

  for (const [client, folder] of Object.entries(folders)) {
    const { stdout } = await setup(["--client", client]);
    assert.ok(stdout.endsWith(`  enrichlayer-v3 skill get -o ${folder}/enrichlayer/SKILL.md\n`), stdout);
  }
  const { code, stderr } = await setup(["--client", "notepad"]);
  assert.equal(code, 2);
  assert.match(stderr, /Allowed choices are claude-code, codex, vscode, cursor/);
});
