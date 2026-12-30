import { Argument, Command, InvalidArgumentError, Option } from "commander";
import { type CommandDef, commandDefs } from "./commands.js";
import { VERSION } from "./config.js";
import { type V3Param, type V3Path, v3Params } from "./generated/v3-params.js";
import { MCP_CLIENTS, type McpClient } from "./mcp-install.js";
import { FORMATS, type Format } from "./output.js";
import { skillText } from "./skill.js";

export interface CommandRun {
  def: CommandDef;
  params: Record<string, string | number>;
  apiKey?: string;
  dryRun: boolean;
  format?: Format;
  fields?: string[];
  input?: string;
  body?: string;
  maxCredits?: number;
  skip?: number;
}

const DESCRIPTION =
  "Enrich Layer v3 API from the command line. Each command prints {data, creditCost, requestId} as JSON by default; --format picks table, csv, yaml or jsonl.";

const FIELDS_HELP =
  "Fields for table and csv, comma-separated, with dots for nested fields, for example fullName,location.city. Lists of objects are shown only when named here.";

function parseFields(value: string): string[] {
  const fields = value.split(",").map((field) => field.trim());
  if (fields.some((field) => !/^[^.]+(\.[^.]+)*$/.test(field)))
    throw new InvalidArgumentError("Expected comma-separated field paths, for example fullName,location.city.");
  return fields;
}

const EXIT_CODES_HELP =
  "Exit codes: 0 done, 1 unexpected error, 2 wrong flags or values, 3 API key, sign-in or account, 4 not found, 5 not now, try again later, 6 no answer, the call may still be charged, 7 a batch with failed or untried lines, 130 stopped with Ctrl-C.";

const INPUT_HELP =
  "Run the command once for every line of this file, or of stdin when the file is -. Each line is a JSON object of API parameters, for example {\"profile\": \"williamhgates\"}; flags given on the command are the defaults for every line. Prints one JSON line per input line.";

const BODY_HELP =
  "The request as JSON: a file, or - for stdin. It needs filters, an object; exclude, pageSize, nextToken and enrich are optional, for example {\"filters\": {\"location\": {\"countryCode\": [\"GH\"]}}, \"pageSize\": 5}. The API checks the rest and answers a mistake with a 400 that names the field, free of charge.";

