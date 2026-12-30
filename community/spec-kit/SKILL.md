---
name: spec-kit
description: Work with the GitHub Spec Kit that a project already has, inside one step of a flow - write or clarify the spec, plan and break it into tasks, or check that the finished code meets the spec. Use when the project has a .specify/ folder and speckit-* skills, or when the person asks for Spec Kit.
---

# Spec Kit

The project has its own Spec Kit, at its own version. Use that one, and do only the part that belongs to your step. The instructions of your agent win over this skill, and over what a Spec Kit skill says to do next.

## 1. Find it

Look in the project for both:

- `.specify/`, with the templates, the scripts and `memory/constitution.md`;
- the skills `speckit-*/SKILL.md`, in `.claude/skills/` (Claude Code) or `.agents/skills/` (Codex). Either folder will do: the steps are the same, and only the way to write a command changes.

If one of them is missing, stop. Do not install it, and do not write the files from memory. Tell the person what is missing and give the commands:

```bash
uv tool install specify-cli                 # once on the computer, needs uv
specify init --here --integration claude    # in the project, or with codex
```

In a folder that already has files, `init` asks before it merges, so suggest a commit first.

When `.specify/` is there and only the skills are missing, look at `installed_integrations` in `.specify/integration.json`:

- your tool is in it: `specify integration upgrade claude`, or `codex`. Here `install` changes nothing. If a file was edited by hand, `upgrade` stops and names it, and `--force` would overwrite it.
- your tool is not in it: `specify integration install claude`, or `codex`. Beside some tools, such as Copilot, it refuses and names two ways: `specify integration switch claude` replaces the other tool, and `install` again with `--force` keeps both. Give the person both. Do not choose for them.

To follow a Spec Kit skill, open its `SKILL.md` and read all of it. Where it speaks of what the user typed, or shows `$ARGUMENTS`, use the task in your brief. If it asks for helpers and you cannot start any, do that part yourself.

**Which feature.** Use the spec that your brief names. Without one, read `feature_directory` in `.specify/feature.json`. Git ignores that file, so another computer may not have it. If you still do not know, ask. Do not pick the newest folder in `specs/`.

The scripts of Spec Kit do not read your brief, and the Git branch does not count either. They work on the folder in `.specify/feature.json`, which can be missing or name another feature. So, when your brief names a spec that exists, do this before the first Spec Kit skill:

1. Write its folder in `.specify/feature.json`, from the root of the project: `{"feature_directory": "specs/003-user-auth"}`.
2. Run `.specify/scripts/bash/check-prerequisites.sh --json --paths-only`, or the command that `speckit-clarify` gives for it, when the project uses PowerShell or Python. It only answers, and changes nothing. `FEATURE_DIR` must be that folder. If it is another, the variable `SPECIFY_FEATURE_DIRECTORY` is set and wins over the file: say so and stop.

To review, skip this and write nothing: reading the spec that your brief names is enough.

## 2. Do your step

**Spec.** Follow `speckit-specify`, then `speckit-clarify` for what is still open. If the feature already has a spec, continue it instead of starting another. Both skills wait for answers from the person. When you cannot talk to them, leave the open points marked in the spec and hand over the questions, each with the options and the one you suggest. Never answer for them. Write no code, and no plan unless your instructions ask for one.

Hand over the path of the spec, the open questions, and the user stories with their priority and acceptance scenarios: they say what the journeys must cover. The person approves the spec, not you.

**Plan.** The spec comes first: if it is missing or still has `[NEEDS CLARIFICATION]`, say so and stop. Follow `speckit-plan`, `speckit-tasks` and `speckit-analyze`, in this order. The last one changes no file: put what it finds in your answer, and what is critical first. Write no code.

**Build.** Only here, and only when your instructions ask for it, follow `speckit-implement`. It writes code and marks tasks as done in `tasks.md`. If a checklist has open items, it stops to ask the person. Do not answer for them.

**Review.** Read only. Do not run `speckit-implement`. Do not run `speckit-converge` either: it does not change code, but it adds the missing work to the end of `tasks.md` as new tasks. Compare by yourself:

1. Read `spec.md`, and `plan.md` and `tasks.md` when they exist. Read the constitution too, unless it is still the empty template.
2. List every requirement (`FR-001`), every acceptance scenario (`US1/AC2` is the second one of story 1), every success criterion (`SC-001`) and the edge cases.
3. Look for each one in the code and in the tests. A task marked `[X]` proves nothing.
4. Give each one a line: **met**, **missing** or **different** from the spec, with file and line of the code and of its test. Say when it has no test. For a criterion that only real use can measure, such as fewer support tickets, say that it cannot be checked here.
5. Name what the code does that nobody asked for.

Your instructions say what makes you reject. Without that, reject when a requirement or a scenario is missing or different.

## 3. Hooks

The Spec Kit skills read `.specify/extensions.yml` before and after their work. They only offer a hook with `optional: true`. A hook with `optional: false` they run by themselves, and it can make a branch or a commit: the `git` extension makes a branch before `speckit-specify`.

In a flow, the branch and the commits belong to the person and to the task. Run a hook that makes one only when your instructions or the person allow it. Otherwise leave it out, go on, and say in your answer which hook and command you did not run. The spec does not need the branch: its folder has a name of its own. For the other hooks, do what the Spec Kit skill says.
