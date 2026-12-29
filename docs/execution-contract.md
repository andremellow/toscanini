# Execution contracts and convergence

> This page is about [the earlier version](earlier-version.md), installed with `toscanini init --classic`. A flow from Studio works differently: see [Using a flow in a project](flows.md).

Every behavioral Toscanini run starts with a lightweight execution contract. The contract is not a second product specification: it is the stable evidence packet shared by Architecture, Implementation, Test Analysis, Code Review, and QA. Before implementation it also freezes direct regression surfaces and the complete executable QA scenario matrix.

Copy the installed template to:

```text
.toscanini/runtime/runs/<run-id>/execution-contract.json
```

It freezes the goal, explicit scope and non-goals, acceptance criteria, architecture invariants, artifact approvals, assurance, an estimated no-orchestration baseline, and finite budgets. Validate it before implementation:

```sh
python3 .toscanini/bin/toscanini_contract.py --run-id <run-id>
```

When Spec Kit is enabled, large work and ambiguous medium work require approved specification, clarification, and plan artifacts. A user can explicitly waive the requirement with a recorded reason; Toscanini may not waive it silently.

## Complete review checkpoints

Code Review and Test Analyst inspect the same stable implementation checkpoint before executable QA. Each role reviews its entire scope and returns all material findings. Toscanini waits for all assigned reviewers, records findings in the run's `finding-ledger.json`, removes duplicates, classifies their cause, shows the consolidated set, and sends one correction batch to the responsible stage. Detection and responsibility are separate: a finding detected by QA can be attributed to an implementation or architecture failure.

Findings remain inside the approved contract. Valid adjacent improvements become follow-ups. A real specification or architecture gap amends and reapproves the contract before implementation continues.

A finding may block only when it cites an approved acceptance criterion, an approved invariant, or demonstrates a direct regression caused by the current diff on a frozen regression surface. Pre-existing defects, general hardening, adjacent workflows, and scenarios invented during QA are non-blocking follow-ups. Adding them to the current delivery requires explicit contract amendment.

Independent approvals are bound to the frozen scope ID and the implementation checkpoint ID. Telemetry distinguishes `independent` review from `directed` remediation. A directed result may close its assigned finding, but it cannot replace an independent gate. Independent QA must report coverage for every frozen `QA-*` scenario, preventing a bounded API check from replacing incomplete browser QA.

## Remediation and final conformance

Remediation verification is directed: it knows which finding IDs must be closed and performs only the smallest causal checks for regressions introduced by the correction. It cannot become a new full audit. The Architect checks architecture conformance once after QA when an architecture artifact exists, reading approved artifacts and final implementation/tests.

Only affected gates reopen after a correction. Unaffected approvals may be retained with an explicit impact reason. Conformance deviations are implementation findings; directed revalidation is limited to architecture-affecting corrections. The completion gate rejects unresolved blockers and exceeded finite budgets:

```sh
python3 .toscanini/bin/toscanini-gate.py --run-id <run-id> --require-contract
```

Fast assurance permits one remediation round and seven specialist starts. Standard permits two rounds and fourteen specialist starts. Critical permits two rounds and seventeen specialist starts; it increases evidence depth, not repetition. Exceeding a budget stops the run for replanning; it never approves incomplete work.

Every completion-gate attempt writes `.toscanini/runtime/runs/<run-id>/execution-report.md`, including an explainable efficiency score, agent starts, rounds, findings, follow-ups, elapsed/baseline ratio, detected-by versus failure-stage attribution, and the final gate result. A blocked or over-budget run still produces the report.

Material findings may include a reusable learning proposal and its intended policy, adapter, agent, or workflow target. Proposals start as `pending`. Toscanini reports them but never applies them automatically; acceptance and application require an explicit user decision and a separate change.

See [architecture workflow](architecture-workflow.md) for schema v3 product-owner approval, author telemetry and final conformance evidence. Historical v2 runs remain readable with their recorded budgets.

## Execution readiness

Before Worker dispatch, complete the [execution readiness assessment](../skills/toscanini-workflow/references/execution-readiness.md) in the contract. Required installations, registry/licence access, services, verification prerequisites and user actions must be resolved in the Worker environment. Architecture approval alone does not mean execution is ready. This applies to new schema v3 contracts; historical v2 contracts remain readable.

## Lock validation to the changed feature

For schema v3, freeze exact project-relative file paths in `validationScope.codeReviewPaths` and the feature/screen scenarios in `validationScope.qaScenarios`. Do not use repository-wide patterns or turn a broad invariant such as “preserve security” into authorization to inspect unrelated features. Expected file paths may be established during planning; material boundary changes require owner approval before review.

QA exercises only those scenarios. Code Review and Test Analyst inspect changed hunks and directly affected behavior within those paths. Reading unchanged dependencies for context and navigating another screen for setup never authorize auditing them. Existing broad verification commands may still run, but unrelated failures require causal attribution before blocking this feature.

In-contract findings from QA require `qaScenarios`; Code Review/Test Analyst findings require `changedPaths`. All require `changeEvidence` connecting the problem to changed behavior or an approved requirement not implemented by this change. The ledger rejects a valid AC/INV citation accompanied by an unrelated scenario/path or missing causal evidence. QA coverage outside the frozen matrix is rejected. Direct regressions must also cite a frozen regression surface; discovering an old defect does not establish regression.

Do not deliberately search for unrelated follow-ups. An incidental observation may be noted briefly as non-blocking, with no investigation or repair. Rejecting an out-of-scope finding means correcting its classification or review evidence, never sending the Worker to fix the unrelated feature. Schema v2 history retains its original evidence shape. These checks enforce declared targets and evidence completeness; judging whether causal evidence is true remains the verifier's responsibility.

Version 0.9.1 adds these scope evidence fields. Existing v3 run reports remain readable; revalidating an existing v3 contract requires supplying the explicit review paths and finding linkage rather than assuming a repository-wide scope.
