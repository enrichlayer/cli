import { runCli, tempDir } from "./helpers.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT_CODES } from "../build/errors.js";
import { buildProgram } from "../build/program.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

function commandNames(command, path = []) {
  return command.commands.flatMap((child) => {
    const name = [...path, child.name()];
    return child.commands.length > 0 ? commandNames(child, name) : [name.join(" ")];
  });
}

test("skill get prints a SKILL.md with the version of the CLI, and needs no key", async () => {
  const { code, stdout, stderr } = await runCli(["skill", "get"]);

  assert.deepEqual([code, stderr], [0, ""]);
  assert.match(stdout, /^---\nname: enrichlayer\ndescription: >-\n( {2}\S.*\n)+metadata:\n {2}version: "[^"]+"\n---\n/);
  assert.equal(/^ {2}version: "(.+)"$/m.exec(stdout)[1], version);
});

test("skill get -o creates the folders, replaces an older file and prints one line", async (t) => {
  const file = join(tempDir(t), "skills", "enrichlayer", "SKILL.md");
  const { stdout: text } = await runCli(["skill", "get"]);

  for (const flag of ["-o", "--output"]) {
    const { code, stdout, stderr } = await runCli(["skill", "get", flag, file]);

    assert.deepEqual([code, stdout, stderr], [0, `Wrote the Enrich Layer skill ${version} to ${file}.\n`, ""]);
    assert.equal(readFileSync(file, "utf8"), text);
    writeFileSync(file, "an older skill");
  }
});

test("skill get -o exits with 1 when the file cannot be written", async (t) => {
  const folder = tempDir(t);

  const { code, stdout, stderr } = await runCli(["skill", "get", "-o", folder]);

  assert.deepEqual([code, stdout, stderr], [1, "", `error: Could not write the skill to ${folder} (EISDIR).\n`]);
});

test("skill version prints the version the skill carries", async () => {
  const { code, stdout } = await runCli(["skill", "version"]);

  assert.deepEqual([code, stdout], [0, `${version}\n`]);
});

test("the skill lists every command of the CLI and every exit code of a failure", async () => {
  const noop = () => {};
  const names = commandNames(buildProgram({ run: noop, auth: noop, mcpInstall: noop, skillGet: noop, skillVersion: noop, setup: noop }));
  const { stdout } = await runCli(["skill", "get"]);

  assert.ok(names.includes("company-logo") && names.includes("auth login") && names.includes("skill get"));
  for (const name of names) assert.match(stdout, new RegExp(`^\\| \`${name}\` \\| \\S.* \\|$`, "m"), name);
  for (const code of Object.values(EXIT_CODES).filter((value) => value !== 0)) assert.match(stdout, new RegExp(`^\\| ${code} \\|`, "m"), `exit code ${code}`);
});

test("every command the skill names exists", async () => {
  const { stdout } = await runCli(["skill", "get"]);
  const names = new Set([...stdout.matchAll(/enrichlayer-v3 ((?:[a-z][a-z-]*)(?: (?:get|version|login|install))?)/g)].map(([, name]) => name));

  assert.ok(names.size >= 5, [...names].join());
  for (const name of names) {
    const { code, stderr } = await runCli([...name.split(" "), "--help"]);
    assert.equal(code, 0, `${name}: ${stderr}`);
  }
});

test("the skill has no em or en dash", async () => {
  const { stdout } = await runCli(["skill", "get"]);

  assert.doesNotMatch(stdout, /[–—]/);
});
