import type { Command } from "commander";
import { VERSION } from "./config.js";
import { MCP_CLIENTS, MCP_SERVER_URL } from "./mcp-install.js";

function leaves(command: Command, path: string[] = []): { name: string; description: string }[] {
  return command.commands.flatMap((child) => {
    const name = [...path, child.name()];
    return child.commands.length > 0 ? leaves(child, name) : [{ name: name.join(" "), description: child.description() }];
  });
}

/** One row per command of the program, so that the skill cannot miss one. */
function commandRows(program: Command): string {
  return leaves(program)
    .map(({ name, description }) => `| \`${name}\` | ${description.split(/(?<=\.) /)[0].replaceAll("|", "\\|")} |`)
    .join("\n");
}

/** The agent skill, SKILL.md. A tool with rules of its own gets a section like "Company logos", before "All commands". */
export function skillText(program: Command): string {
  return `---
name: enrichlayer
description: >-
  Find company logos by domain or name (0 credits), and look up people, companies, job postings and work
  emails with the Enrich Layer CLI (enrichlayer-v3). Use when the user needs a company logo, a person or
  company profile, a job posting, a search for people or companies, a work email, or a check that an email
  address is deliverable.
metadata:
  version: "${VERSION}"
---

# Enrich Layer

Use the \`enrichlayer-v3\` command. A call prints JSON on stdout; an error prints one line on stderr that starts with \`error:\`.

## Check the version first

Compare \`enrichlayer-v3 --version\` with \`metadata.version\` above. If the command is missing or the two differ, ask the user before you install or update anything. After a yes, update both and read this file again. \`<path>\` is where this file is saved:

\`\`\`sh
npm install -g @enrichlayer/cli-v3@latest
enrichlayer-v3 skill get -o <path>
\`\`\`

Never overwrite this file with the short setup page at https://enrichlayer.com/SKILL.md.

## Sign in

1. Run \`enrichlayer-v3 setup --format json\`. It checks this machine only, with no network call. When \`credential.status\` is \`available\`, you are done.
2. If it is \`missing\`, run \`enrichlayer-v3 auth login\`. It opens a browser. Over SSH or without a screen, run \`enrichlayer-v3 auth login --no-browser\`, and show the user the link and the code it prints. It waits up to 10 minutes for the approval.
3. If it is \`unusable\`, do what \`credential.problem\` says.

Instead of signing in, the user can set \`ENRICHLAYER_API_KEY\`. A key takes precedence over the sign-in. Never print a key or ask the user to paste one into the chat.

No account yet? Sign up at https://dash.enrichlayer.com/sign-up, no credit card required.

## Company logos (0 credits)

\`\`\`sh
enrichlayer-v3 company-logo --q stripe.com
enrichlayer-v3 company-logo --q "Acme Corp"
\`\`\`

The answer is \`{data, creditCost, requestId}\`. \`data\` is a list of matches:

| Field | Value |
|---|---|
| \`companyName\` | the name of the company |
| \`logoUrl\` | the address of the logo image |
| \`domain\` | \`{resolved, original}\` |
| \`industry\`, \`employeeCount\`, \`location\` | facts to tell companies apart |
| \`linkedinUrl\` | the LinkedIn page; pass it to \`company --url\` for the full profile |

Every field except \`linkedinUrl\` can be null, also the two inside \`domain\`.

- There are up to 10 matches, ranked by headcount, so the first one can be the wrong company. Check that \`companyName\` and \`domain\` fit the query before you use a logo.
- If a domain gives an empty list or the wrong company, try again with the company name without the TLD: \`acme.io\` becomes \`--q acme\`.
- An empty list means "no match". It is not an error, and the exit code is 0.

## Credits: ask before you spend

- \`--allow-paid-refresh\` does a live lookup that costs more. Pass it only after the user agreed to the extra cost. The same goes for \`allowPaidRefresh\` in a line of \`--input\`.
- Before more than five paid calls, or a paid run with \`--input\` (one call per line), tell the user how many calls it takes and wait for a yes.
- Give a paid run with \`--input\` a limit: \`--max-credits <n>\` stops it before the next call once \`n\` credits are charged. The last call can go over \`n\`.
- A \`person-search\` costs no credits without \`enrich\`. With \`enrich\` in \`--body\` every enriched profile is paid, up to 25 in one call, and \`--max-credits\` is not available. Tell the user the largest number of profiles first (\`pageSize\`, 10 by default, for each page) and wait for a yes.
- Free calls, such as \`company-logo\`, \`company-posts\`, \`limits\` and \`credit-balance\`, need no yes.

## All commands

| Command | Use |
|---|---|
${commandRows(program)}

Run \`enrichlayer-v3 <command> --help\` for the flags. Some calls cost credits: \`creditCost\` in the answer is what the call cost, and \`credit-balance\` shows what is left. Add \`--dry-run\` to an API command to see the request without sending it.

## Errors

| Exit code | API status | What to do |
|---|---|---|
| 1 | other | Unexpected error. Read the message. |
| 2 | 400, 410 | Wrong flags or values. Fix them; the message says what is wrong. |
| 3 | 401 | The key or the sign-in was rejected. Run \`enrichlayer-v3 auth login\`. If a key is in use, it takes precedence: ask the user to replace or remove it. |
| 3 | 403 | Not enough credits, or the account cannot use this endpoint. Tell the user what the message says. Do not repeat the call. |
| 4 | 404 | Not found. Check the identifier or try another one. |
| 5 | 409 | No copy is as fresh as \`--max-age-seconds\` asks. Accept the older copy as the message says. \`--allow-paid-refresh\` does a live lookup that costs more: ask the user first. |
| 5 | 429 | Rate limit, or the free results of \`person-search\` are used up. Wait as long as the message says, then run again. |
| 5 | 503 and other 5xx | The API is unavailable. Try again in a few minutes. |
| 6 | no answer | The call may still be charged. Do not repeat it right away. |
| 7 | with \`--input\` | Some lines failed or were not tried. Read the summary on stderr. |
| 130 | none | Stopped with Ctrl-C. The call may still be charged. |

The CLI repeats a call by itself, at most twice, after a 429 with a wait of 30 seconds or less and after a 5xx that cost 0 credits. Do not add a retry loop of your own.

## MCP instead of the CLI

The hosted MCP server is ${MCP_SERVER_URL}. The user signs in to it through the browser. For logos, call its tool \`enrichlayer_company_logo_search\` with the parameter \`q\`; the rules above apply.

To add the server to a client, run \`enrichlayer-v3 mcp install <client>\`, where \`<client>\` is ${MCP_CLIENTS.map((client) => `\`${client}\``).join(", ")}.
`;
}
