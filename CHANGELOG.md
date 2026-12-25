# Changelog

## 0.2.1 (unreleased)

- `wipe` lets Claude run `git restore <path>` and `git checkout -- <path>` when the file is missing, which is the way to bring it back. Edits, and a staged version the command would replace, are still protected.
- `wipe` judges wildcards without `-r` (`rm notes/*`, `Remove-Item *.txt`, `del /q notes\*`) like a recursive delete. Files you name still pass, and so do patterns that only match compiled or temporary files.
- A hook that crashes, cannot read its input or gets no answer from git says so in one line. The call runs, unless it names a delete (`wipe`) or a secret file (`secrets`).
- `done` says when it cannot read the session record of an answer that claims a result.
- A broken `config.json` is named once per turn and with every refusal. Its `secretFiles` still count.
- `status` names the install for all projects, the one in this folder and the plugin, and says when there is more than one.
- On Windows the hooks find the git of Git for Windows when it is not on the PATH. Before, `git reset --hard` passed there, because Git Bash has a git of its own.
- README: what can bring a file back today comes first, then what the hooks let through, what you need, where it installs and how to remove it.
- README: what the paid kit does that this package does not, with both replay results. The paid kit was replayed again with version 0.3.2: its undo now also brings back the files of `npm run clean` (E1, E2).
- `replay/`: ten public loss reports, rebuilt and run through the real Claude Code, with the raw results.

## 0.2.0 (2026-12-23)

- First public release of the free core: `wipe`, `secrets`, `done`.
- The paid pack, formerly GuardKit, is now HaltHook Solo and HaltHook Team. Both carried version 0.2.0 on that day. Current paid version: see https://reseorch-ai.com/halthook/
