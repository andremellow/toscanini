# The earlier version, with fixed agents

This page is only about projects installed with `toscanini init --classic`. It has a fixed set of agents, an execution contract and a completion gate. A project that uses a flow from Studio, which is what `toscanini init` installs, has none of this: see [Using a flow in a project](flows.md).

`toscanini init --replace` changes a project from this version to a flow.

![Toscanini conducts briefs, artifacts, findings, and corrections between independent specialists](../brand/toscanini-workflow.svg)

## Choose the assurance level

Every project starts with `standard` assurance. Change the project default at any time:

```sh
toscanini assurance fast
toscanini assurance standard
toscanini assurance critical
```

Use `toscanini assurance` to show the current default. You can also override it for one request in natural language, such as “implement this with critical assurance.”

| Level | Intended use | Convergence budget |
| --- | --- | --- |
| `fast` | Narrow, low-risk work | One correction round; 7 specialist starts |
| `standard` | Normal product development | Two correction rounds; 14 specialist starts |
| `critical` | Security, billing, concurrency, migrations, or data-loss risk | Deeper evidence; at most 2 consolidated remediation rounds and 17 specialist starts |

Review findings are consolidated before correction. Reaching the budget never converts an unresolved finding into an approval.

The validation boundary is frozen before implementation. QA and reviewers may block only for an approved criterion, invariant, or a direct regression caused by the diff. Adjacent defects and newly imagined edge cases become non-blocking follow-ups instead of silently enlarging the feature. After correction, specialists verify assigned findings rather than restarting open-ended audits.

Toscanini does **not**:

- replace Codex or another coding agent;
- require you to launch orchestration manually;
- install application frameworks;
- pretend that tests passed or that an agent is active;
- overwrite locally customized managed files during updates.

## Specialists and gates

| Role | Responsibility |
| --- | --- |
| Specification Reviewer | Finds ambiguity and missing decisions, and validates Spec Kit specification, clarification, and plan approval before implementation. |
| Architect | Defines boundaries, risks, data flow, and the implementation direction. |
| Worker | Implements the approved change. |
| Test Analyst | Audits whether automated tests prove the execution contract and cover changed behavior with effective assertions. |
| QA | Exercises the running UI or API with representative data. It does not review source code. |
| Code Reviewer | Independently reviews the production diff for correctness, security, and maintainability. |

The Architect authors applicable architecture for direct product-owner approval and checks implementation conformance once after QA. Design review joins when applicable. Reviewers receive neutral context and start without the implementation conversation, reducing confirmation bias.

Before implementation, Toscanini freezes an **execution contract**: goal, scope, non-goals, acceptance criteria, architecture invariants, assurance, and budgets. Context isolation removes persuasive history, not this contract. Code Review and Test Analyst inspect one stable checkpoint before executable QA, return their complete findings, and Toscanini sends one consolidated correction batch to the responsible stage.

When Spec Kit is enabled, complex work requires approved specification, clarification, and plan artifacts. Toscanini asks before an explicit waiver; it never silently skips a required specification. Corrections reopen only affected gates, with one final Architect conformance check when architecture exists.

Use the visible exit gate after implementing a task:

```sh
toscanini verify --run-id <run-id>
```

It first validates the exact execution contract and Spec Kit approvals, reports the detected Laravel and Laravel Boost state, enforces the project's Boost policy, and only then runs the repository's canonical verification command. The run ID is required in every installed project so an older feature cannot accidentally approve the current one.

See [Execution contracts and convergence](execution-contract.md) for the contract, finding ledger, remediation, and budget model.

Each completion-gate attempt automatically creates `.toscanini/runtime/runs/<run-id>/execution-report.md` with quality, convergence, agent usage, findings, and efficiency signals—even when the run is blocked.

During `toscanini init --classic`, use the interactive checklist to choose the specialists installed in the repository. You can review or change that selection later:

```sh
toscanini agent list
toscanini agent select
```

Use the arrow keys to move, <kbd>Space</kbd> to toggle an agent, and <kbd>Enter</kbd> to confirm. For scripts and CI, use `agent enable <name>` or `agent disable <name>` instead.

## Adapters

The core workflow knows nothing about Laravel, Flutter, Spec Kit, or any other ecosystem. An **adapter** adds ecosystem-specific detection, instructions, files, or verification conventions without changing the core quality model.

