# Optional settings

For a user install, create `~/.claude/halthook/config.json`. If you set
`CLAUDE_CONFIG_DIR`, use that directory in place of `~/.claude`.
For a project install use `.claude/halthook/config.json` under the project root.

```json
{
  "off": [],
  "rebuildable": ["generated"],
  "secretFiles": ["prod.conf"],
  "notSecret": [".env.test"]
}
```

These are examples. An empty object keeps the defaults. Put hook names
such as `"done"` in `off` to disable them. A folder name in `rebuildable`
tells [wipe](wipe.md) to treat matching folders as replaceable.

`secretFiles` adds base names to protect. `notSecret` makes exceptions.
Both affect [secrets](secrets.md) and the file name checks in [wipe](wipe.md).
Use names, not full paths. A matching exception can affect multiple files.

If the JSON is broken, the hooks stay on and try to keep complete
`secretFiles` names they can read. Use `status` to check the installation
and look for configuration errors. `check` only previews the built-in rules.

## Settings and removal

The CLI puts its code under `halthook/` next to `settings.json`.
It saves a dated backup before replacing existing settings. Removal
deletes its `hooks/` and `lib/` folders under `halthook/`, including
anything else you put there. It leaves the dated backups and `config.json`.

If `status` reports an incomplete install, repeat the install command in
the same scope. Status checks registrations and files. It does not start
the hooks. Use [Claude Code's hooks menu](https://code.claude.com/docs/en/hooks#the-hooks-menu)
to see which hooks the session knows about.

If you used the [plugin](../.claude-plugin/marketplace.json), manage it in
[Claude Code](https://code.claude.com/docs/en/discover-plugins). CLI removal
leaves the plugin in place. Use only one installation method.

[Installer tests](../test/install.test.js) · [Back](../README.md)
