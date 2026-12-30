# Lessons

Problems that reached a pull request of this project, and what to look for so they do not come back. The Coach adds to this file; the Planner, the Bug detective, the agents of Build and the Scenario hunter read it. The PR reviewer does not, so it keeps an outside view.

One entry per situation, never per line of code. When a situation comes back, make its entry clearer instead of adding another.

## A choice between two sources must survive the next command

The flow lives in Studio, in the repository, and in this computer's memory of what it last wrote. Any path that writes one of them must leave the memory right for each side. After "keep the repository's", run the next task, the next session and `toscanini update`: nothing may go back until the other side really changes.

From pull request 8, P1. The memory held one value for both sides, so the next task undid the choice.

## A cloned project starts without anything kept on the first computer

`toscanini init` must work when the repository already has its flow and this computer has never seen the project: the project appears in Studio, with the same flow, areas and types of work, and a second `init` changes nothing. Check every command that reads local data for the case where there is none.

From pull request 8, P2. The flow was kept, but the project never entered Studio.

## A late answer must not replace a newer choice

After every `await` in a screen, look again at what the person has chosen, typed or closed meanwhile, and at which callback is being called: the one from when the wait started has old values. Test with a slow answer.

From pull request 9, P2. A search that ended late replaced the skill and the name chosen while waiting.

## A fix is new code, and the next bug is often in it

After a fix, checking that the reported point is closed is not enough. Read the lines the fix changed as if they were a new pull request: make each new step fail, also halfway through, run one command further, and ask who else used what was changed. Whoever found the problem does this, before approving.

From pull request 10. Serious problems appeared twice inside the fixes themselves: a connection that dropped stopped the server, and a deleted record came back.

## An operation in several parts can stop between them

When a save, a sync or a sign in happens in more than one part, ask at each boundary: the second part is refused, or its answer is lost. What did the first part already change, what is the person told, and does doing it again repair it or make a duplicate? Never answer that something is saved before the last part is.

From pull request 10, P1. A save that was too large to send answered that everything was fine, and was lost.

## A limit needs an answer for when it is full

For every new limit of size, count, time or tries: what happens at the limit, how the place is given back, and who else is left out when one person fills it. One refused item must not stop the rest of the batch, and a stranger must not be able to use up what others need.

From pull request 10, P2. Deleting did not give the place back, and one item over the limit blocked all the others.

## Reading does not show what is slow or what two windows see

Two things are found only by using the product. Measure with a lot of data, about a thousand of each thing, and with a large text in one of them. Open the same account in two windows and on two computers, change something in one, wait, and look at the other.

Found before the merge of pull request 10. The code reviewers missed that two windows of one account did not follow each other; only QA saw it.

## A project can still run an older copy of what is shared

A project keeps its own locked copy of the flow and takes a new version only when it accepts it. Anything that counts, lists, warns or deletes across projects must read what each project really runs, not the shared version plus the project's changes. Test with three projects: one up to date, one a version behind, and one with changes of its own. The same goes for a teammate or a skill that changed meanwhile.

From pull request 13, P2. A skill still used by a project that was a version behind disappeared from the list of skills in use. The reviewers read the shared flow and the changes, and no situation asked about the version behind.

## A case handled at one moment must be tried at every other, above all the last

When the same check or action runs at several moments, a case solved in one of them is not solved in the rest. List every moment where it runs, and try the case at each one, also while the last one is still running. Then ask what comes after it to catch the error: after the last step nothing looks again, so what slips there is accepted.

From pull request 40, P2. Files that changed while the last check ran were accepted without another look. A test covered the same case for the check after Build, and eight rounds of review took that test as proof for all of them.

## An answer that is kept can become old

When a verdict, an approval or a "no" from the person is kept, list every later step that can change what it was about. Do not assume that only the first Build edits code. Try a flow with two steps that edit code: after the second one, the answer must be asked again or shown as old.

From pull request 41, P2. A reviewer's confirmed "no" was kept after a later step edited the code again.

## Tests must pass without the variables of this conversation

A test can pass here only because the coding agent sets variables that other places do not have. Before saying that the tests pass, run them also in a clean environment, for example `env -i HOME="$HOME" PATH="$PATH" CI=true` before the project's test command.

From pull request 41. A test that depended on the variables of Claude Code passed locally and failed on GitHub.

## The files of a project can be older than Studio

When something reads the files of a project to judge, count or explain, ask whether they can be older than what the person sees in Studio. A change saved there reaches the files only at the next update. Compare the two first, and when they differ, say so or stop. Test with a flow that was just changed in Studio and that the project has not taken yet.

From pull request 42, P2. The request to validate a flow could judge old files of the project, different from the flow that Studio shows.

## "Nothing broke" is not "it is right"

Before you run a situation, write what should come out: which words, who is named, in what order, with which numbers. Take it from the request and the documentation, not from the code. Then compare the whole output with it. Without this, a wrong name or a wrong order is seen on the screen and still passes.

From the task that makes the agents of the flow really run, before its pull request, P2 and P3. Two problems were run and called right: the work left to the main agent came last, though the flow had it first, and a rejection was said to come from an agent that never ran.

## What is thrown away to compare can be what makes two things different

When code removes or changes part of a name, an address or a path before it compares, list each part that is lost. For each one, look for a case where only that part differs and the two things are not the same. A test with examples where those parts never matter proves nothing about the rest. Test both sides: different ways to write one thing, and two things that differ in only one part. When it is not certain, choose the mistake that the person can see and undo.

From pull request 50, P2. Two repositories on one server, with different ports, were taken for one, and the second one's flow went to the project of the first. The test had only GitHub addresses for what must be the same, and eight rounds of review did not ask about other servers.
