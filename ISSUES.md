# Ten small contributions

Run `npm test` from a clone. For a behavior change, start with a failing
example. Use invented file contents and a temporary folder.

1. **Show an example for PowerShell in help.** Start in [the CLI help text](cli/halthook.js). Use `check --powershell "Get-Content .env"` and verify the example with [the CLI tests](test/install.test.js).
2. **Cover removal twice.** Extend [the installer tests](test/install.test.js). Remove a project install twice and check that the second call keeps unrelated settings and makes no extra backup.
3. **Check the backup bytes.** In [the installer tests](test/install.test.js), start with unusual JSON spacing. Verify that the first dated backup keeps the exact original bytes.
4. **Report disabled hooks by name.** In [status](cli/halthook.js), use the parsed [configuration](lib/main.js) to list names in `off`. Test that an empty list adds no output.
5. **Add a path with an apostrophe.** Start in [the path tests](test/hook-paths.test.js). Pass a Read request and a quoted PowerShell request for the same sample file and compare the decisions.
6. **Test one more build directory.** In [the wipe tests](test/wipe.test.js), pair a folder named `.parcel-cache` with a sibling called `.parcel-cache-notes` containing a draft. Check that only the first is excused.
7. **Compare search modes.** Add a pair to [the secrets tests](test/secrets.test.js) using one Grep glob and `files_with_matches` versus `content`. Keep the pattern constant.
8. **Cover notebook edits.** In [the done tests](test/done.test.js), add a `NotebookEdit` with `notebook_path` after a run. Check that a stale claim names the notebook.
9. **Test quotations across lines.** In [the done tests](test/done.test.js), quote a result with Markdown `>` and put an unsupported claim on the next line. Only the second line should count.
10. **Make benchmark results easier to compare.** Add an optional `--json` mode to [the blind benchmark](bench/blind.js). Include counts for all five groups and leave the default output unchanged.
