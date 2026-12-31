# halthook

Three hooks for people who use Claude Code in projects with uncommitted work.
They can stop a folder deletion, a request to read a named secret file, or
a reply that claims tests passed without a recorded run. They cannot undo a change.

**Using 0.2.0 or the 0.2.1 preview?** Commit staged work or copy it out before letting Claude change files. Those versions could miss a command that removed the last staged copy. See the [upgrade and recovery notes](CHANGELOG.md).

## Try one command

With Node.js 18 or later, npm (including `npx`) and Git on your path, run this in a terminal.

```sh
npx github:DLAte-1201/halthook check "cat .env"
```

Look for `BLOCKED  halthook secrets: .env`. You don't need an `.env` file.
The hook matches the name. It never runs `cat` or reads the file.

`npx` may download the package and ask for confirmation. This preview
doesn't install hooks. It uses the default Bash rules for `wipe` and
`secrets`, ignoring `config.json`. Add `--powershell` for PowerShell input.
Read the printed verdict. Both `BLOCKED` and `allowed` exit 0.

## Install and remove
Choose one scope. These commands use `~/.claude` for all your projects.
For one project, run at its root and add `--project` to both `install` and `remove`.
```sh
npx github:DLAte-1201/halthook install
npx github:DLAte-1201/halthook status
```
Look for `installed: 3 of 3`. Start a fresh Claude Code session and check [`/hooks`](https://code.claude.com/docs/en/hooks#the-hooks-menu).\
To remove, run `npx github:DLAte-1201/halthook remove` in the same scope and restart Claude Code.\
Keep machine-specific paths in `.claude/settings.json` out of Git. [Settings and backups](docs/settings.md)

Or install it as a plugin, inside Claude Code: `/plugin marketplace add DLAte-1201/halthook`, then `/plugin install halthook@halthook`. Use one way, not both. The plugin needs Node and git too. `status` names it, `remove` does not take it out: run `claude plugin uninstall halthook@halthook` in your terminal.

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

## What can slip through

[**wipe**](docs/wipe.md) checks some shell and Git commands against the files
on disk. A plain `rm notes.txt` can delete your only copy. Scripts, build
folders, [bracket paths and PowerShell options](docs/wipe.md#known-path-gaps)
can also get past it. Outside Git it can block removal of an empty folder.

[**secrets**](docs/secrets.md) checks names in Read, Grep and shell requests.
It can stop a harmless sample called `.env.test` and miss a real key in
`notes.txt`. It doesn't scan file contents or command output.

[**done**](docs/done.md) checks English claims against the session transcript.
It can question a true report from another machine. Even `pwd` counts as a
run, so a reply that passes the check can still be wrong.

If a hook times out or fails to start, a call can go unchecked.
Keep backups. If you've lost work, start with [Just lost a file?](#just-lost-a-file).

To be asked before each plain delete, add this to `~/.claude/settings.json`. It is part of Claude Code and needs no halthook:

```json
{ "permissions": { "ask": ["Bash(rm *)", "PowerShell(Remove-Item *)"] } }
```

## Earlier measurements

We wrote the [original benchmark cases](bench/RESULTS.md). Another model wrote
[140 cases](bench/blind.json) without seeing the code. On Linux with Node
22.24.0, `node bench/blind.js` flagged 27 of 30 destructive commands without running them.
It missed a single-file delete, a piped list and a delete inside Python.
It flagged none of the 50 harmless commands in that set. The examples
above show harmless requests it can still block.

In a [replay of ten loss reports](replay/RESULTS.md), the free hooks stopped
4 of 11 cases. Two drive commands were judged only. Two database cases
used stand-ins. Read [the article](https://reseorch-ai.com/halthook/ten-deletions/).

## The paid kit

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

**Price**

- One person: HaltHook Solo, $29.
- Two people: one Solo licence each, $58 together. That is less than Team. Gumroad sells one licence per purchase, so each of you buys one.
- Three to five people: HaltHook Team, $79 for all of them together.
- A sixth person needs a Solo licence.

The files are the same in both. Team covers up to 5 people at a time. When one of them stops using the kit, the place can pass to someone new. Work you do for clients counts as your own work, but do not give the kit itself to a client. You pay once, and every later version we put on the Gumroad page is free. 14-day money back guarantee.

[What it does, its limits and the folders it writes to](https://reseorch-ai.com/halthook/).

## Development

Run `npm test` in a clone with Git and Node.js 18.19 or later.
The [workflow](.github/workflows/test.yml) targets Linux, macOS and Windows.
The [path tests](test/hook-paths.test.js) also feed all three
path styles to the installed hooks on each host.
[Ten small contributions](ISSUES.md)

Made by ReSeorch.AI. [MIT licence](LICENSE). Claude Code is a
trademark of Anthropic. This project is independent of Anthropic.