export function flagFor(name: string): string {
  return name
    .replace(/_/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
}

export function commandName(path: string): string {
  return path.replace(/^\/v3\//, "").replaceAll("/", "-");
}

export function isBatchable(def: CommandDef): boolean {
  return !def.body && v3Params[def.path].length > 0;
}

export function splitAssignments(args: string[]): string[] {
  return args.flatMap((arg) => {
    const at = arg.indexOf("=");
    return arg.startsWith("--") && at > 2 ? [arg.slice(0, at), arg.slice(at + 1)] : [arg];
  });
}

function list(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items.join("");
}

/** The refusal for flags a command had under another name, taken from the arguments as they were typed, before any parsing. */
export function renamedFlagsProblem(args: string[]): string | null {
  const [command, ...rest] = args;
  const def = commandDefs.find((candidate) => commandName(candidate.path) === command);
  const end = rest.indexOf("--");
  const given = new Set(end === -1 ? rest : rest.slice(0, end));
  const renamed = Object.entries(def?.renamedParams ?? {})
    .map(([was, now]) => [`--${flagFor(was)}`, `--${flagFor(now)}`])
    .filter(([was]) => given.has(was));
  if (renamed.length === 0) return null;
  const flags = renamed.map(([was]) => was);
  const renames = renamed.map(([was, now]) => `${was} is now ${now}`);
  return `${list(flags)} ${flags.length === 1 ? "is not a flag" : "are not flags"} of ${command}; ${list(renames)}. Nothing was looked up or charged.`;
}

export function isSection(param: V3Param): boolean {
  return param.enum !== undefined && [...param.enum].sort().join() === "exclude,include" && param.default === "exclude";
}

/** A parameter that is "true" or "false" and off by default: a flag without a value turns it on. */
export function isSwitch(param: V3Param): boolean {
  return param.enum !== undefined && [...param.enum].sort().join() === "false,true" && param.default === "false";
}

export function expectedNumber({ minimum, maximum }: V3Param): string {
  if (minimum !== undefined && maximum !== undefined) return `Expected a whole number from ${minimum} to ${maximum}.`;
  if (minimum !== undefined) return `Expected a whole number of ${minimum} or more.`;
  if (maximum !== undefined) return `Expected a whole number of ${maximum} or less.`;
  return "Expected a whole number.";
}

function integerParser(param: V3Param): (value: string) => number {
  return (value) => {
    const number = Number(value);
    const isInRange =
      /^-?\d+$/.test(value) &&
      Number.isSafeInteger(number) &&
      (param.minimum === undefined || number >= param.minimum) &&
      (param.maximum === undefined || number <= param.maximum);
    if (!isInRange) throw new InvalidArgumentError(expectedNumber(param));
    return number;
  };
}

export function optionFor(path: string, param: V3Param): Option {
  const flag = `--${flagFor(param.name)}`;
  if (isSection(param) || isSwitch(param)) return new Option(flag, param.description);
  const description = param.default === undefined ? param.description : `${param.description} (API default: ${param.default})`;
  const option = new Option(`${flag} <value>`, description);
  if (param.enum) return option.choices(param.enum);
  if (param.type === "integer") return option.argParser(integerParser(param));
  if (param.type === "string") return option;
  throw new Error(`${path} ${param.name}: unsupported parameter type ${param.type}`);
}

/** The refusal for a required flag that is missing, worded as commander words it. */
export function requiredProblem(path: V3Path, params: Record<string, unknown>): string | null {
  const missing = v3Params[path].find((param) => param.required && params[param.name] === undefined);
  return missing ? `required option '--${flagFor(missing.name)} <value>' not specified` : null;
}

function wholeNumber(minimum: number): (value: string) => number {
  return integerParser({ name: "", required: false, type: "integer", minimum });
}

export type AuthAction = "save" | "status" | "remove" | "login" | "logout";

export interface AuthOptions {
  noBrowser?: boolean;
}

export interface McpInstallRun {
  client?: McpClient;
  dryRun: boolean;
  force: boolean;
}

export interface SkillGetRun {
  text: string;
  output?: string;
}

export interface SetupRun {
  client?: McpClient;
  apiKey?: string;
  json: boolean;
}

export interface Handlers {
  run: (run: CommandRun) => Promise<void>;
  auth: (action: AuthAction, options?: AuthOptions) => Promise<void>;
  mcpInstall: (run: McpInstallRun) => void;
  skillGet: (run: SkillGetRun) => void;
  skillVersion: () => void;
  setup: (run: SetupRun) => Promise<void>;
}

export function buildProgram({ run: onRun, auth: onAuth, mcpInstall: onMcpInstall, skillGet: onSkillGet, skillVersion: onSkillVersion, setup: onSetup }: Handlers): Command {
  const program = new Command("enrichlayer-v3")
    .description(DESCRIPTION)
    .version(VERSION)
    .addHelpText("after", `\n${EXIT_CODES_HELP}`)
    .exitOverride();

  for (const def of commandDefs) {
    const command = program
      .command(commandName(def.path))
      .summary(def.description.split(/(?<=\.) /)[0])
      .description(def.description);
    const params = new Map<string, V3Param>();
    for (const param of v3Params[def.path]) {
      const option = optionFor(def.path, param);
      params.set(option.attributeName(), param);
      command.addOption(option);
    }
    if (def.body) command.addOption(new Option("--body <file>", BODY_HELP));
    command
      .addOption(new Option("--format <name>", "Output format: json (default), table, csv, yaml or jsonl.").choices(FORMATS))
      .addOption(new Option("--fields <paths>", FIELDS_HELP).argParser(parseFields))
      .option("--api-key <key>", "API key; without it, ENRICHLAYER_API_KEY or the key file is used")
      .option("--dry-run", "Print the request instead of sending it; nothing is charged")
      .addOption(new Option("--input <file>", INPUT_HELP).hideHelp(!isBatchable(def)))
      .addOption(new Option("--max-credits <n>", "With --input: stop before the next call once this many credits have been charged. The last call can go over it.").argParser(wholeNumber(1)).hideHelp(!isBatchable(def)))
      .addOption(new Option("--skip <n>", "With --input: skip the first n lines of the input, to resume after a stop. n is the number the summary of the stopped run gives.").argParser(wholeNumber(0)).hideHelp(!isBatchable(def)))
      .action(async (options: Record<string, unknown>) => {
        const given: Record<string, string | number> = {};
        for (const [attribute, param] of params) {
          const value = options[attribute];
          if (value !== undefined) given[param.name] = value === true ? (isSwitch(param) ? "true" : "include") : (value as string | number);
        }
        const input = options.input as string | undefined;
        const problem = input === undefined ? requiredProblem(def.path, given) : null;
        if (problem) command.error(`error: ${problem}`);
        await onRun({
          def,
          params: given,
          apiKey: options.apiKey as string | undefined,
          dryRun: options.dryRun === true,
          format: options.format as Format | undefined,
          fields: options.fields as string[] | undefined,
          input,
          body: options.body as string | undefined,
          maxCredits: options.maxCredits as number | undefined,
          skip: options.skip as number | undefined,
        });
      });
  }

  const auth = program.command("auth").description("Save, check or remove the API key in the key file, or sign in with an Enrich Layer account.");
  auth.command("save").description("Save the API key from stdin to the key file.").action(() => onAuth("save"));
  auth.command("status").description("Show which API key or sign-in is in use and where the key file is.").action(() => onAuth("status"));
  auth.command("remove").description("Remove the key file.").action(() => onAuth("remove"));
  auth
    .command("login")
    .description(
      "Sign in with an Enrich Layer account at auth.enrichlayer.com. Opens a browser when this machine has a screen; over SSH, in CI or with --no-browser it shows a link and a code to enter on any device. Waits up to 10 minutes for the approval. A given or saved API key still takes precedence over the sign-in.",
    )
    .option("--no-browser", "Show a link and a code instead of opening a browser")
    .action((options: { browser: boolean }) => onAuth("login", { noBrowser: options.browser === false }));
  auth.command("logout").description("Revoke the stored sign-in and delete it from this machine, even when the revocation fails.").action(() => onAuth("logout"));

  const mcp = program.command("mcp").description("Connect the hosted Enrich Layer v3 MCP server to an MCP client.");
  mcp
    .command("install")
    .description(
      "Add the hosted Enrich Layer v3 MCP server to an MCP client. Claude Code, Codex and VS Code are asked to add it with their own command; for Cursor the entry is written to ~/.cursor/mcp.json. No API key is read or written: the client signs in through the browser. Without a client it lists the clients.",
    )
    .addArgument(new Argument("[client]", "The client to add the server to.").choices(MCP_CLIENTS))
    .option("--dry-run", "Print what would be run or written; nothing is run and nothing is written")
    .option("--force", "For Cursor: replace an enrichlayer entry that differs")
    .action((client: McpClient | undefined, options: { dryRun?: boolean; force?: boolean }) =>
      onMcpInstall({ client, dryRun: options.dryRun === true, force: options.force === true }),
    );

  program
    .command("setup")
    .description(
      "Check whether an API key or a sign-in is available and show the next step. It checks this machine only and makes no network call, so it does not tell whether the API accepts the key. Exits with 3 when there is nothing to use. The key itself is not printed.",
    )
    .addOption(new Option("--client <agent>", "The agent to set up, to show its skills folder in the next step.").choices(MCP_CLIENTS))
    .addOption(new Option("--format <name>", "Output format: text (default) or json.").choices(["text", "json"]))
    .option("--api-key <key>", "API key; without it, ENRICHLAYER_API_KEY, the key file or the sign-in is checked")
    .action((options: { client?: McpClient; format?: string; apiKey?: string }) => onSetup({ client: options.client, apiKey: options.apiKey, json: options.format === "json" }));

  const skill = program.command("skill").description("Get the skill file (SKILL.md) that teaches an agent to use this CLI.");
  skill
    .command("get")
    .description("Print the agent skill (SKILL.md), or write it to a file with --output. A file that is already there is replaced.")
    .option("-o, --output <path>", "Write the skill to this file and create its folders")
    .action((options: { output?: string }) => onSkillGet({ text: skillText(program), output: options.output }));
  skill.command("version").description("Print the version of the skill, which is the version of the CLI.").action(() => onSkillVersion());
  return program;
}
