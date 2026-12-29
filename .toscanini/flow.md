# Toscanini on Toscanini

How Toscanini itself is changed: no P1, P2 or P3 left for the pull request, and every one that gets there teaches the flow.

<!-- Written by Toscanini from flow.json. Change the flow in Toscanini Studio, not here. -->

Types of work: New feature (`feature`), Small fix (`small-fix`), Bug fix (`bug-fix`), Review comment (P1, P2, P3) (`review-comment`).

## 1. Plan

These agents run at the same time.

- **Planner** (`toscanini-planner`): Turns the request into situations that must work, before any code.
  - Joins: not for Small fix, Bug fix, Review comment (P1, P2, P3).
  - If it rejects: stop and ask the person.
- **Bug detective** (`toscanini-detective`): Reproduces the problem and finds its cause before anyone fixes it.
  - Joins: not for New feature, Small fix.
  - If it rejects: stop and ask the person.

## 2. Build

Only one of these agents runs: the first that fits, the most specific first. A task that touches folders with different technologies gets one for each folder, and those that change code run one after the other.

- **Node Principal** (`toscanini-node-principal`, changes code): Knows Node deeply. Writes it the way the runtime and the project expect, and notices when something is not.
  - Joins: only for node.
  - If it rejects: stop and ask the person.
- **React Principal** (`toscanini-react-principal`, changes code): Knows React deeply. Builds the screen the way the project expects, for every state and size, and notices when something is not.
  - Joins: only for react.
  - If it rejects: stop and ask the person.

## 3. Review

These agents run at the same time.

- **PR reviewer** (`toscanini-pr-reviewer`): Reviews with the same method Codex uses on the pull request, before the pull request.
  - Joins: always.
  - If it rejects: the task goes back to Build.
- **Scenario hunter** (`toscanini-scenario-hunter`): Walks the situations nobody planned for: second run, new computer, late answer, two sources that disagree.
  - Joins: always.
  - If it rejects: the task goes back to Build.
- **Test checker** (`toscanini-test-checker`): Checks that the tests would fail without the change.
  - Joins: not for Small fix.
  - If it rejects: the task goes back to Build.
- **Data guard** (`toscanini-data-guard`): Protects what people save: nothing lost, nothing seen by someone else, no secret leaving the computer.
  - Joins: only when a file like `scripts/studio.mjs`, `scripts/studio/store.mjs`, `scripts/studio/records.mjs`, `scripts/studio/network.mjs`, `cloud/**`, `server/**`, `web/**`, `**/*sync*`, `**/*auth*`, `**/*.rules` changes.
  - If it rejects: the task goes back to Build.

## 4. Use it

- **QA** (`toscanini-qa`): Uses the real command and the real screen, like a person would.
  - Joins: only when a file like `scripts/**`, `studio/**`, `templates/**`, `skills/**`, `package.json` changes.
  - If it rejects: the task goes back to Build.

## 5. Learn

- **Coach** (`toscanini-coach`): When a P1, P2 or P3 reached a pull request, finds out why the flow missed it and fixes the flow.
  - Joins: not for New feature, Small fix, Bug fix.
  - If it rejects: stop and ask the person.
