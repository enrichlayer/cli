# Enrich Layer v3 CLI

Command-line client for the Enrich Layer v3 API: person and company profiles, company search and logos, work email search and email validation. It is a separate tool from the v2 CLI (`el`).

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
| `person` | `GET /v3/person` | exactly one of `--profile`, `--email`, `--twitter`, `--facebook`, `--github`; sections `--social-link`, `--phone-number`, `--personal-email`, `--work-email`, `--career-insight`, `--developer-profile`, `--activities`; `--max-age-seconds` |
| `company` | `GET /v3/company` | `--url` (required); sections `--funding`, `--exits`, `--acquisitions`, `--extra`, `--activities`; `--max-age-seconds` |
| `company-posts` | `GET /v3/company/posts` | `--url` (required); `--page` (from 1), `--page-size` (1–100) |
| `company-search` | `GET /v3/company/search` | `--q` (required) |
| `company-logo` | `GET /v3/company/logo` | `--q` (required) |
| `email-prospect` | `GET /v3/email/prospect` | `--full-name`, or `--first-name` and/or `--last-name`, together with `--domain`; `--limit` (1–10) |
| `email-validate` | `GET /v3/email/validate` | `--email` (required) |

Every flag is the API parameter in words joined by hyphens: `maxAgeSeconds` is `--max-age-seconds`, `full_name` is `--full-name`. A section flag takes no value: `--work-email` sends `workEmail=include`, and without it the API leaves the section out. `enrichlayer-v3 <command> --help` describes every flag.

The commands and flags follow v3 API 0.5.0.

v3 API 0.4.0 added the archive of posts of a company page: `company-posts` pages through it, newest first with undated posts last. Each page is free and comes from Enrich Layer's store without a live lookup, so the command has no `--max-age-seconds`; exit code 4 means the store does not know the company page, and `company` may still find such a company. `company --activities` returns the first 10 posts of the archive.

v3 API 0.3.0 renamed two `company` sections: `--funding-data` is now `--funding` and `--exit-data` is now `--exits`. A command with an old name stops with exit code 2 before any request and names the new flag. The fields of the answer were renamed in the same version, for example `experience.work` is now the list `experience`, and `--fields` paths written for the old names give empty columns.

```sh
enrichlayer-v3 person --profile williamhgates --work-email
enrichlayer-v3 company --url https://www.linkedin.com/company/microsoft --funding
enrichlayer-v3 company-posts --url https://www.linkedin.com/company/microsoft --page-size 10
enrichlayer-v3 company-search --q microsoft
enrichlayer-v3 email-prospect --full-name "Satya Nadella" --domain microsoft.com
enrichlayer-v3 email-validate --email jane@example.com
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

- A list answer (`company-search`, `company-logo`) has a row per match, work email candidates (`email-prospect`) have a row each with the name repeated, posts (`company-posts`) have a row each with `page`, `pageSize` and `total` repeated, and any other answer is one row. A table of one row lists one field per line.
- Nested objects become dotted columns such as `location.city`. A list of plain values stays in one cell as JSON, such as `["a","b"]`.
- Lists of objects, such as `experience` or `education`, are left out, and a line on stderr names them with their sizes. `--fields` shows them: each item gets its number in the path, as in `experience.0.title`, and a path through a list without a number, such as `experience.title`, takes the field from every item.
- `--fields` takes paths separated by commas and picks the columns in that order. A field the answer does not have gives an empty column. `--fields` works only with `table` and `csv`; `json`, `yaml` and `jsonl` always print the whole answer.
- The credits charged and the request id go to stderr as `credits charged: 1, request id: …`, so stdout holds only the table or the CSV.
- In CSV, a text value that starts with `=`, `+`, `-`, `@`, a tab or a carriage return is written with an apostrophe in front, so that a spreadsheet does not run it as a formula: `+1 425 555 0100` is written as `'+1 425 555 0100`.
- Control characters in the answer, which could act on a terminal, are replaced with the replacement character (U+FFFD) in tables and CSV. Tables also turn line breaks into spaces.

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

## MCP server

`enrichlayer-v3 mcp install <client>` adds the hosted Enrich Layer v3 MCP server, `https://mcp.enrichlayer.com/v3/mcp`, to an MCP client under the name `enrichlayer-v3`. The client then signs in through the browser, so the command reads no API key and writes none.

