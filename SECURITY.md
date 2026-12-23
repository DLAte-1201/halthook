# Security

## Supported versions

The latest 0.x release gets fixes. Older versions do not.

## Reporting a problem

Use "Report a vulnerability" on the Security tab of this repository: https://github.com/DLAte-1201/halthook/security/advisories/new. The report stays private until a fix is out.

A command that gets past `wipe`, `secrets` or `done` is a normal bug unless it exposes users in a new way. Open an issue with the command and what you expected. Do not paste real keys.

## What to expect from the hooks

They match patterns and stop mistakes. They are not a sandbox and do not stop an attacker. They make no network calls and start one program, `git`.
