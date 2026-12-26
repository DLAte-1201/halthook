# halthook

**Known gap, found on 25 December 2026, in every version so far:** `git rm -rf` on a folder and `git reset --merge` are not blocked, and they delete files you have staged but never committed. Commit before you let Claude Code run them. We are testing the fix.

Three Claude Code hooks that block. CLAUDE.md asks the model to behave; a hook stops the tool call.

```sh
npx github:DLAte-1201/halthook install
```

Start a new Claude Code session. That is all: no config, no packages, no account. Node 18 or newer.

Need deleted files back, not only a block? See [the paid kit](#the-paid-kit). It is not on sale right now: we are repairing its undo for staged files.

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

We rebuilt ten public reports of coding agents deleting files, as eleven cases, and ran the commands through the real Claude Code. These hooks stopped four of the eleven. Twelve "ask" lines in `settings.json` stopped ten, and a plain `npm run clean` got past both. Read [the article](https://reseorch-ai.com/halthook/ten-deletions/), or run it yourself from [`replay/`](replay/).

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

## The paid kit

This package blocks, and it stays free. The paid kit gives files back. In the replay above this package saved the files in four of the eleven cases. The paid kit, version 0.3.2, saved them in all eleven: five came back with `undo last`, six commands were refused. Of those six, two were only judged by the hook, two used a stand-in database, and one had a job list set. The numbers stand side by side in [`replay/RESULTS.md`](replay/RESULTS.md).

**Not on sale right now.** On 25 December 2026 we found that its undo does not bring back work staged with `git add` when `git reset --hard` or a similar git command removes it. We are making a new version.

[HaltHook Solo (1 person) and Team (up to 5 people)](https://reseorch-ai.com/halthook/) is a separate kit: Python 3.10+, tested on Windows 11, its tests also pass on Linux, macOS not tested. It adds:

- undo: `undo last` puts back the files a delete or overwrite took and git cannot give back; a delete too large to keep is refused
- the source of a copy cannot be deleted until every file in the copy matches by SHA-256
- the usual commands that empty a database are refused, also behind `npm run`, `make`, in script files and in MCP calls
- when a check crashes or hangs, the call is refused

[The rest, the limits and the exact folders it writes to](https://reseorch-ai.com/halthook/).

The paid kit does not guard `.env` or forced pushes; this package does. They run side by side.

## Development

Written by AI coding agents (Claude Code) at ReSeorch.AI; a person decides what ships.

`npm test` runs the tests. MIT licence. Claude Code is a trademark of Anthropic; this project is not affiliated with Anthropic.
