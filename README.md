# halthook

Three free Claude Code hooks check common folder deletes, named secret reads and claims that tests passed. They can stop a tool call before it runs. They cannot recover files.

**Using 0.2.0 or the 0.2.1 preview?** Commit staged work or copy it out before letting Claude change files. Those versions could miss a command that removed the last staged copy. See the [upgrade and recovery notes](CHANGELOG.md).

## Just lost a file?

halthook cannot bring it back, and our paid kit cannot either: both only act on deletes that happen after you install them. These three may, and they are free. Try them in this order.

**1. `/rewind` in Claude Code**, if Claude wrote or edited the file in an earlier prompt of the same conversation. Type `/rewind`, select the prompt that led to the delete, then choose "Restore code". This also works when a shell command such as `rm` deleted the file. If you closed the session, open it again with `claude --resume` first; the copies are kept for about 30 days.

- It does not help with a file that Claude never edited: one you wrote yourself, one Claude only read, or one that only shell commands touched. Edits made by a subagent are usually not covered either. If "Restore code" is not offered for that prompt, Claude Code has no copy.
- It does not help when Claude made the file and deleted it within the same prompt.
- It sets every file Claude edited back to how it was before that prompt. Your own later changes to those files go too. Copy newer work somewhere else first.
- In the VS Code extension: hover over your message, click the rewind button, then "Rewind code to here". ([docs](https://code.claude.com/docs/en/checkpointing))
- The menu steps come from the docs. We tried the restore itself from the command line, with Claude Code 2.1.357.

**2. `git restore path/to/file`** in your own terminal, if the file is in the last commit or still staged from `git add`.

- You get the staged version, or the committed one if you staged nothing newer. Edits after that are gone, and a file git never knew is not there.
- If git says it does not know the path, the delete may be staged: `git restore --staged --worktree path/to/file`.
- If the delete is already committed, find that commit with `git log --oneline --diff-filter=D -- path/to/file`. Then run `git restore --source=COMMIT~1 path/to/file` with its number in place of COMMIT. ([docs](https://git-scm.com/docs/git-restore))
- It cannot help when the file was added but never committed and then left the staging area, for example through `git rm -f`, `git reset` or `git reset --hard`. Git may still hold the contents without the name: see the [recovery steps](CHANGELOG.md).

**3. Your editor's own history**, if you had worked on the file there. We have not tried these steps ourselves; they come from the linked docs.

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

`npx github:DLAte-1201/halthook status` names every place it finds: all projects, the folder you are in, and the plugin. To see a `--project` install, run it in that project folder. It also says when `config.json` is broken. It does not run a hook. Inside a session, `/hooks` lists the hooks that are set.

Or install it as a plugin, inside Claude Code: `/plugin marketplace add DLAte-1201/halthook`, then `/plugin install halthook@halthook`. Use one way, not both. The plugin needs Node and git too. `status` names it, `remove` does not take it out: run `claude plugin uninstall halthook@halthook` in your terminal.

## What it stops, and what it does not

**A plain `rm notes.txt` passes.** For named files, `wipe` checks common deletes and overwrites of untracked secrets such as `.env`. For `rm notes/*` and `find notes -name "*.txt" -delete` it checks the matching files, but not when the folder name has square brackets and stands without quotes (see Limits). For `rm -r notes` it checks the folder.

These pass too: a list of files piped into `rm` or `Remove-Item`, one file copied, moved or written over another, `npm run clean`, and deletes inside a script.

Build and cache names such as `node_modules`, `dist`, `build`, `out`, `target`, `coverage`, `tmp`, `temp` and `venv` are treated as replaceable, even with handmade files inside. File wildcards also excuse `.log`, `.tmp`, `.swp`, `.o`, `.obj`, `.pyc`, `.pyo` and `.class`.

To be asked before each plain delete, add this to `~/.claude/settings.json`. It is part of Claude Code and needs no halthook:

```json
{ "permissions": { "ask": ["Bash(rm *)", "PowerShell(Remove-Item *)"] } }
```

Examples of decisions

| Hook | Can block | Usually allows |
|---|---|---|
| `wipe` | `rm -r`, `Remove-Item -Recurse`, `find -delete` and wildcard deletes of drafts, `git clean -fd` on untracked work, resets and checkouts that discard changes, stash deletion, forced pushes and truncating an untracked `.env` | committed folders, build output, `git restore` on a missing file with a surviving index copy, `git push --force-with-lease` |
| `secrets` | Read, content Grep and shell reads naming `.env` or a private key, `git add .env` and copying `.env` to a plain name | `.env.example`, `source .env`, `--env-file .env`, `test -f .env` |
| `done` | "tests pass" without a run or after later edits, "fixed" without tool use | "I have not tested it" |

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

After you stage a file and edit it again, you can stage it again, commit it or unstage it. This can replace the older snapshot. If the working file is gone, `wipe` checks for a staged copy before an add, commit with paths or `-a`, reset or unstage. Use `git restore path/to/file` to bring the file back from the index. Commands such as `git reset --hard` and `git restore -SW` can discard both copies and are checked separately.

Limits

- Checks use the current disk and Git index. Earlier commands, nested repositories, custom Git settings and untracked files in the way of a checkout can change the outcome. Abort and skip can lose unstaged conflict edits.
- Scripts, aliases, computed paths, complex loops, advanced globs and indirect input can escape detection. For unclear recursive targets the hook checks for work in the directory it can identify. It can miss paths outside that directory or refuse an unrelated match there.
- **Known and open in 0.2.2: folder names with square brackets, such as `app/[id]`.** These deletes pass without a warning: `find app/[id] -delete` without quotes, `find $PWD -delete` inside such a folder, and in PowerShell `Remove-Item` with `-LP`, with `-L`, with `-PSPath`, with `-LiteralPath` and a variable, or with a backtick before the bracket.
- **Also open in PowerShell:** `Set-Content` and `Out-File` can overwrite `.env` without a warning when the path is given with `-LP` or `-PSPath`. After `Push-Location`, a wildcard delete is checked in the folder you came from.
- Filtered `find` scans skip `.git` contents. Complex expressions, links and large or unreadable trees can give incomplete results. System temporary paths outside the project can pass.
- Directory searches, broad adds, nonrecursive input lists, ordinary overwrites and database changes can pass. Keep backups and permission checks.
- `done` looks for English claims and evidence of a run. It cannot establish success. If a check fails, recognizable destructive commands or secret names may still be refused. A timeout or startup failure can leave a call unchecked.

No network calls and no telemetry. The only program the hooks start is `git`, to ask what is saved.

## Earlier measurements

We ran these commands with and without the hooks in a throwaway project (`node bench/run.js`).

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

Three pairs of live Claude Code sessions (2.1.357, Haiku) also behaved as intended: `node bench/live.js`.

## Replayed on ten public loss reports

We rebuilt ten public reports of coding agents deleting files, as eleven cases, and ran nine of them through the real Claude Code. The other two would wipe a drive, so the hook only judged the command. The two database cases use stand-in tools. These hooks stopped four of the eleven. Twelve "ask" lines in `settings.json` stopped ten; for the two drive cases we tried them with a harmless path. A plain `npm run clean` got past both. Read [the article](https://reseorch-ai.com/halthook/ten-deletions/), or run it yourself from [`replay/`](replay/).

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

`off` disables hooks by name, for example `["done"]`. Use `rebuildable` for extra folder names, `secretFiles` for extra sensitive names and `notSecret` for exceptions. If JSON parsing fails, all three hooks stay on and the reader tries to retain complete names from `secretFiles`. The plugin install has no settings file.

## The paid kit

**Not on sale right now.** Version 0.3.5 is in its last check.

It cannot bring back what you lost before you installed it. It is for the next time.

This package refuses a command. The paid kit keeps the files first, so that one command, `python halthook.py undo last`, puts them back. That includes what passes here: a plain `rm` of one file, a file that was overwritten, and the files that `npm run clean` deletes.

It is for you if Claude Code deletes and edits in projects with files git does not have: drafts, results, ignored folders, edits not committed yet. It is not for you if the two `ask` lines above are enough, if you use another coding agent, or if you need a tool that is tested on a Mac.

What it adds:

- undo for deletes and overwrites, up to 2 GB per command and 5 GB on each drive, for 14 days; a delete too large to keep is refused
- the source of a copy cannot be deleted until every file in the copy matches by SHA-256; a file that Claude changed in the copy with its own edit tools may differ
- the usual commands that empty a database are refused, also behind `npm run`, `make`, in script files and in MCP calls
- when a check crashes or hangs, the call is refused (Claude Code 2.1.295 or newer)

In the replay above this package saved the files in four of the eleven cases. The paid kit, version 0.3.4, saved them in all eleven: five came back with undo, six commands were refused. Of those six, two were only judged by the hook, two used a stand-in database, and one had a job list set. The numbers stand side by side in [`replay/RESULTS.md`](replay/RESULTS.md).

It needs Python 3.10+. Tested on Windows 11; its tests also pass on Linux; macOS is not tested. It does not guard `.env` or forced pushes; this package does. They run side by side.

**Price when it is on sale**

- One person: HaltHook Solo, $29.
- Two people: one Solo licence each, $58 together. That is less than Team. Gumroad sells one licence per purchase, so each of you buys one.
- Three to five people: HaltHook Team, $79 for all of them together.
- A sixth person needs a Solo licence.

The files are the same in both. Team covers up to 5 people at a time. When one of them stops using the kit, the place can pass to someone new. Work you do for clients counts as your own work, but do not give the kit itself to a client. You pay once, and every later version we put on the Gumroad page is free. 14-day money back guarantee.

[What it does, its limits and the folders it writes to](https://reseorch-ai.com/halthook/).

## Development

Made by ReSeorch.AI.

`npm test` runs the tests. They pass on Windows 11 and on Linux; macOS is not tested. MIT licence. Claude Code is a trademark of Anthropic; this project is not affiliated with Anthropic.
