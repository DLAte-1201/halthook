# done

When Claude Code tries to finish a turn, `done` compares the last reply
with recent tool calls in the session transcript. A block asks Claude to
try again. The hook skips the follow-up stop when `stop_hook_active` is set.

**Example.** “Tests pass.” can be blocked if the transcript shows no run,
or if Claude edited code after the last run. A later edit to a Markdown
file does not count as a code change. “I fixed it.” can be blocked when
no tool was used in this turn.

**Harmless block.** “The dashboard says tests passed.” can be a true report
from another machine. Without a run in this transcript it still looks like
a claim. A direct quote such as `The dashboard says "tests passed".` passes.
So do “I have not tested it.” and “I ran out of time.”

**What passes.** A shell call such as `pwd` counts as a run. So can a
delegated task or an MCP call. The hook does not check which tests ran,
whether they succeeded or whether a requested edit took effect.
It matches English phrases and can miss paraphrases.

It reads at most the last 8 MiB of the transcript. Older evidence may be
missing. If it cannot read the record for a claim, it reports the problem
and lets the reply through.

[Path tests](../test/hook-paths.test.js) · [Claim tests](../test/done.test.js) · [Failure tests](../test/gaps.test.js) · [Back](../README.md)
