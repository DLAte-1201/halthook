# halthook

Free hooks for Claude Code. They stop it before it deletes a folder git cannot give back, reads your `.env`, or says "tests pass" when nothing ran. CLAUDE.md asks the model to behave; a hook stops the tool call.

They work from the moment you install them. They do not bring files back.

**Using 0.2.0 or the 0.2.1 preview?** Commit staged work or copy it out before letting Claude change files. Those versions could miss a command that removed the last staged copy. See the [upgrade and recovery notes](CHANGELOG.md).

## Just lost a file?

halthook cannot bring it back, and our paid kit cannot either: both only act on deletes that happen after you install them. These three can, and they are free. Try them in this order.

**1. `/rewind` in Claude Code**, if Claude wrote or edited the file earlier in the same conversation. Type `/rewind`, select the prompt that led to the delete, then choose "Restore code". This also works when a shell command such as `rm` deleted the file. If you closed the session, open it again with `claude --resume` first; the copies are kept for about 30 days.

- It does not help with a file that Claude only read, or that only shell commands touched. If "Restore code" is not offered for that prompt, Claude Code has no copy.
- It does not help when Claude made the file and deleted it within the same prompt.
- It sets every file Claude edited back to that prompt. Copy newer work somewhere else first.
- In the VS Code extension: hover over your message, click the rewind button, then "Rewind code to here". ([docs](https://code.claude.com/docs/en/checkpointing))

**2. `git restore path/to/file`** in your own terminal, if the file was ever committed or added with `git add`.

- You get the last added or committed version. Edits after that are gone, and a file git never knew is not there.
- If git says it does not know the path, the delete may be staged: `git restore --staged --worktree path/to/file`. If the delete is already in the last commit: `git restore --source=HEAD~1 path/to/file`. ([docs](https://git-scm.com/docs/git-restore))

**3. Your editor's own history**, if you had the file open there.

- VS Code: open the Command Palette and run "Local History: Find Entry to Restore". It has a copy for each time you saved the file in VS Code, by default 50 per file and only for files up to 256 KB. ([docs](https://code.visualstudio.com/docs/editing/userinterface))
- JetBrains IDEs: right-click the folder that held the file, Local History, Show History, select a revision with the file in it, right-click the file, Revert Selection. By default it goes back 5 working days, and installing a new version of the IDE clears it. ([docs](https://www.jetbrains.com/help/idea/local-history.html))

If none of them has it, only a backup does. `rm` and `Remove-Item` do not use the recycle bin.

## Stop the next one

You need Node 18 or newer and git. Claude Code runs without them, so check first:

```sh
node --version
git --version
```

Then:

```sh
npx github:DLAte-1201/halthook install
```

npx asks before it downloads; answer `y`. Then start a new Claude Code session. No config, no account.

This works in **every project** of your user account: it copies the hooks to `~/.claude/halthook` and adds three entries to `~/.claude/settings.json`, after saving a dated copy of that file next to it.

For **one project only**, run this in the project folder. It writes to `.claude` there. The entries hold full paths of your computer, so do not commit them:

```sh
npx github:DLAte-1201/halthook install --project
```

To **take it out again** (add `--project` if you used it):

```sh
npx github:DLAte-1201/halthook remove
```

Your other hooks and settings stay. The dated copies of `settings.json` stay too, and your `config.json` if you made one.

`npx github:DLAte-1201/halthook status` names every place it finds: all projects, the folder you are in, and the plugin. It also says when `config.json` is broken. It does not run a hook. Inside a session, `/hooks` lists the hooks that are set.

Or install it as a plugin, inside Claude Code: `/plugin marketplace add DLAte-1201/halthook`, then `/plugin install halthook@halthook`. Use one way, not both. The plugin needs Node and git too. `status` names it, `remove` does not take it out: use `claude plugin uninstall halthook@halthook`.

## What it stops, and what it does not

**A plain `rm notes.txt` passes**, also with several names in one command: for files you name, `wipe` only protects `.env` and key files that git does not have. With a wildcard, `rm notes/*` is judged like `rm -r notes`. Also not stopped:

- `find -name ... -exec rm`, a list piped into `rm` or `Remove-Item` without `-r`, and one file written or moved over another
- deletes made inside a script or program: `python clean.py`, `npm run clean`, `shutil.rmtree`
- a folder with a build or cache name (`node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `tmp`, `temp`, `venv` and more), even if you made the files in it by hand
- `.log`, `.tmp`, `.swp` and compiled files (`.o`, `.obj`, `.pyc`, `.class`) behind a wildcard, as in `rm -f *.log`
- commands that empty a database

To be asked before each plain delete, add this to `~/.claude/settings.json`. It is part of Claude Code and needs no halthook:

```json
{ "permissions": { "ask": ["Bash(rm *)", "PowerShell(Remove-Item *)"] } }
```

What it does stop:

| Hook | Blocks | Lets through |
|---|---|---|
| `wipe` | `rm -r`, `Remove-Item -Recurse`, `find -delete` and wildcards such as `rm notes/*` on files git cannot give back; a recursive delete of your home folder, the project itself, `.git` or a path outside the project; `git rm`, hard and merge resets, `git clean -f`, checkout, restore and stash drop or clear when they would throw away work; `git push --force`; losing a `.env` that git does not have | a folder that is fully committed; build and cache folders; wildcards that only match compiled or temporary files (`*.o`, `*.pyc`, `*.tmp`); `git restore` and `git checkout --` on a missing file when the staged copy survives; `git reset --hard` with nothing to lose; `--force-with-lease` |
| `secrets` | reading `.env`, private keys, `~/.aws/credentials` and similar with the Read tool, Grep or a shell command; `git add .env`; copying `.env` to a plain name | `.env.example`, `source .env`, `--env-file .env`, `test -f .env`, listing only the variable names |
| `done` | ending a turn on "tests pass" when no command ran, or when code changed after the last run; "fixed" or "deployed" when no tool ran in the turn | the same words with a run or an edit behind them; "I have not tested it" |

Try it without a session, in a folder that is not in git. The command is judged, not run:

```sh
mkdir notes
echo draft > notes/a.txt
npx github:DLAte-1201/halthook check "rm -rf notes"
# BLOCKED  halthook wipe: ".../notes" is not in a git repository, so it cannot be restored. Copy it elsewhere first. ...
npx github:DLAte-1201/halthook check "rm notes/a.txt"
# allowed
```

`allowed` is also the answer when there is nothing at that path.

`wipe` asks git before it answers, so the message names what you would lose:

```
halthook wipe: "/work/app/src" holds 2 items (src/app.js, src/new.js) that git cannot restore. Commit or copy that first.
```

It recognizes common uses of `sudo`, `bash -c`, `&&` chains, `cd`, variables, `$(...)`, `xargs` and heredocs, and it leaves commit messages and quoted text alone. Claude can bring back a missing file from the index with `git restore`. An unstage or `git rm --cached` can also pass when the file on disk still holds the staged version. When the copies differ, save both before replacing either one.

More limits:

- The check sees the disk before the command runs. A script, alias, different index, custom Git settings, nested repository or an earlier step in the same command can change what Git sees. It does not check every low-level Git operation, branch or reflog deletion, or an untracked file in the way of a branch change or hard reset.
- A file list supplied by another file or through stdin may make the hook check the whole repository. If you changed a file after staging it, even another `git add` or `git commit -a` can replace the staged copy. Save that version first. Aborting or skipping a conflict can discard a staged resolution. Edits to an unresolved file are outside this check until you stage them.
- The shell reader handles simple assignments and simple loops over names. It can miss computed variables, shell options, advanced wildcard syntax, complex find expressions and links followed by find. Large or unreadable matches may be refused. The system temporary folder outside the project is exempt.
- Secret checks look for a file name. A search of a directory, including Grep in content mode, a broad `git add .` or a program that builds a name can still read or stage a secret. Keep secrets outside the project.

- It is pattern matching, not a sandbox. It stops mistakes, not an attacker. Keep your permission settings and your backups.
- `done` reads English only. It checks that something ran, not that it succeeded.
- When a hook crashes, cannot read its input or gets no answer from git in 5 seconds, it says so in one line. It refuses recognizable destructive commands and named secrets in the tool input. If the command or path cannot be recovered, it lets the call run. Refusing everything would leave Claude without any command until the fault is mended.
- If Node cannot start or a hook runs into its time limit, the command runs. Claude Code shows a "hook failed" notice.
- Tested on Windows 11 with Git Bash. macOS and Linux: not tested yet; reports are welcome.

No network calls and no telemetry. The only program the hooks start is `git`, to ask what is saved.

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

## Settings

Optional. Create `~/.claude/halthook/config.json` for a user install or `.claude/halthook/config.json` in the project for `--project`. The names below are examples:

```json
{
  "off": [],
  "rebuildable": ["generated"],
  "secretFiles": ["prod.conf"],
  "notSecret": [".env.test"]
}
```

`off` switches hooks off by name, for example `["done"]`; `rebuildable` adds folder names that may be deleted, `secretFiles` and `notSecret` add and excuse file names. If the file is not valid JSON, a line says so at the end of each turn and with every refusal; until you correct it all three hooks are on, and of your settings only readable names in `secretFiles` still count. The plugin install has no settings file.

## The paid kit

Sales are paused while we repair undo for staged files.

It cannot bring back what you lost before you installed it. It is for the next time.

This package refuses a command. The paid kit keeps the files first, so that one command, `undo last`, puts them back. That includes what passes here: a plain `rm` of one file, a file that was overwritten, and `npm run clean`.

It is for you if Claude Code deletes and edits in projects with files git does not have: drafts, results, ignored folders, edits not committed yet. It is not for you if the two `ask` lines above are enough, if you use another coding agent, or if you need a tool that is tested on a Mac.

What it adds:

- undo for deletes and overwrites, up to 2 GB per command and 5 GB on each drive, for 14 days; a delete too large to keep is refused
- the source of a copy cannot be deleted until every file in the copy matches by SHA-256
- the usual commands that empty a database are refused, also behind `npm run`, `make`, in script files and in MCP calls
- when a check crashes or hangs, the call is refused (Claude Code 2.1.295 or newer)

In the replay above this package saved the files in four of the eleven cases. The paid kit, version 0.3.2, saved them in all eleven: five came back with `undo last`, six commands were refused. Of those six, two were only judged by the hook, two used a stand-in database, and one had a job list set. The numbers stand side by side in [`replay/RESULTS.md`](replay/RESULTS.md).

It needs Python 3.10+. Tested on Windows 11; its tests also pass on Linux; macOS is not tested. It does not guard `.env` or forced pushes; this package does. They run side by side.

**Price**

- One person: HaltHook Solo, $29.
- Two people: one Solo licence each, $58 together. That is less than Team.
- Three to five people: HaltHook Team, $79 for all of them together.
- A sixth person needs a Solo licence.

The files are the same in both. Team covers up to 5 people at a time, and a place can pass to someone new. Work you do for clients counts as your own work; the kit itself is not passed on. You pay once, and every later version we put on the Gumroad page is free. 14-day money back guarantee.

[What it does, its limits and the folders it writes to](https://reseorch-ai.com/halthook/).

## Development

Written by AI coding agents (Claude Code) at ReSeorch.AI; a person decides what ships.

`npm test` runs the tests. MIT licence. Claude Code is a trademark of Anthropic; this project is not affiliated with Anthropic.