Run a read-only capability analysis at any time:

```sh
toscanini analyze
```

The core only consolidates results. Each enabled adapter owns its detection and checks. Disabled adapters do not inspect or recommend anything about their ecosystem. For example, the Laravel adapter reports framework, Boost, and Pint status; the Spec Kit adapter reports whether its installation and templates actually exist.

Built-in adapters:

| Adapter | What it adds |
| --- | --- |
| `laravel` | Laravel detection plus a visible Boost policy checked by `toscanini verify`. It does not install Laravel or Boost. |
| `spec-kit` | Toscanini architecture, UX, and verification templates inside an existing Spec Kit workspace. |
| `terminal-ui` | A local terminal view of configuration and emitted task activity. |

Manage adapters at any time:

```sh
toscanini adapter list
toscanini adapter add laravel
toscanini adapter add spec-kit
toscanini adapter add terminal-ui
toscanini adapter remove spec-kit
toscanini laravel boost optional
toscanini laravel boost required
```

Use `--dry-run` to preview a change.

### What would a Flutter adapter do?

A useful Flutter adapter could:

1. detect Flutter from `pubspec.yaml`;
2. teach agents to respect the project's widget, state-management, and localization conventions;
3. discover the repository-owned verification command, such as `flutter test`;
4. add a Flutter specialist or reusable testing skill when needed;
5. teach executable QA how to launch and inspect the supported target platform.

It should not install Flutter, choose a state-management library, or change application code during setup.

See [Creating an adapter](creating-an-adapter.md) for a complete example and contribution checklist.

## Optional terminal UI

```sh
toscanini adapter add terminal-ui
toscanini ui
```

The UI observes privacy-safe events written by instrumented tasks. It does not launch the AI task, read hidden reasoning, or fabricate activity. If no task has emitted events, it displays configuration only.

## Commands

| Command | Purpose |
| --- | --- |
| `toscanini init --classic` | Install this version. |
| `toscanini inspect` | Show detected stack and verification information without changing files. |
| `toscanini adapter list`, `add <name>`, `remove <name>` | Show, add or remove adapters. |
| `toscanini agent list`, `select`, `enable <name>`, `disable <name>` | Show or change the specialists. |
| `toscanini assurance [level]` | Show or change the project's default assurance. |
| `toscanini verify --run-id <id>` | Run the completion gate. |
| `toscanini ui` | Open the optional terminal command center. |
| `toscanini update --dry-run` | Preview an update and report conflicts. |
| `toscanini update` | Update managed files while preserving local customizations. |
| `toscanini doctor` | Diagnose missing or modified managed files. |

Pass `--target /local/path` or `--target=/local/path` only when operating on a repository other than the current directory.

Toscanini records hashes for the files it manages. An update replaces an unchanged managed file, but reports a conflict when you have customized it. Existing project instructions and user-owned files are preserved.

## Extensions

Organization-specific agents and skills can be distributed as an extension without forking the core:

```text
security-extension/
├── toscanini-extension.json
├── agents/
│   └── security-reviewer.toml
└── skills/
    └── security-gate/
        └── SKILL.md
```

```json
{
  "name": "security-extension"
}
```

```sh
./scripts/install-project --extension ../security-extension
```

## Architecture authoring and approval

1. Specification and clarification when applicable.
2. Planning.
3. Architecture authoring when applicable.
4. Product-owner approval of the architecture and execution contract.
5. Task generation.
6. One Worker implements production code and tests.
7. Deterministic verification.
8. Code Review and Test Analyst review at the same stable checkpoint.
9. Executable QA.
10. If an architecture artifact exists, the Architect checks final implementation conformance once.
11. Completion gate.

The Architect defines implementation patterns, directory/class structure, query placement, dependency direction and system invariants. See [architecture workflow](architecture-workflow.md) for approval evidence, conformance and upgrade compatibility.

## More about this version

- [Agent roles](agents.md)
- [Adapters and extensions](adapters.md)
- [Creating an adapter](creating-an-adapter.md)
- [Execution contracts and convergence](execution-contract.md)
- [Architecture workflow](architecture-workflow.md)
- [Dashboard integration](../dashboard/README.md)
