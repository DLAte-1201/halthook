# wipe

Before a Bash or PowerShell call, `wipe` looks for commands that could
discard work. It checks the disk and asks Git what it can restore.

**Example.** If `notes/` contains an untracked draft, `rm -r notes` can be
blocked. So can `Remove-Item -Recurse notes` and a wildcard such as
`rm notes/*.txt`. A folder with only unchanged, committed files usually passes.

**Other checks.** Some resets, checkouts, `git clean` calls, stash drops,
forced pushes and overwrites of an untracked `.env` can be blocked. If the
working file is gone but the index still has a copy, restoring that copy
with `git restore path/to/file` can pass. Replacing the index can lose it.

**Harmless block.** Outside Git, even `rm -r empty` on an empty folder can
be refused. The hook has no Git record to check. A missing folder passes.
Inspect the named path and the files you need before deciding what to do.

**What passes.** A plain `rm notes/draft.txt` can delete your only copy.
So can deleting a folder called `dist`, `build`, `target` or `node_modules`.
These names count as rebuildable even when you put original work there.
Some wildcard checks skip files such as `.log` and `.tmp`.

**Other limits.** The hook sees the disk before the command starts.
Scripts such as `npm run clean`, piped file lists, ordinary overwrites,
complex expressions, links and nested repositories can change the outcome.
A checkout can displace untracked files. Aborting or skipping a Git operation
can discard unstaged conflict edits. There is no undo.

## Known path gaps

In bracket folders like `app/[id]`, unquoted `find app/[id] -delete` and
`find $PWD -delete` from inside the folder can pass. PowerShell bracket
paths can be missed with `-LP`, `-L`, `-PSPath`, a variable after
`-LiteralPath` or a backtick before a bracket. After `Push-Location`,
a wildcard can be checked in the previous folder. `Set-Content` and
`Out-File` can miss `.env` with `-LP` or `-PSPath`.

[Path tests](../test/hook-paths.test.js) · [Git tests](../test/index.test.js) · [Recovery notes](../CHANGELOG.md) · [Back](../README.md)
