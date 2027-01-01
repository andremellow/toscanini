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

## What worked before and now fails is not a small problem

This is for everything you noticed, not only for what you already call a finding: also a "difference from the plan", a "residual", a "known limit", or a case that "has a way out". Before you write one of those words, run the same input through main. If main does it right and this change does not, it is a finding, at least a P2, however rare, and more when a secret, lost work or a promise is in it. Rare says how often, not how serious. A way out does not lower it: the person had nothing to do before, and now must first find out what to do. That the plan says it does not lower it either, unless the person was told that it works today and chose to lose it. Whoever writes the question for the person says it in those words: "this works today and stops working with this change", never only "a rare case". To find these, run the same inputs through main and through the change, not only through the last commit. When a rule leaves out or refuses a value because it stands for "none" or "cannot be read", try something real that has exactly that value. When a step is added to an ordered list, or moves in it, every step it now runs before receives something else: try each of them with an input that both match.

From pull request 54, P2. A rule that hides secrets was put ahead of another and left part of a cookie visible that main hid. The PR reviewer had found it before the pull request and called it P3, and the person accepted it as a rare case: the question did not say that main did it right.

Again from pull request 58, P2, with this entry already here. A project whose real name was the word that stood for "no readable name" was refused, and on main it worked. Who built it wrote it down as a difference from the plan, the PR reviewer listed it twice as a residual with a way out, and it was sent on. Nobody called it a finding, and nobody wrote down what main did with it.

## When each fix opens another case, change the way

Count the fixes of the same place, over all the rounds. When the second one also opens a new case, do not write a third of the same kind. Say what makes the cases come back, and choose between another way, going back to what main has, and taking that part out of the change to its own task. Ask also whether the thing is needed at all: what is not sent, saved or shown needs no filter. When the way out changes what the person gets, the person chooses. The new way is new code too: before building it, try on it every case of the earlier rounds.

From the fix of pull request 54, before it was sent again. Three versions of a filter in a row each closed the cases found and opened others. It ended when the rules went back to those of main and the new texts stopped leaving the computer.

## An empty result can have more than one reason

When code reads an empty list, or nothing at all, as "there is none", write down every way it can become empty: there never was one, all were filtered out or turned off, or it could not be read. For each one, say what should happen. When they differ, the code must look at what was there before the filter. Test each reason alone, and never let the empty case quietly take the ordinary path: when the person has turned something off, stop and say so.

From pull request 55, P2. "The flow has no types of work" and "it has types, but none is on" gave the same empty list, so a type that was off ran the main flow. Four reviewers of the branch did not ask what the empty list meant.

## An instruction in a message must work in every state where it appears

A message that says what to do is a promise. Before writing it, list the states in which it can appear: the two sides differ, one cannot be read, something is not committed or pushed, an older branch, a dry run, an edit by hand. In each one, do what the text says, to the letter, until the problem is gone or the next message takes over, and check that nothing is lost on the way. When one text cannot be right in all of them, do not add a sentence for each case: send the person to the command that knows the state, and let that command say the next step.

From the fix of pull request 55, before it was sent again. The text of one refusal came back in four rounds, because each new sentence promised a step that did not work in some state. It ended when `toscanini update`, which knows what differs, said the next step.
