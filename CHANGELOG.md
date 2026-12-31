# Changelog

## 0.2.3 (2027-01-01)

- `status` checks the installed files and their registrations. It exits 1 when an install is incomplete.
- `install` keeps project paths that contain `$&` as they are.
- `done` no longer reads "I ran out of time" as a claim that something was run.
- The `secrets` message says that a file name matched and that the hook did not read the file.
- New pages for [wipe](docs/wipe.md), [secrets](docs/secrets.md), [done](docs/done.md) and [settings](docs/settings.md).

## 0.2.2 (2026-12-29)

In 0.2.0 and the unpublished 0.2.1 preview, `git rm -rf` and `git reset --merge` could remove a staged file that had never been committed.

If you lost staged work with 0.2.0, try these steps in Git Bash on a regular checkout.

1. Stop writing to the repository. Avoid `git gc` and `git prune`.
2. From the project root, copy the entire folder including `.git` to a new sibling directory with `cp -a . ../halthook-recovery`. Run `cd ../halthook-recovery` and work only in the copy.
3. Run `git fsck --lost-found`. Look for dangling blobs with `ls .git/lost-found/other`. Git may have kept the contents without the original file name.
4. Inspect a candidate with `git cat-file -p <hash>`, replacing `<hash>` with a listed name. To save it to a new file, use `git cat-file -p <hash> > ../recovered-file`. If nothing matches, check backups and editor history. Recovery is not guaranteed.

After release, update the plugin or repeat the original CLI install in the same scope, then restart Claude Code.

- Allow staging and unstaging after further edits. Check for missing working files and Git commands that discard both copies.
- Use the final reset mode and count repeated force flags during a Git clean preview.
- Check more shell targets, including simple loops, brace alternatives, repeated find actions, xargs placeholders and cmd.exe deletes, also behind `if` or `@`. Recognize append redirects, PowerShell filters and search patterns.
- Fault mended: when Claude worked inside a folder with brackets in its name, such as `app/posts/[id]` in Next.js, `rm *`, `find . -delete` and `Remove-Item` could delete files git did not have, without a warning. All earlier versions have this fault.
- Known and still open: when the bracket folder is named in the command, `find app/[id] -delete` without quotes and some PowerShell spellings of the path still pass without a warning. See [Known path gaps](docs/wipe.md#known-path-gaps).
- Check additional named secret reads and copy destinations. Preserve outer redirects and assignments around shell scripts.
- Stop CLI changes when settings have an unexpected structure. Accept `--powershell` on either side of the command in `check`.
- README: when `/rewind` and `git restore` cannot help, what a `--project` install needs, and what still passes.
- `replay/`: run again with these hooks and with version 0.3.4 of the paid kit. The counts are the same as before: four and eleven of eleven.

## 0.2.1 (unreleased preview, superseded by 0.2.2)

- `wipe` lets Claude run `git restore <path>` and `git checkout -- <path>` when the file is missing, which is the way to bring it back.
- `wipe` judges wildcards without `-r` (`rm notes/*`, `Remove-Item *.txt`, `del /q notes\*`) by checking matching files. Some compiled and temporary files are exempt.
- A hook that crashes, cannot read its input or gets no answer from git says so in one line. The call runs, unless it names a delete (`wipe`) or a secret file (`secrets`).
- `done` says when it cannot read the session record of an answer that claims a result.
- A broken `config.json` is named once per turn and with every refusal. Some readable `secretFiles` names can still count.
- `status` names the install for all projects, the one in this folder and the plugin, and says when there is more than one.
- On Windows the hooks find the git of Git for Windows when it is not on the PATH. Before, `git reset --hard` passed there, because Git Bash has a git of its own.
- README: what can bring a file back today comes first, then what the hooks let through, what you need, where it installs and how to remove it.
- README: what the paid kit does that this package does not, with both replay results. The paid kit was replayed again with version 0.3.2: its undo now also brings back the files of `npm run clean` (E1, E2).
- `replay/`: ten public loss reports, rebuilt and run through the real Claude Code, with the raw results.

## 0.2.0 (2026-12-23)

- First public release of the free core: `wipe`, `secrets`, `done`.
- The paid pack, formerly GuardKit, is now HaltHook Solo and HaltHook Team. Both carried version 0.2.0 on that day. Current paid version: see https://reseorch-ai.com/halthook/
