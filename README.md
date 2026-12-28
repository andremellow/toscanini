<p align="center">
  <img src="https://raw.githubusercontent.com/andremellow/toscanini/main/brand/toscanini-maestro.png" alt="Toscanini conducting" width="260">
</p>

<h1 align="center">Toscanini</h1>

<p align="center">
  A disciplined multi-agent workflow for shipping software with owner-approved architecture, automated testing, independent QA and code review.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-3f3d39"></a>
  <img alt="Status: early release" src="https://img.shields.io/badge/status-early%20release-b59b78">
</p>

> **Early release:** the installer and workflow are usable today. The command centers are still evolving, and live activity depends on tasks emitting Toscanini telemetry.

## The idea

AI coding agents are fast, but one agent should not design a change, implement it, write its tests, and approve its own work without independent checks.

Toscanini installs a persistent delivery policy into your repository. You keep speaking naturally to your coding agent; Toscanini decides which specialists are needed and makes every required gate produce evidence before the task can be called complete.

<p align="center">
  <img src="https://raw.githubusercontent.com/andremellow/toscanini/main/brand/toscanini-workflow.svg" alt="Toscanini conducts briefs, artifacts, findings, and corrections between independent specialists" width="1100">
</p>

Every specialist returns its artifact, evidence, or verdict to Toscanini. Review findings are consolidated and sent back to Implementation as one correction batch; affected gates then run again. Small changes take a smaller path, while risky changes earn more architecture, design, testing, QA, and independent review. Toscanini is the conductor, not another instrument: it coordinates the coding agents you already use.

```mermaid
flowchart LR
    T((Toscanini)) -->|work order| I[Implementation]
    I -->|change set| T
    T -->|independent checks| V[Validation]
    V -->|findings| T
    T -.->|consolidated corrections| I
    T -->|all gates approved| D[Verified delivery]
```

## Install

```sh
npm install -g maestro-toscanini
toscanini setup
```

This needs Node 20 or newer. The package is `maestro-toscanini`; the command is `toscanini`.

If npm says that the file `toscanini` exists, an older copy was linked: run `npm uninstall -g toscanini` first.

`toscanini upgrade` brings the latest version from npm.

To use what is on `main` before it is released, install from GitHub instead:

```sh
npm install -g --allow-git=root github:andremellow/toscanini
```

For another branch or tag, add `#name` at the end. npm 12 refuses GitHub installations without `--allow-git=root`; older versions ignore it. To keep upgrading from there, run `toscanini upgrade --from github`, `--from github#name` or `--from <file.tgz>` once: the place is remembered. `toscanini upgrade --from npm` goes back to npm, and so does installing from npm by hand. If you ever ran `toscanini upgrade` before 0.10.6, GitHub was remembered even without `--from`: do one of the two once.

To take Toscanini off this computer, run `npm uninstall -g maestro-toscanini`. Your flows and team stay in `~/.toscanini`, and a new installation finds them there.

## Daily use

```sh
toscanini studio          # design your flow
cd my-project
toscanini init            # use it in this project
```

You can also ask Claude Code or Codex to "start Toscanini in this project". Then start a new conversation there and ask for work as usual:

```text
Implement customer invitations with expiring links.
```

The coding agent goes through your flow: the same steps, in the same order, every time. See [Using a flow in a project](docs/flows.md), with what is enforced and what is not.

## With fixed agents: the earlier version

The sections from here to Toscanini Studio describe projects installed with `toscanini init --classic`.

### Choose the assurance level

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

See [Execution contracts and convergence](docs/execution-contract.md) for the contract, finding ledger, remediation, and budget model.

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

See [Creating an adapter](docs/creating-an-adapter.md) for a complete example and contribution checklist.

## Toscanini Studio

Open the visual flow editor in your browser:

```bash
toscanini studio
```

It runs only on this computer, at `http://localhost:4400`, without a login. Design flows, see which projects on this computer use Toscanini, and choose the flow, types of work and technologies of each one. A project can share a flow and keep only its own changes, or have a flow of its own. Skills come from this computer, the community list, or any GitHub repository. An agent can follow several, each always or only for one technology, and every skill can be read there, with a link to its origin. Everything is saved in one local database, `~/.toscanini/toscanini.db`; Studio never writes inside a project: `toscanini init` does, when you run it there. Publishing to the community is not connected yet.

