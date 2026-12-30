import { SIGN_IN_SOURCE } from "./auth/api-key.js";
import { NotSignedInError, resolveCredentials, SignInCredentials } from "./auth/sign-in.js";
import { VERSION } from "./config.js";
import type { McpClient } from "./mcp-install.js";

/** The folder where each client looks for the user's own skills. */
const SKILL_DIRS: Record<McpClient, string> = {
  "claude-code": "~/.claude/skills",
  codex: "~/.agents/skills",
  vscode: "~/.copilot/skills",
  cursor: "~/.cursor/skills",
};

export type CredentialState =
  | { status: "available"; source: string }
  | { status: "missing" }
  | { status: "unusable"; source: string; problem: string };

export interface SetupReport {
  version: string;
  credential: CredentialState;
  next: string[];
}

/** The credential the next call would use, checked on this machine only: a sign-in is not renewed. */
async function credentialState(flag: string | undefined): Promise<CredentialState> {
  let source = SIGN_IN_SOURCE;
  try {
    const credentials = await resolveCredentials({ flag });
    source = credentials.source;
    if (credentials instanceof SignInCredentials) await credentials.tokens();
    else await credentials.authorization();
    return { status: "available", source };
  } catch (error) {
    if (error instanceof NotSignedInError) return { status: "missing" };
    return { status: "unusable", source, problem: error instanceof Error ? error.message : String(error) };
  }
}

export async function checkSetup({ apiKey, client }: { apiKey?: string; client?: McpClient }): Promise<SetupReport> {
  const credential = await credentialState(apiKey);
  // A key that cannot be used takes precedence over a sign-in, so signing in does not help there.
  const needsSignIn = credential.status === "missing" || (credential.status === "unusable" && credential.source === SIGN_IN_SOURCE);
  const saveSkill = `enrichlayer-v3 skill get -o ${client ? SKILL_DIRS[client] : "<skills dir>"}/enrichlayer/SKILL.md`;
  return { version: VERSION, credential, next: [...(needsSignIn ? ["enrichlayer-v3 auth login"] : []), saveSkill] };
}

function credentialLine(credential: CredentialState): string {
  if (credential.status === "available") return `Credential: ${credential.source} (not checked with the API)`;
  if (credential.status === "missing") return "Credential: none. Sign in, or set ENRICHLAYER_API_KEY.";
  return `Credential: ${credential.source}, not usable. ${credential.problem}`;
}

export function setupLines({ version, credential, next }: SetupReport): string[] {
  return [`enrichlayer-v3 ${version}`, credentialLine(credential), "Next:", ...next.map((command) => `  ${command}`)];
}