| Client | What the command does |
|---|---|
| `claude-code` | runs `claude mcp add --scope user --transport http enrichlayer-v3 https://mcp.enrichlayer.com/v3/mcp` |
| `codex` | runs `codex mcp add enrichlayer-v3 --url https://mcp.enrichlayer.com/v3/mcp` |
| `vscode` | runs `code --add-mcp` with the server as JSON; VS Code adds it to the user profile |
| `cursor` | adds the entry to `mcpServers` in `~/.cursor/mcp.json` |

```sh
enrichlayer-v3 mcp install claude-code --dry-run
```

`--dry-run` prints the command that would be run, or the file and the entry that would be written, and changes nothing.

For Claude Code, Codex and VS Code the client's own command must be installed; what that command prints is shown as it is. When the command is missing or the client refuses, the CLI exits with 1 and prints the command to run by hand. On macOS, put VS Code's `code` command on the PATH with the Command Palette item "Shell Command: Install 'code' command in PATH".

The local server from the MCP server's README has the same name, `enrichlayer-v3`, and each client keeps one of the two. If you set up the local server before:

- **Claude Code** adds the hosted server to your user settings, but in a folder where you added the local server, the local one is still used. Remove it there with `claude mcp remove enrichlayer-v3 --scope local`. If the local server is in your user settings, Claude Code refuses to add the hosted one: remove it with `claude mcp remove enrichlayer-v3 --scope user` and run the command again.
- **Codex** replaces an `enrichlayer-v3` entry in `~/.codex/config.toml` without asking, the local server included.
- **VS Code** replaces an `enrichlayer-v3` entry in your user profile without asking, the local server included. One in a workspace's `.vscode/mcp.json` stays: delete it there.
- **Cursor**: `--force` replaces the local server's entry in `~/.cursor/mcp.json`. One in a project's `.cursor/mcp.json` stays: delete it there.

Cursor's file is changed only when that is safe: the other servers and settings, the indent and the file mode stay as they were, and the file is replaced in one step. The CLI exits with 1 and leaves the file as it is when the folder `~/.cursor` does not exist, when the file is not plain JSON (comments included), or when it already has a different `enrichlayer-v3` entry; `--force` replaces that entry. A second run finds the entry and writes nothing.

To remove the server, use the client itself, for example `claude mcp remove enrichlayer-v3`; for Cursor, delete the entry from `~/.cursor/mcp.json`. The local server with an API key and other clients are described in the [MCP server's README](https://github.com/enrichlayer/mcp#install).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | the answer arrived, or `--dry-run` passed |
| 1 | unexpected error, or `mcp install` did not add the server |
| 2 | wrong flags or values, including a request the API rejected as invalid (400) |
| 3 | API key, sign-in or account: no key and no sign-in, a malformed key, a key file or a sign-in file that cannot be used, a rejected key or sign-in (401), a sign-in that was declined, expired or revoked, access denied or not enough credits (403) |
| 4 | not found (404) |
| 5 | not now: no fresh enough copy (409), rate limit (429), the API or the sign-in server unavailable (5xx) or not reachable |
| 6 | the answer did not arrive (timeout or a broken connection); the call may still be charged |
| 130 | stopped with Ctrl-C |

## Dry run

`--dry-run` makes every check of a real call, the API key included, and prints the request as JSON instead of sending it, so nothing is charged. The key itself is not printed: the `Authorization` header shows where it came from. With a sign-in it checks the stored sign-in without renewing it and without asking the sign-in server, so a sign-in that was revoked still passes.

```sh
enrichlayer-v3 person --profile williamhgates --dry-run
```

## Long calls

`person` and `company` answer from a cached copy no older than `--max-age-seconds` (30 days by default), usually within seconds. A small value starts a live lookup, which is slower, costs more and can take up to 5 minutes. In a terminal, a line on stderr shows how long the call has been waiting.

Ctrl-C stops waiting and exits with 130. The CLI stops waiting by itself after about 5 minutes and exits with 6. In both cases the call may still be charged: to get the copy that was saved in the meantime, run the same command without `--max-age-seconds` instead of repeating a live lookup.

A call is retried only when the API answers 429 or 5xx, at most twice, and never after a timeout or a broken connection. With a sign-in, a 401 renews the sign-in and repeats the call once.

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

CI runs the type check and the tests on Node.js 20, 22 and 24, checks the package, and compares the copy with the published spec on every change and every night.

## License

MIT