To open it from another computer on the same network, run `toscanini studio --lan` and use the link it prints. There is no login: whoever has that link can use Studio.

On a Mac with Apple silicon, Studio can also be an app, with notices when a task waits for you. Download it from [Releases](https://github.com/andremellow/toscanini/releases); see [`desktop/`](desktop/README.md).

The built page is kept in `studio/dist`, so installing from GitHub needs no build. After changing `studio/src`, run `npm run studio:build` and commit the result.

## Optional terminal UI

```sh
toscanini adapter add terminal-ui
toscanini ui
```

The UI observes privacy-safe events written by instrumented tasks. It does not launch the AI task, read hidden reasoning, or fabricate activity. If no task has emitted events, it displays configuration only.

## Commands

| Command | Purpose |
| --- | --- |
| `toscanini init` | Use one of your flows in the current project. |
| `toscanini init --classic` | Install the earlier version, with fixed agents. |
| `toscanini update` | Bring the project up to date with its flow. |
| `toscanini remove` | Take a flow out of the project. In a terminal it asks first; `--yes` skips the question. |
| `toscanini skills search [words]` | Find skills that fit the project, for your coding agent to compare and suggest. You add the one you want in Studio. `show <name>` gives the text of one, `list` gives all. |
| `toscanini setup` | Prepare this computer: the command hooks use, and a skill to start projects by asking. |
| `toscanini upgrade` | Install a new version of Toscanini, from npm or the place given with `--from`. |
| `toscanini inspect` | Show detected stack and verification information without changing files. |
| `toscanini adapter list` | Show available and enabled adapters. |
| `toscanini adapter add <name>` | Add an adapter to an existing installation. |
| `toscanini adapter remove <name>` | Remove a managed adapter safely. |
| `toscanini agent enable <name>` | Enable a specialist role. |
| `toscanini agent disable <name>` | Disable an optional specialist role. |
| `toscanini agent list` | Show every available specialist and whether it is enabled. |
| `toscanini agent select` | Change enabled specialists with an interactive checklist. |
| `toscanini assurance [level]` | Show or change the project's default assurance. |
| `toscanini studio` | Open Toscanini Studio, the visual flow editor, in the browser. |
| `toscanini ui` | Open the optional terminal command center. |
| `toscanini update --dry-run` | Preview an update and report conflicts. |
| `toscanini update` | Update managed files while preserving local customizations. |
| `toscanini doctor` | Diagnose missing or modified managed files. |

Pass `--target /local/path` or `--target=/local/path` only when operating on a repository other than the current directory.

## Update safely

```sh
toscanini update --dry-run
toscanini update
toscanini doctor
```

Toscanini records hashes for the files it manages. An update replaces an unchanged managed file, but reports a conflict when you have customized it. Existing project instructions and user-owned files are preserved.

## Extend Toscanini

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

## Project documentation

- [Using a flow in a project](docs/flows.md)
- [Creating an adapter](docs/creating-an-adapter.md)
- [Agent roles](docs/agents.md)
- [Adapters and extensions](docs/adapters.md)
- [Dashboard integration](dashboard/README.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Contributing](CONTRIBUTING.md)

## Open source

Toscanini is community software released under the [MIT License](LICENSE). Contributions for new ecosystems, stronger verification, specialist agents, documentation, and command-center interfaces are welcome.

## Distribution

The npm package is `maestro-toscanini`; the command is `toscanini`. The package named `toscanini` on npm belongs to someone else. Ours has only what a computer needs: the server of Studio on the web stays in the repository. See [Releasing](docs/releasing.md) for how a version is published.

## Readable document reports

Generate a versioned reader from a manifest of actual project Markdown files with `toscanini report --manifest report.json --serve`. Each version retains its documents and ordering. See [document reports](docs/document-reports.md) for the manifest and agent handoff.

### Architecture authoring and approval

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

The Architect defines implementation patterns, directory/class structure, query placement, dependency direction and system invariants. See [architecture workflow](docs/architecture-workflow.md) for approval evidence, conformance and upgrade compatibility.
