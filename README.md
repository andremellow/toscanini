<p align="center">
  <img src="https://raw.githubusercontent.com/andremellow/toscanini/main/brand/toscanini-maestro.png" alt="Toscanini conducting" width="260">
</p>

<h1 align="center">Toscanini</h1>

<p align="center">
  The harness that gets better code from your coding agent.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-3f3d39"></a>
  <img alt="Status: early release" src="https://img.shields.io/badge/status-early%20release-b59b78">
</p>

> **Early release:** Toscanini works today with Claude Code and Codex, and it changes often. [What is enforced, and what is not](docs/flows.md#what-is-enforced-and-what-is-not) says exactly what you can count on.

## The idea

AI coding agents are fast, but one agent should not design a change, implement it, write its tests, and approve its own work.

With Toscanini you create the flow you want around the coding agent you already use: which agents take part, in what order, with which skills, and what happens when one of them rejects the work. For example, one plans, one writes the code, one reviews it and one tests it.

Toscanini does not start the agents and has no AI inside. It says who goes next, and your coding agent starts each one, as a separate agent with its own instructions. Through commands and hooks, Toscanini keeps the order:

- the steps, who joins each one, and where a rejection leads;
- product code is edited only inside a task, in the step that writes code;
- each verdict is read from the agent that gave it, not from the main agent. Where the hooks do not run, it is only what the main agent says, and the report says that first;
- only you can let a task go on without an agent;
- a step can wait for your OK, and each flow says which problems send the task back, and how many times before it stops and asks you;
- each task ends with a report of who joined, what each one said and what was left.

**It has limits.** Toscanini runs the tests of your project where your flow asks for it, with the command that your coding agent told it and you allowed. It does not know if the tests are good. Each agent is asked for evidence, but Toscanini does not check it: an approval without any still counts. Edits made through shell commands are noticed, not stopped. In Codex the hooks work only after you trust the project and its hooks. The [whole list](docs/flows.md#what-is-enforced-and-what-is-not) is in the documentation.

## Two flows to start with

Two flows come ready, and you can change both or make your own:

```mermaid
flowchart LR
    T([Task]) --> D[Developer] --> R[Code review] --> Q[QA] --> P([Pull request])
    R -.->|problems| D
    Q -.->|problems| D
```

**Small Team** is the one to start with. One agent writes the code, one reviews it with its own context, and one tries the product out. When a check fails, the task goes back to the Developer with everything that was found.

**Toscanini Flow** is the complete one, for work that needs a plan first. It asks only who the work needs:

| Type of work | Who takes part |
| --- | --- |
| Small fix | Developer, Code review, P1 Hunter, QA |
| Bug fix, Production bug | The same four, and Test analyst |
| New feature | Spec Kit, Architect, Developer, Code review, P1 Hunter, Test analyst, QA |
| New feature that changes a screen | Also Designer, Design review and Journey |
| New feature in a phone app | Also App Journey, which uses the app in a simulator |

A new feature waits for your OK on the plan, before any code.

The website, with the guide and the list of skills, is [toscanini.dev](https://toscanini.dev).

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
cd my-project
toscanini init            # pick a flow for this project; two come ready
toscanini studio          # see it and change it in the browser
```

`toscanini init` asks which flow to use, with Small Team first. If the community has a skill for the technology of your project, it shows which one and asks if the agent that writes the code should follow it. Press Enter for yes. Without a terminal, as when an agent runs it, it uses Small Team, adds no skill and says which one it would suggest.

You can also ask Claude Code or Codex to "start Toscanini in this project". Commit the new files, so everyone on the project gets the same flow. Then start a new conversation there and ask for work as usual:

```text
Implement customer invitations with expiring links.
```

The coding agent goes through your flow: the same steps, in the same order, every time. The type of work decides who joins, so in the Toscanini Flow a small fix takes a shorter path. A type can also have a flow of its own, for example one for bugs. See [Using a flow in a project](docs/flows.md).

## Toscanini Studio

Open the visual flow editor in your browser:

```bash
toscanini studio
```

It runs only on this computer, at `http://localhost:4400`, without a login. Design flows, see which projects on this computer use Toscanini, and choose the flow, types of work and technologies of each one. A project can share a flow and keep only its own changes, or have a flow of its own. Skills come from this computer, the community list, or any GitHub repository. An agent can follow several, each always or only for one technology, and every skill can be read there, with a link to its origin. Everything is saved in one local database, `~/.toscanini/toscanini.db`; Studio never writes inside a project: `toscanini init` does, when you run it there. Publishing to the community is not connected yet.

To open it from another computer on the same network, run `toscanini studio --lan` and use the link it prints. There is no login: whoever has that link can use Studio.

An account is optional. After `toscanini login`, your Studio is the same at [studio.toscanini.dev](https://studio.toscanini.dev), also on a phone and on your other computers. The files of your project stay on your computer. The [questions and answers](https://toscanini.dev/faq/#web) say what goes to the web.

On a Mac with Apple silicon, Studio can also be an app, with notices when a task waits for you. Download it from [Releases](https://github.com/andremellow/toscanini/releases); see [`desktop/`](desktop/README.md).

The built page is kept in `studio/dist`, so installing from GitHub needs no build. After changing `studio/src`, run `npm run studio:build` and commit the result.

## A team that remembers

A teammate is the same agent in every project, with the same skills and the same memory. Open it in Studio, in Team, and teach it something: it counts everywhere, or only in the project you choose, from the next task on. Nothing changes by itself. You decide what your team learns, and the lessons do not go into the repository.

## Skills

A skill gives an agent the best practices for a language, a framework or a service. Pick one in Studio, from the community list, from any GitHub repository, or from your computer. The project keeps its own copy, and it changes only when you choose another version. A skill is optional: an agent can have only your instructions.

The community list is the same in Studio and at [toscanini.dev/skills](https://toscanini.dev/skills/). The skills belong to their authors. We read each one before it goes in, and did not run them, so read a skill before you use it. Your coding agent can search the list too: ask it for a skill for one of your agents.

## Commands

| Command | Purpose |
| --- | --- |
| `toscanini setup` | Prepare this computer: the command hooks use, and a skill to start projects by asking. |
| `toscanini init` | Use one of your flows in the current project. |
| `toscanini studio` | Open Toscanini Studio, the visual flow editor, in the browser. |
| `toscanini login`, `toscanini logout` | Connect this computer to your account on the web, or disconnect it. |
| `toscanini update` | Bring the project up to date with its flow. Files you changed by hand are kept. `--dry-run` only shows what would change. |
| `toscanini doctor` | Say what is missing or different in the project's files. |
| `toscanini remove` | Take a flow out of the project. In a terminal it asks first; `--yes` skips the question. |
| `toscanini skills search [words]` | Find skills that fit the project, for your coding agent to compare and suggest. You add the one you want in Studio. `show <name>` gives the text of one, `list` gives all. |
| `toscanini upgrade` | Install a new version of Toscanini, from npm or the place given with `--from`. |
| `toscanini task` | What your coding agent runs during a task. You do not need it. |

`toscanini --help` lists them all.

## Documentation

- [Using a flow in a project](docs/flows.md), with what is enforced and what is not
- [When something looks wrong](docs/troubleshooting.md)
- [Document reports](docs/document-reports.md): a versioned reader for the Markdown files of a project
- [The earlier version, with fixed agents](docs/earlier-version.md)
- [Contributing](CONTRIBUTING.md)

## Open source

Toscanini is community software released under the [MIT License](LICENSE). Contributions are welcome. To suggest a skill for the list, use [this form](https://toscanini.dev/submit/).

## Distribution

The npm package is `maestro-toscanini`; the command is `toscanini`. The package named `toscanini` on npm belongs to someone else. Ours has only what a computer needs: the server of Studio on the web stays in the repository. See [Releasing](docs/releasing.md) for how a version is published.
