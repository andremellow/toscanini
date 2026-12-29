# Working on Toscanini

Toscanini is changed with its own flow. Its goal is a pull request that gets no P1, P2 or P3 comment.

- Run tasks with the installed `toscanini`, not with the code you are changing. Where it is not installed, use a separate clone of `main`: `node <clone>/scripts/toscanini.mjs task ...`.
- Every agent that a step names runs as a subagent of its own, also in Build: the specialist writes the code, not the main conversation. Where the hooks of this project do not run, as in a conversation that started in another folder, nothing else assures this, so put the id of its run in the message of `toscanini task done`. When one cannot be started, stop and tell the person.
- Commit on a branch after the task finishes, and open a pull request only when the person asked for it. Never merge.
- After the pull request is open, wait for the review. For every P1, P2 or P3, start a new task of type `review-comment` in the same branch, also when the fix looks obvious. Its last step teaches the flow, in `.toscanini/lessons.md`.
- When the flow itself should change, tell the person the exact change. They decide.

<!-- toscanini:flow:start -->
## Toscanini

This project follows the "Toscanini on Toscanini" flow. The steps are in `.toscanini/flow.md`.

For every request that changes code, in any size:

1. Before changing anything, run `toscanini task start "<short title>" --type <type>`. Types: `feature` (New feature), `small-fix` (Small fix), `bug-fix` (Bug fix), `review-comment` (Review comment (P1, P2, P3)).
2. Do what it prints, then run `toscanini task next`. Repeat until it says the task is finished.
3. When it names agents, start each one as a subagent exactly as it says and give it the brief it shows. The person asked for this delegation by choosing this flow. Never do an agent's work or give its verdict yourself.
4. When it says to ask the person, ask, and record their words with `toscanini task answer`.

Only when the person says to work without the flow, run `toscanini task skip "<their reason>"`. Never decide that yourself. Questions and reading need no task.

When the person asks for a skill for an agent, run `toscanini skills search "<words in English>"` and suggest one, with a reason. Never add it yourself: the person does, in Studio. This needs no task. Without the command, read https://toscanini.dev/skills.txt.

If the `toscanini` command is missing, try `~/.toscanini/bin/toscanini`. If that is missing too, tell the person, then follow `.toscanini/flow.md` by hand in the same order.
<!-- toscanini:flow:end -->
