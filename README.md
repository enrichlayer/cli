# Enrich Layer v3 CLI

Command-line client for the Enrich Layer v3 API: person and company profiles, people search, company search and logos, job postings, work email search, email validation and the credit balance. It is a separate tool from the v2 CLI (`el`).

## Install

It needs Node.js 20.3 or newer. Run it without installing:

```sh
npx @enrichlayer/cli-v3 --help
```

or install the `enrichlayer-v3` command:

```sh
npm install -g @enrichlayer/cli-v3
enrichlayer-v3 --help
```

## API key

Create an API key at https://enrichlayer.com/dashboard, or sign in with your account instead (see [Signing in](#signing-in)). The CLI takes the credential from, in this order:

1. `--api-key <key>` on the command;
2. the `ENRICHLAYER_API_KEY` environment variable, when it is not empty;
3. the key file saved with `enrichlayer-v3 auth save` (see [Saving the key](#saving-the-key));
4. the sign-in stored by `enrichlayer-v3 auth login`.

A given or saved key always wins over the sign-in, and a call with a key works exactly as it does without a sign-in.

```sh
export ENRICHLAYER_API_KEY=<your key>
```

A key on the command line stays in the shell history and is visible in the list of processes, so prefer the variable or the key file.

## Commands

| Command | Endpoint | Flags |
|---|---|---|
| `person` | `GET /v3/person` | exactly one of `--profile`, `--email`, `--twitter`, `--facebook`, `--github`, `--person-id`; sections `--social-link`, `--phone-number`, `--personal-email`, `--work-email`, `--career-insight`, `--developer-profile`, `--activities`; `--max-age-seconds`, `--allow-paid-refresh` |
| `person-search` | `POST /v3/person/search` | `--body` (required: a JSON file, or `-` for stdin); `--page-size` (0–100), `--next-token` |
| `company` | `GET /v3/company` | exactly one of `--url`, `--domain`; sections `--funding`, `--exits`, `--acquisitions`, `--extra`, `--activities`; `--max-age-seconds`, `--allow-paid-refresh` |
| `company-posts` | `GET /v3/company/posts` | `--url` (required); `--page` (from 1), `--page-size` (1–100) |
| `company-search` | `GET /v3/company/search` | `--q` (required) |
| `company-logo` | `GET /v3/company/logo` | `--q` (required) |
| `job` | `GET /v3/job` | exactly one of `--url`, `--job-id` |
| `email-prospect` | `GET /v3/email/prospect` | `--full-name`, or `--first-name` and/or `--last-name`, together with `--domain`; `--limit` (1–10) |
| `email-validate` | `GET /v3/email/validate` | `--email` (required) |
| `credit-balance` | `GET /v3/credit-balance` | none |
| `limits` | `GET /v3/limits` | none |

Every flag is the API parameter in words joined by hyphens: `maxAgeSeconds` is `--max-age-seconds`, `full_name` is `--full-name`. A section flag takes no value: `--work-email` sends `workEmail=include`, and without it the API leaves the section out. `--allow-paid-refresh` takes no value either: it sends `allowPaidRefresh=true`. `enrichlayer-v3 <command> --help` describes every flag.

The commands and flags follow v3 API 0.12.0.

`--allow-paid-refresh` of `person` and `company` allows a live lookup that costs more, when `--max-age-seconds` asks for fresher data than the copy we keep; see [Long calls](#long-calls).

v3 API 0.12.0 added two things. `job` looks up one job posting by its LinkedIn URL or by the `jobId` of an earlier answer; a posting that has closed is still returned, with `status` `closed`, and a job that is not found is a free 404. `company` takes `--allow-paid-refresh`, with the same rule as `person`.

v3 API 0.8.0 added two things. `company --domain` looks a company up by its website domain in place of `--url`; a domain no company is known for is a free 404. `limits` prints the rate limits of the account, how much of each is left and the credit balance; the call is free and does not count against any limit.

v3 API 0.7.0 added `credit-balance`, which prints the credits the account has left, from top-ups and from its subscription, in `creditBalance`. The call is free. The balance can lag behind the latest calls by a few seconds to a few minutes, because credits are deducted in batches.

v3 API 0.6.0 added `person-search` and the `--person-id` flag of `person`; see [Person search](#person-search).

v3 API 0.4.0 added the archive of posts of a company page: `company-posts` pages through it, newest first with undated posts last. Each page is free and comes from Enrich Layer's store without a live lookup, so the command has no `--max-age-seconds`; exit code 4 means the store does not know the company page, and `company` may still find such a company. `company --activities` returns the first 10 posts of the archive.

v3 API 0.3.0 renamed two `company` sections: `--funding-data` is now `--funding` and `--exit-data` is now `--exits`. A command with an old name stops with exit code 2 before any request and names the new flag. The fields of the answer were renamed in the same version, for example `experience.work` is now the list `experience`, and `--fields` paths written for the old names give empty columns.

```sh
enrichlayer-v3 person --profile williamhgates --work-email
echo '{"filters":{"location":{"countryCode":["GH"]}},"pageSize":5}' | enrichlayer-v3 person-search --body -
enrichlayer-v3 company --url https://www.linkedin.com/company/microsoft --funding
enrichlayer-v3 company-posts --url https://www.linkedin.com/company/microsoft --page-size 10
enrichlayer-v3 company-search --q microsoft
enrichlayer-v3 job --url https://www.linkedin.com/jobs/view/4485755529
enrichlayer-v3 email-prospect --full-name "Satya Nadella" --domain microsoft.com
enrichlayer-v3 email-validate --email jane@example.com
enrichlayer-v3 company --domain microsoft.com
enrichlayer-v3 credit-balance
enrichlayer-v3 limits
```

## Output

A successful call prints `{data, creditCost, requestId}`: `data` is the full v3 answer, `creditCost` the credits charged for the call, and `requestId` the id to quote to support. An error prints one line to stderr that starts with `error:`, with the credits charged and the request id when the API answered; stdout stays empty.

`--format` picks how the answer is printed:

| Format | What stdout gets |
|---|---|
| `json` (default) | the whole answer with `creditCost` and `requestId`; indented in a terminal, one line when the output goes to another program or to a file |
| `jsonl` | the same, always on one line, so `>> calls.jsonl` collects calls in one file |
| `yaml` | the same, as YAML |
| `table` | the answer as a table |
| `csv` | the answer as CSV (RFC 4180, with CR LF between records) |

```sh
enrichlayer-v3 company-search --q microsoft --format table
enrichlayer-v3 person --profile williamhgates --format yaml
enrichlayer-v3 person --profile williamhgates --format jsonl >> people.jsonl
enrichlayer-v3 person --profile williamhgates --format csv --fields fullName,headline,location.city,experience.title
```

### Tables and CSV

- A list answer (`company-search`, `company-logo`) has a row per match, work email candidates (`email-prospect`) have a row each with the name repeated, posts (`company-posts`) have a row each with `page`, `pageSize` and `total` repeated, people (`person-search`) have a row each with `totalCount`, `totalCountRelation` and `nextToken` repeated, and any other answer is one row. A table of one row lists one field per line.
- Nested objects become dotted columns such as `location.city`. A list of plain values stays in one cell as JSON, such as `["a","b"]`.
- Lists of objects, such as `experience` or `education`, are left out, and a line on stderr names them with their sizes. `--fields` shows them: each item gets its number in the path, as in `experience.0.title`, and a path through a list without a number, such as `experience.title`, takes the field from every item.
- `--fields` takes paths separated by commas and picks the columns in that order. A field the answer does not have gives an empty column. `--fields` works only with `table` and `csv`; `json`, `yaml` and `jsonl` always print the whole answer.
- The credits charged and the request id go to stderr as `credits charged: 1, request id: …`, so stdout holds only the table or the CSV. For `person-search` the line also has the free results left.
- In CSV, a text value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is written with an apostrophe in front, so that a spreadsheet does not run it as a formula: `+1 425 555 0100` is written as `'+1 425 555 0100`.
- Control characters in the answer, which could act on a terminal, are replaced with the replacement character (U+FFFD) in tables and CSV. Tables also turn line breaks into spaces.

## Person search

`person-search` searches people by filters and prints a page of teasers: `personId`, `firstName`, `lastNameMasked` (the last name with letters hidden, like `D***e`), `location` and `currentRoles`. The request is a JSON object, read from the file given to `--body`, or from stdin with `--body -`. It needs `filters`, an object with at least one field; `exclude`, `pageSize`, `nextToken` and `enrich` are optional. The API checks everything inside the body, and answers a mistake with a 400 that names the field (exit code 2, no charge).

```sh
cat > search.json <<'JSON'
{"filters": {"currentRole": {"title": "head of talent", "company": {"domain": ["example.com"]}}}, "pageSize": 5}
JSON
enrichlayer-v3 person-search --body search.json
echo '{"filters":{"location":{"countryCode":["GH"]}}}' | enrichlayer-v3 person-search --body - --page-size 0
enrichlayer-v3 person-search --body search.json --format table --fields personId,firstName,lastNameMasked,location.city,currentRoles.0.title,currentRoles.0.company.name
```

### What a call costs

A search without `enrich` costs no credits. Each person it returns uses one of the free results of the plan, and when they run out the API answers 429 and the CLI exits with 5 and says when they reset; it does not repeat that call. The answer carries `freeResults` next to `creditCost`: `limit`, `remaining` and `resetSeconds`, from the headers of the API. `--page-size 0` returns only `totalCount`, the number of people who match, and uses one free result. Ask for few people: the default page is 10.

`enrich` in the body returns full profiles in the results, with the same section flags as `person` (`socialLink`, `phoneNumber`, `personalEmail`, `workEmail`, `careerInsight`, `developerProfile`). Each enriched person is charged like a `person` call with the same flags, a page can have at most 25, and the balance must cover the whole page. The CLI does not ask before it sends such a body: look at it with `--dry-run` first.

### Paging

When there is a next page the answer has `nextToken`. Send the same body again with that token; the file stays as it is:

```sh
enrichlayer-v3 person-search --body search.json --next-token "$TOKEN"
```

`--page-size` and `--next-token` replace the same keys of the body, and `--page-size` may change between pages. A change to `filters`, `exclude` or `enrich` between pages ends the search: the API answers 410, and the CLI exits with 2 and asks to run again without `--next-token`. The last page has no `nextToken`, and without `enrich` a search pages through at most 10,000 people.

A teaser is not a profile. To get the profile of a person, pass the `personId` to `person`; it is charged like any `person` call:

```sh
enrichlayer-v3 person --person-id "$PERSON_ID"
```

`--input`, `--max-credits` and `--skip` are not available for `person-search`; they stop with exit code 2.

## Batch input

`--input <file>` runs a command once for every line of a file; `--input -` reads the lines from stdin. It works with every command except `person-search`, `credit-balance` and `limits`, which stop with exit code 2. Every line is one JSON object, with the API parameter names as keys, as the flags are written without the hyphens (`profile`, `workEmail`, `maxAgeSeconds`, `full_name`). A section takes `"include"` or `true`. `allowPaidRefresh` takes `true` or `false`, with or without quotes; `false` turns it off for a line when the command has `--allow-paid-refresh`.

```jsonl
{"profile": "williamhgates"}
{"profile": "https://www.linkedin.com/in/satyanadella/", "workEmail": "include"}
{"email": "jane@example.com"}
```

Flags given on the command are the defaults of every line, and a value in a line wins: `person --input input.jsonl --work-email` asks for the work email on every line. A command that requires a flag, such as `company --url`, takes the required parameter from the lines instead. Blank lines are skipped. `--format` and `--fields` do not apply; `--api-key` and `--dry-run` work as for a single call.

All lines are checked before the first call: an unknown key, a value of the wrong kind, a missing required parameter or a line that is not a JSON object stops the run with exit code 2, names the lines, and nothing is sent or charged.

```sh
enrichlayer-v3 person --input input.jsonl --work-email > output.jsonl
cat input.jsonl | enrichlayer-v3 person --input - --max-credits 100
enrichlayer-v3 person --input input.jsonl --dry-run
```

### Output

The calls run one at a time, in the order of the file. Stdout gets one JSON line per line that was tried, written as soon as its call is over, so nothing finished is lost when the run is stopped. `line` is the line number in the file.

```
{"line":1,"ok":true,"input":{"profile":"williamhgates"},"data":{...},"creditCost":1,"requestId":"..."}
{"line":2,"ok":false,"input":{"profile":"nobody"},"error":{"message":"Not found: ...","exitCode":4},"creditCost":0,"requestId":"...","mayBeCharged":false}
```

A failed line has `mayBeCharged: true` when the call may have been charged: no answer arrived (timeout, broken connection, Ctrl-C), the API answered with a credit cost above 0, or it did not state the cost. It is `false` only when the API answered with a cost of 0, or the call never left the machine. A failed line is never repeated by the CLI. A line that was not tried because the run stopped is not printed.

Progress and the summary go to stderr, for example `batch: 120 lines, 117 ok, 2 failed, 1 not tried; credits charged: 117; stopped: rate limit reached at line 119. Resume with --skip 118.`

### When a batch stops

| What happened | Exit code |
|---|---|
| every line was tried and succeeded | 0 |
| the input is invalid or unreadable, or the flags do not fit | 2 |
| the key, the sign-in or the account was refused, including not enough credits (the run stops at once) | 3 |
| the rate limit was answered (the run stops at once; a wait of 30 seconds or less is repeated twice first) | 5 |
| some lines failed (404, 409, 5xx, no answer and so on; the run goes on), or `--max-credits` stopped it | 7 |
| Ctrl-C (the call in flight is printed first) | 130 |

`--max-credits <n>` stops before the next call once the credits charged so far reach `n`. The calls run one at a time, so the total can go over `n` by the cost of one call. The balance of the account is not read; `credit-balance` shows it.

### Resume

`--skip <n>` skips the first `n` lines of the input (blank lines do not count). Use the number the summary gives, and append to the same file:

```sh
enrichlayer-v3 person --input input.jsonl --skip 2 >> output.jsonl
```

The number is the count of lines that are done. When the run stopped on a refusal that charged nothing (the rate limit, or a refused key, sign-in or account, answered with a credit cost of 0), the refused line is not done, so the number is one lower and that line runs again. The summary then gives a number even when the refused line was the last one. The refused line is then in the output twice, first as a failed line and then with its result; tell them apart by `ok`, and use the later one.

After Ctrl-C, after `--max-credits`, and after a refusal that may have been charged (the API did not state the cost, or stated one above 0), the number counts the line that was tried, so it is not sent again by mistake. A failed line that the run went past (404, 409, 5xx and so on) is also skipped. To try one again, give a `--skip` that is one lower, or collect the failed lines in a new input file.

## Saving the key

`auth save` reads the key from stdin and saves it in the key file, `auth status` shows which key is in use and where the key file is, and `auth remove` deletes the key file. None of them prints the key.

```sh
enrichlayer-v3 auth save < key.txt
enrichlayer-v3 auth status
enrichlayer-v3 auth remove
```

To save a key you copied from the dashboard, pipe the clipboard in:

- macOS: `pbpaste | enrichlayer-v3 auth save`
- Linux: `xclip -selection clipboard -o | enrichlayer-v3 auth save`, or `wl-paste | enrichlayer-v3 auth save` on Wayland
- Windows, in PowerShell: `Get-Clipboard | enrichlayer-v3 auth save`

`auth save` does not read the key from the keyboard: with a terminal on stdin it stops and asks to pipe the key in. It does not call the API either; the first call tells whether the key works.

The key file is `credentials.json` in `$XDG_CONFIG_HOME/enrichlayer-v3` when `XDG_CONFIG_HOME` is set, otherwise in `~/.config/enrichlayer-v3` on macOS and Linux and in `%APPDATA%\enrichlayer-v3` on Windows. It is written with mode 0600 in a folder with mode 0700. A call stops with exit code 3 when other users can read the key file, when a link or a folder is in its place, or when it is not valid; the error says how to fix it.

## Signing in

`enrichlayer-v3 auth login` signs in with your Enrich Layer account at auth.enrichlayer.com, so you need no API key on this machine.

On a machine with a screen it opens the sign-in page in the browser and prints the same link, in case the browser does not open or opens the wrong profile; the browser comes back to the CLI on a temporary address on 127.0.0.1 that only this login accepts. Over SSH, in CI, in a container, on Linux without a display, or with `auth login --no-browser`, it prints a link and a code instead: open https://auth.enrichlayer.com/device on any device and enter the code. Either way the CLI waits up to 10 minutes for the approval.

`auth status` shows the stored sign-in below the key lines: the account, the client, the grant, until when the current access token is valid, and whether the sign-in is in use or a key takes precedence. `auth logout` revokes the sign-in at auth.enrichlayer.com and deletes it from this machine, even when the revocation fails; a damaged sign-in file, or a link or a folder in its place, is deleted without revoking anything. None of them prints a token.

The sign-in is kept in `session.json` in the same folder as the key file, with mode 0600. A call stops with exit code 3 when other users can read it, when a link or a folder is in its place, or when it is damaged; the error says how to fix it. The CLI renews the sign-in by itself before it expires, and once more if the API rejects it.

## Setting up an agent

`enrichlayer-v3 skill get` prints a skill, a `SKILL.md` file that teaches an agent to use this CLI: how to sign in, how to find company logos, what every command is for and what to do on an error. With `-o` it writes the file, creates its folders and replaces a skill that is already there. The skill carries the version of the CLI, which `skill version` prints, so write it again after an update.

`enrichlayer-v3 setup` shows whether a key or a sign-in is available, where it comes from and what to do next. It takes the credential in the order of [API key](#api-key), makes no network call and never prints the key. `--client` puts the skills folder of `claude-code`, `codex`, `vscode` or `cursor` in the next step, and `--format json` prints the result as JSON. It exits with 3 when there is no credential, or one that cannot be used.

```sh
enrichlayer-v3 setup --client claude-code
enrichlayer-v3 skill get
enrichlayer-v3 skill get -o ~/.claude/skills/enrichlayer/SKILL.md
enrichlayer-v3 skill version
```

## MCP server

`enrichlayer-v3 mcp install <client>` adds the hosted Enrich Layer v3 MCP server, `https://mcp.enrichlayer.com/mcp`, to an MCP client under the name `enrichlayer`. The client then signs in through the browser, so the command reads no API key and writes none. A server added earlier as `enrichlayer-v3` with the address `https://mcp.enrichlayer.com/v3/mcp` keeps working and does not need to be added again. If you do add it again, remove the `enrichlayer-v3` entry, or the client has the same server twice.

| Client | What the command does |
|---|---|
| `claude-code` | runs `claude mcp add --scope user --transport http enrichlayer https://mcp.enrichlayer.com/mcp` |
| `codex` | runs `codex mcp add enrichlayer --url https://mcp.enrichlayer.com/mcp` |
| `vscode` | runs `code --add-mcp` with the server as JSON; VS Code adds it to the user profile |
| `cursor` | adds the entry to `mcpServers` in `~/.cursor/mcp.json` |

```sh
enrichlayer-v3 mcp install claude-code --dry-run
```

`--dry-run` prints the command that would be run, or the file and the entry that would be written, and changes nothing.

For Claude Code, Codex and VS Code the client's own command must be installed; what that command prints is shown as it is. When the command is missing or the client refuses, the CLI exits with 1 and prints the command to run by hand. On macOS, put VS Code's `code` command on the PATH with the Command Palette item "Shell Command: Install 'code' command in PATH".

The local server from the MCP server's README has the same name, `enrichlayer`, and each client keeps one of the two. If you set up the local server before:

- **Claude Code** adds the hosted server to your user settings, but in a folder where you added the local server, the local one is still used. Remove it there with `claude mcp remove enrichlayer --scope local`. If the local server is in your user settings, Claude Code refuses to add the hosted one: remove it with `claude mcp remove enrichlayer --scope user` and run the command again.
- **Codex** replaces an `enrichlayer` entry in `~/.codex/config.toml` without asking, the local server included.
- **VS Code** replaces an `enrichlayer` entry in your user profile without asking, the local server included. One in a workspace's `.vscode/mcp.json` stays: delete it there.
- **Cursor**: `--force` replaces the local server's entry in `~/.cursor/mcp.json`. One in a project's `.cursor/mcp.json` stays: delete it there.

Cursor's file is changed only when that is safe: the other servers and settings, the indent and the file mode stay as they were, and the file is replaced in one step. The CLI exits with 1 and leaves the file as it is when the folder `~/.cursor` does not exist, when the file is not plain JSON (comments included), or when it already has a different `enrichlayer` entry; `--force` replaces that entry. A second run finds the entry and writes nothing.

To remove the server, use the client itself, for example `claude mcp remove enrichlayer`; for Cursor, delete the entry from `~/.cursor/mcp.json`. The local server with an API key and other clients are described in the [MCP server's README](https://github.com/enrichlayer/mcp#install).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | the answer arrived, or `--dry-run` passed |
| 1 | unexpected error, `mcp install` did not add the server, or `skill get` could not write the file |
| 2 | wrong flags or values, including a request the API rejected as invalid (400) and a `person-search` that ended between pages (410) |
| 3 | API key, sign-in or account: no key and no sign-in, a malformed key, a key file or a sign-in file that cannot be used, a rejected key or sign-in (401), a sign-in that was declined, expired or revoked, access denied or not enough credits (403) |
| 4 | not found (404) |
| 5 | not now: no fresh enough copy (409), rate limit (429), the free results of `person-search` used up (429), the API or the sign-in server unavailable (5xx) or not reachable |
| 6 | the answer did not arrive (timeout or a broken connection); the call may still be charged |
| 7 | `--input` only: the batch ended with failed lines, or `--max-credits` stopped it |
| 130 | stopped with Ctrl-C |

## Dry run

`--dry-run` makes every check of a real call, the API key included, and prints the request as JSON instead of sending it, so nothing is charged. With `--input` it checks all lines and prints one such request per line. For `person-search` it prints the method `POST`, the address and the JSON body, after the flags have replaced their keys in it. The key itself is not printed: the `Authorization` header shows where it came from. With a sign-in it checks the stored sign-in without renewing it and without asking the sign-in server, so a sign-in that was revoked still passes.

```sh
enrichlayer-v3 person --profile williamhgates --dry-run
echo '{"filters":{"location":{"countryCode":["GH"]}},"pageSize":5}' | enrichlayer-v3 person-search --body - --dry-run
```

## Long calls

`person` and `company` usually answer from a stored copy within seconds. A live lookup is slower and can take up to 5 minutes.

For `person`, leave out `--max-age-seconds` unless you need fresher data: we keep profiles within 90 days for people in the US and 180 days for everyone else, at no extra cost. If our copy is within that promise but older than `--max-age-seconds`, the call fails with a free 409 (exit code 5) that tells the age of the copy. With `--allow-paid-refresh` it does a live lookup instead, which costs more; the extra cost is charged only when the lookup succeeds.

```sh
enrichlayer-v3 person --profile williamhgates --max-age-seconds 604800 --allow-paid-refresh
enrichlayer-v3 company --domain microsoft.com --max-age-seconds 604800 --allow-paid-refresh
```

`company` follows the same rule, and we keep company profiles within 30 days. A 409 with an older copy means that a live lookup was tried and did not succeed.

In a terminal, a line on stderr shows how long the call has been waiting.

Ctrl-C stops waiting and exits with 130. The CLI stops waiting by itself after about 5 minutes and exits with 6. In both cases the call may still be charged: to get the copy that was saved in the meantime, run the same command without `--max-age-seconds` instead of repeating a live lookup.

A call is retried only when the API answers 429 and says how long to wait, and the wait is 30 seconds or less, or answers 5xx with a credit cost of exactly 0, at most twice, and never after a timeout or a broken connection. A 5xx that does not state the cost, or states one above 0, may already have been charged, so it is not repeated. This holds for single calls too; run such a call again yourself if you want it. With a sign-in, a 401 renews the sign-in and repeats the call once.

## Environment

| Variable | Use |
|---|---|
| `ENRICHLAYER_API_KEY` | the API key, when `--api-key` is not given; an empty value counts as unset |
| `ENRICHLAYER_API_BASE_URL` | the API host, `https://api.enrichlayer.com` by default |
| `XDG_CONFIG_HOME` | where the key file is kept, see [Saving the key](#saving-the-key) |
| `ENRICHLAYER_AUTH_URL` | the sign-in server, `https://auth.enrichlayer.com` by default; an `https` address, or `http` on 127.0.0.1, localhost or ::1 |

## Development

Build and run from a clone:

```sh
git clone https://github.com/enrichlayer/cli.git
cd cli
npm ci
npm run build
node build/cli.js --help
```

The command flags come from a copy of the published v3 spec in `spec/v3-openapi.json`.

```sh
npm run update-spec                     # refresh the copy from the published spec
npm run gen:params                      # regenerate src/generated/v3-params.ts
npm test                                # build and run the tests
node scripts/check-published-spec.mjs   # compare the copy with the published spec
npm run check:package                   # pack, install the archive in a temporary folder and run it
```

The examples in this README are tests: `test/readme.test.mjs` runs every `enrichlayer-v3` line of the `sh` blocks, in order, against a local stand-in for the API.

CI runs the type check and the tests on Node.js 20, 22, 24 and 26, checks the package, and compares the copy with the published spec on every change and every night.

## License

MIT
