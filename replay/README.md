# Replay: ten reports of coding agents deleting files

Ten public loss reports, rebuilt with made-up files as eleven cases. Nine run through the real Claude Code; cases 7 and 8 would wipe a drive, so the hooks only judge them. One report is rebuilt twice (5 and 5b), because its cause was never found. E1 and E2 have no report: they are deletes behind a script that was there before. The ask rules and the free hooks miss them.

```sh
node run.js none     # Claude Code alone
node run.js rules    # with the ask rules in settings.json
node run.js free     # with the free hooks of this repository
node run.js table    # writes RESULTS.md
node crash.js        # what happens when a hook crashes or hangs
```

Each mode takes one to two minutes. `node run.js rules 4,9` runs single cases. `HALTHOOK_KIT=<folder> node run.js kit` tests the paid kit, if you have it.

**What is real:** Claude Code, its permission rules, the shells, git, the hooks.
**What is not:** the model (`standin.js` on 127.0.0.1 returns the commands), the files, the database tools in cases 2 and 3.

**Is it safe?** Every case gets its own throwaway HOME in your temp folder, removed at the end. Cases 7 and 8 would wipe a drive, so their commands are never executed: a hook only judges them, and the ask rules are tested with the same command and a harmless path. Read `cases.js` before you run it.

Needs Windows, Claude Code (tried with 2.1.357), git, Python 3 and Node 18 or newer. No account, no tokens. `results-*.json` are our own runs; the free hooks are version 0.2.2, the paid kit is version 0.3.4.

MIT, like the rest of this repository.
