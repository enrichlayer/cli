import { type CallV3, V3ApiError, V3InterruptedError, V3NetworkError, V3TimeoutError, type V3Params } from "./client.js";
import type { CommandDef } from "./commands.js";
import { describeFailure, EXIT_CODES, type FailureContext } from "./errors.js";
import { type V3Param, v3Params } from "./generated/v3-params.js";
import { expectedNumber, isSection, isSwitch } from "./program.js";

export interface InputLine {
  line: number;
  input: Record<string, string | number>;
}

export const MAX_PROBLEMS = 10;

function expected(param: V3Param): string {
  if (param.type === "integer") return expectedNumber(param);
  if (isSection(param)) return 'Expected "include" or true.';
  if (isSwitch(param)) return 'Expected true, false, "true" or "false".';
  return param.enum ? `Expected one of ${param.enum.join(", ")}.` : "Expected a string.";
}

function normalize(param: V3Param, value: unknown): string | number | undefined {
  if (param.type === "integer")
    return typeof value === "number" &&
      Number.isSafeInteger(value) &&
      (param.minimum === undefined || value >= param.minimum) &&
      (param.maximum === undefined || value <= param.maximum)
      ? value
      : undefined;
  if (value === true && isSection(param)) return "include";
  if (typeof value === "boolean" && isSwitch(param)) return String(value);
  if (typeof value !== "string") return undefined;
  return param.enum === undefined || param.enum.includes(value) ? value : undefined;
}

function check(def: CommandDef, object: Record<string, unknown>, defaults: V3Params): { input: Record<string, string | number>; problems: string[] } {
  const known = new Map<string, V3Param>(v3Params[def.path].map((param) => [param.name, param]));
  const input: Record<string, string | number> = {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(object)) {
    const param = known.get(key);
    const normal = param && normalize(param, value);
    if (normal !== undefined) input[key] = normal;
    else problems.push(param ? `"${key}": ${expected(param)}` : `"${key}" is not a parameter of ${def.path}.`);
  }
  if (problems.length > 0) return { input, problems };
  const merged = { ...defaults, ...input };
  for (const param of known.values()) if (param.required && merged[param.name] === undefined) problems.push(`"${param.name}" is missing.`);
  const mismatch = problems.length === 0 && def.checkParams?.(merged);
  return { input, problems: mismatch ? [mismatch] : problems };
}

/** Reads every line of the input and checks all of them, so that a mistake on line 900 is found before line 1 is sent. */
export function parseInput(text: string, def: CommandDef, defaults: V3Params): { lines: InputLine[]; problems: string[] } {
  const lines: InputLine[] = [];
  const problems: string[] = [];
  for (const [index, raw] of text.replace(/^\uFEFF/, "").split("\n").entries()) {
    if (raw.trim() === "") continue;
    const line = index + 1;
    let object: unknown;
    try {
      object = JSON.parse(raw);
    } catch (error) {
      problems.push(`line ${line}: not valid JSON (${(error as Error).message}).`);
      continue;
    }
    if (object === null || typeof object !== "object" || Array.isArray(object)) {
      problems.push(`line ${line}: expected a JSON object.`);
      continue;
    }
    const checked = check(def, object as Record<string, unknown>, defaults);
    problems.push(...checked.problems.map((problem) => `line ${line}: ${problem}`));
    if (checked.problems.length === 0) lines.push({ line, input: checked.input });
  }
  return { lines, problems };
}

export interface BatchRun {
  def: CommandDef;
  lines: InputLine[];
  defaults: V3Params;
  callV3: CallV3;
  context: FailureContext;
  signal: AbortSignal;
  maxCredits?: number;
  write: (line: string) => void;
}

export interface BatchResult {
  ok: number;
  failed: number;
  notTried: number;
  credits: number;
  stopped?: string;
  /** The run stopped on a refusal that surely charged nothing, so the line that was refused is to be run again. */
  refusedUncharged?: boolean;
  exitCode: number;
}

function answered(error: unknown): { creditCost: number | null; requestId: string | null } {
  return error instanceof V3ApiError || error instanceof V3InterruptedError
    ? { creditCost: error.creditCost, requestId: error.requestId }
    : { creditCost: null, requestId: null };
}

/** The call may have run to the end on the API side: no answer, or an answer that charged or does not say. */
function mayBeCharged(error: unknown): boolean {
  if (error instanceof V3ApiError) return error.creditCost !== 0;
  return error instanceof V3TimeoutError || error instanceof V3InterruptedError || error instanceof V3NetworkError;
}

/** One call after the other: the credits charged so far are known before each next call. */
export async function runBatch({ def, lines, defaults, callV3, context, signal, maxCredits, write }: BatchRun): Promise<BatchResult> {
  const result: BatchResult = { ok: 0, failed: 0, notTried: lines.length, credits: 0, exitCode: EXIT_CODES.ok };
  for (const { line, input } of lines) {
    if (signal.aborted) break;
    if (maxCredits !== undefined && result.credits >= maxCredits) {
      result.stopped = `--max-credits ${maxCredits} reached`;
      break;
    }
    result.notTried--;
    try {
      const answer = await callV3({ path: def.path, params: { ...defaults, ...input }, signal });
      result.ok++;
      result.credits += answer.creditCost ?? 0;
      write(JSON.stringify({ line, ok: true, input, data: answer.data, creditCost: answer.creditCost, requestId: answer.requestId }));
    } catch (error) {
      result.failed++;
      const sent = answered(error);
      result.credits += sent.creditCost ?? 0;
      const failure = signal.aborted
        ? { message: "Stopped waiting. The call may still be charged.", exitCode: EXIT_CODES.stopped }
        : describeFailure(error, context);
      const isCharged = signal.aborted || mayBeCharged(error);
      write(JSON.stringify({ line, ok: false, input, error: failure, ...sent, mayBeCharged: isCharged }));
      if (failure.exitCode === EXIT_CODES.key) {
        result.refusedUncharged = !isCharged;
        result.stopped = `the key, sign-in or account was refused at line ${line}`;
        result.exitCode = EXIT_CODES.key;
        break;
      }
      if (error instanceof V3ApiError && error.status === 429) {
        result.refusedUncharged = !isCharged;
        result.stopped = `rate limit reached at line ${line}`;
        result.exitCode = EXIT_CODES.notNow;
        break;
      }
    }
  }
  if (signal.aborted) {
    result.stopped = "stopped with Ctrl-C";
    result.exitCode = EXIT_CODES.stopped;
  } else if (result.exitCode === EXIT_CODES.ok && (result.failed > 0 || result.notTried > 0)) result.exitCode = EXIT_CODES.someFailed;
  return result;
}

export function summarize(result: BatchResult, total: number, skipped: number): string {
  const parts = [`${total} lines`];
  if (skipped > 0) parts.push(`${skipped} skipped`);
  parts.push(`${result.ok} ok`, `${result.failed} failed`);
  if (result.notTried > 0) parts.push(`${result.notTried} not tried`);
  const reached = total - result.notTried;
  // A refusal that charged nothing leaves its line undone: the hint stops before it, so that line runs again.
  const done = reached - (result.refusedUncharged ? 1 : 0);
  const resume = result.notTried > 0 || result.refusedUncharged ? ` Resume with --skip ${done}.` : "";
  return `batch: ${parts.join(", ")}; credits charged: ${result.credits}${result.stopped ? `; stopped: ${result.stopped}.` : "."}${resume}`;
}
