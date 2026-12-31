# secrets

Before Read, Grep, Bash or PowerShell runs, `secrets` looks for protected
file names in the request. It does not open those files to decide.

**Example.** Reading `.env.local`, running `cat .env` or using
`Get-Content .env` can be blocked. A Grep request for matching lines in
a named `.env` can be blocked too. A request for a count passes.

**Other checks.** The [name rules](../lib/secret-names.js) include
`id_ed25519`, `.aws/credentials` and many key files. Some commands that
stage a named file or copy it to an ordinary name are checked too.

**Harmless block.** A file called `.env.test` with just `COLOR=blue`
matches the rule. Even a missing `.env` matches. Use `.env.example`
for examples with invented values. A name exception applies wherever
that base name matches, including files with real values.

**What passes.** Checking that a file exists, loading it with
`source .env` and reading `.env.example` can pass. Directory searches,
a broad `git add .`, indirect reads and secrets saved under ordinary
names can go unnoticed. This hook does not scan command output or
remove values already in a conversation.

[Path tests](../test/hook-paths.test.js) · [Command tests](../test/secrets.test.js) · [Settings](settings.md) · [Back](../README.md)
