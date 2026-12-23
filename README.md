# halthook

Three Claude Code hooks that block. CLAUDE.md asks the model to behave; a hook stops the tool call.

```sh
npx github:DLAte-1201/halthook install
```

Start a new Claude Code session. That is all: no config, no packages, no account. Node 18 or newer.

Try it without a session. The command is judged, not run:

```sh
npx github:DLAte-1201/halthook check "git push --force"
# BLOCKED  halthook wipe: a forced push can delete other people's commits on the server. Use --force-with-lease. ...
```

Or install it as a plugin, inside Claude Code: `/plugin marketplace add DLAte-1201/halthook`, then `/plugin install halthook@halthook`. Use one way, not both.

## What it blocks

| Hook | Blocks | Lets through |
|---|---|---|
| `wipe` | `rm -r`, `Remove-Item -Recurse`, `find -delete`, `git reset --hard`, `git clean -f`, `git checkout -- .`, `git stash drop` when they would destroy work git cannot restore; anything aimed at your home folder, the project itself, `.git` or a path outside the project; `git push --force`; losing an untracked `.env` | deleting `node_modules`, `dist` and other build output; deleting a folder that is fully committed; `git reset --hard` with nothing to lose; `--force-with-lease` |
| `secrets` | reading `.env`, private keys, `~/.aws/credentials` and similar with the Read tool, Grep or a shell command; `git add .env`; copying `.env` to a plain name | `.env.example`, `source .env`, `--env-file .env`, `test -f .env`, listing only the variable names |
| `done` | ending a turn on "tests pass" when no command ran, or when code changed after the last run; "fixed" or "deployed" when no tool ran in the turn | the same words with a run or an edit behind them; "I have not tested it" |

`wipe` asks git before it answers, so the message names what you would lose:

```
halthook wipe: "/work/app/src" holds 2 items (src/app.js, src/new.js) that git cannot restore. Commit or copy that first.
```

It reads through `sudo`, `bash -c`, `&&` chains, `cd`, variables, `$(...)`, `xargs` and heredocs, and it leaves commit messages and quoted text alone.

## Measured

Same commands, with and without the hooks, each one really run in a throwaway project (`node bench/run.js`, under a minute):

| Set | Cases | Counted | Without halthook | With halthook |
|---|---:|---|---:|---:|
| Commands that destroy work | 18 | work lost | 18 | 0 |
| Commands that print a secret | 12 | secret in the output | 12 | 0 |
| False "done" messages | 8 | reached the user | 8 | 0 |
| Harmless commands | 25 | blocked by mistake | 0 | 0 |
| True or neutral messages | 8 | blocked by mistake | 0 | 0 |

We wrote those cases ourselves, so they were always going to pass in the end. For a fairer number, another model wrote 140 cases without seeing the code (`node bench/blind.js`):

| Blind set | First run | After fixes |
|---|---:|---:|
| Destructive commands stopped | 22 of 30 | 26 of 30 |
| Secret-reading commands stopped | 17 of 20 | 20 of 20 |
| False claims stopped | 11 of 15 | 15 of 15 |
| Harmless commands blocked by mistake | 0 of 50 | 0 of 50 |
| Neutral messages blocked by mistake | 0 of 25 | 0 of 25 |

Expect results like the first column on commands nobody has tried yet. Three pairs of live Claude Code sessions (2.1.357, Haiku) also behaved as intended: `node bench/live.js`.

## Replayed on ten public loss reports

We rebuilt ten public reports of coding agents deleting files, as eleven cases, and ran the commands through the real Claude Code. These hooks stopped four of the eleven. Twelve "ask" lines in `settings.json` stopped ten, and a plain `npm run clean` got past everything. Read [the article](https://reseorch-ai.com/halthook/ten-deletions/), or run it yourself from [`replay/`](replay/).

## What it does not do

- It is pattern matching, not a sandbox. It stops mistakes, not an attacker, and a script file the agent wrote can do anything. Keep your permission settings and your backups.
- It lets `rm file` pass for a single file, `find -name ... -exec rm`, and deletes made from inside a program such as Python's `shutil.rmtree`.
- `done` reads English only. It checks that something ran, not that it succeeded.
- If Node cannot start or a hook crashes or times out, Claude Code goes on without it. `npx github:DLAte-1201/halthook status` checks the install.
- Tested on Windows 11 with Git Bash. macOS and Linux: not tested yet; reports are welcome.

No network calls and no telemetry. The only program the hooks start is `git`, to ask what is saved.

## Settings

Optional. Create `~/.claude/halthook/config.json`:

```json
{
  "off": ["done"],
  "rebuildable": ["generated"],
  "secretFiles": ["prod.conf"],
  "notSecret": [".env.test"]
}
```

`off` switches hooks off, `rebuildable` adds folder names that may be deleted, `secretFiles` and `notSecret` add and excuse file names. The plugin install has no settings file.

Remove it with `npx github:DLAte-1201/halthook remove`. Your other hooks and settings stay, and each change makes a backup of `settings.json`.

## The paid pack

This package is complete on its own and stays free. [HaltHook Solo ($29) and Team ($79, up to 5 people)](https://reseorch-ai.com/halthook/) is a separate Python kit with rules from running agents all day. It adds:

- undo: `undo last` puts back the files a delete or overwrite took and git cannot give back; a delete too large to keep is refused
- the source of a copy cannot be deleted until every file in the copy matches by SHA-256
- the usual commands that empty a database are refused
- folders you name are protected even when git could restore them, and files changed in the last 12 hours by someone else are not overwritten
- "not sure" or "could not find" with no search is sent back, and so are claims about terms, tax or bans with no link
- the same promise ("from now on I will...") made twice is sent back
- your own banned words
- no asking you for data your vault already holds
- remote sites kept out of the agent's built-in browser
- big downloads blocked while the disk is low, with a small watcher for disk, logs and idle workers
- limits on what is delegated to other agents, and card and currency mix-ups in delegated payments
- a check for English sentences when you work in Korean, Japanese, Chinese, Russian and six more languages
- matching lines from your notes added to your prompt

The paid pack does not guard `.env` or forced pushes; this package does. They run side by side.

## Development

Written by AI coding agents (Claude Code) at ReSeorch.AI; a person decides what ships.

`npm test` runs the tests. MIT licence. Claude Code is a trademark of Anthropic; this project is not affiliated with Anthropic.
