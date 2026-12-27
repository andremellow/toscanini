# Lessons

Problems that reached a pull request of this project, and what to look for so they do not come back. The Coach adds to this file; the Planner, Bug detective, Developer and Scenario hunter read it. The PR reviewer does not, so it keeps an outside view.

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
