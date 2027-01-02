# Changelog

## Unreleased

- Where Toscanini's hooks see the conversation, only an agent that they saw run counts. The main agent has no command to give its verdict: `toscanini task done --unseen` is gone, and says what replaced it.
- A task in a Git worktree is recorded and protected also when the conversation was opened in the main folder or in another worktree. Before, Toscanini did not find such a task: it could not see its agents, did not stop the main agent from editing code there, and, with the same agent waiting in both folders, could record a verdict in the wrong task. Now an edit is judged by the folder its file is in, and a verdict goes to the task whose brief the agent got, or to none when nobody can tell. An agent that ends after its task was finished, cancelled or left no longer gives its verdict to the next task, also when both are in the same folder. After a task in a worktree is over, the same conversation needs a new task or a skip to edit code there, as in the main folder. [A task in a Git worktree](docs/flows.md#a-task-in-a-git-worktree) has the details.
- Two things that worked stop working, so that a verdict never goes to the wrong task. An agent of a task that is over, used again for a new task, no longer counts there when Toscanini cannot read that it got the new brief. And when the record of the conversation is damaged in one folder, an agent in another folder no longer counts when Toscanini cannot read which brief it got. In both, `toscanini task next` tells the main agent what to do: start the agent again, move the damaged file away first and keep it, and only if that does not help ask you.
- Where no hook sees the agents, such as a conversation in the cloud or Codex before you trust the hooks, `toscanini task done` needs the id of the agent's own run, with `--run <id>`. One run cannot stand for two agents of a task. It is still only the word of the main agent, and Toscanini says so.
- When an agent cannot run, the task asks you, with `toscanini task without <agent> "<why>"`. A yes leaves it out for the rest of the task, or lets the main agent write the code in its place, where the flow has that part. A no means that it has to run. While it waits, History names the agent. The reason and your words are in the report, and in History on the computer where the task ran, while its record is in the project. They do not go to your account, also when your texts do, unless an agent repeats them in its own message: there, and on your other computers, History says which agent it was and what you decided. Where no hook heard you, all of them say that it is the main agent who says that you decided it.
- The report says "After", and no longer "Approved", before your answer to a step that waits for your OK, because you can also have asked for something different there.
- "Every step of the flow passed" appears only when every agent was seen and nobody was left out. Otherwise the end of the task and the report say in one sentence that only the main agent tells how the agents ended, and name them when Toscanini saw others. The work that the main agent did in place of an agent is told apart, and does not count as an agent that ran. `toscanini task start` says it too.
- History shows by an icon, at each verdict, whether Toscanini saw the agent or only the main agent says so, with the reason when you point at it or tap it, also for the tasks you already have. Such a task no longer says "straight through", and neither does one where you left an agent out, or let the main agent do its work. What the main agent said for work it did itself is told as its own words, and Eval does not count it as a run of the agent.
- The last step of a finished task in History says "the task finished", and no longer that it was ready for the PR.
- Every flow a project runs shows in Studio. A repository that comes with its own flow enters Studio with the first task or conversation there, and "Bring in" keeps that flow. When the repository gets another flow, for example with `git pull`, Studio shows it beside the one it has, on the web too, and changes nothing by itself: "Use it here", in Projects, or `toscanini update --from project` chooses it for both sides, and says which folders, types of work and test commands of Studio it replaces. In a repository with several projects, `toscanini init` connects the one of the folder where you run it. A flow only for one project can be opened for all with "Use in other projects".
- `toscanini update` and `toscanini init` no longer say that the repository has a different flow when the only difference is who of the team an agent is. A teammate of another person, which your Studio does not have, stays in `flow.json` when you change the flow in Studio. Your own teammates stay linked when you choose the flow of the repository, and the choice names the ones who do not because the repository has another text for them.
- A type of work can use its own flow: in Projects, "Different flow for a type" gives Bug fix, for example, another flow than New feature. A type always has one flow, and the types you do not touch go on with the main one. With one flow, the files of a project stay the same. [A flow for a type of work](docs/flows.md#a-flow-for-a-type-of-work) has the details.
- When you change `.toscanini/flows/types.json` by hand and a part of it does not count, such as a type that the main flow does not have, Toscanini says which part and why, in the task, in `toscanini update`, `init` and `doctor`, and in Projects. Nothing that you wrote there leaves the file without a word: an update that takes it out, also because Studio has something else now or with `--force`, names it and keeps a copy of the file in `.toscanini/runtime/types.json`. When the whole file cannot be used, for example because a comma is missing or a merge conflict was left in it, Toscanini says what is wrong and in which line. The task says it for `flow.json` too.
- Each flow says what sends a task back: only P1, P1 and P2, or everything. A less serious problem does not hold the task: the report has it under "What was left", in the last message of the agent that found it, with the most serious level in it. History shows such a rejection with a grey cross, and not a red one. Each flow also says how many times a task goes back by itself before it stops and asks you, from 0 to 10, in the whole task. Small Team and the Toscanini Flow start with P1 and P2, and 3 times. A flow you already have works as before until you choose, in Studio. [What sends a task back](docs/flows.md#what-sends-a-task-back) has the details.
- An earlier version of Toscanini does not know what sends a task back, so upgrade every computer that uses the same account, and your own server first. With an account, the choice stays when an earlier version saves the flow or a project. It can be missing after two computers changed the same flow at the same time: see [What sends a task back](docs/flows.md#what-sends-a-task-back).
- Flows says which projects use each flow, for which types of work, and links to each project that changed something only there. In Projects, a line in place of the buttons under Work says which types use the flow, and turning a type off is now "Not used here". Studio asks you first when a choice, "Update this project" or "Apply to projects" would stop using changes made only in a project.
- `toscanini task start` begins with the type of work and the flow, and asks the coding agent to tell you both, so you can correct the type early. A type that is off in the project says which other ones there are.
- An earlier version of Toscanini runs only the main flow of a project, and keeps the others where they are. Upgrade every computer that uses the same account. If you run Studio on your own server, upgrade it first: with it, the account gives the other flows back when an earlier version saves the project.
- History: titles and texts can go to your account for only one project. Choose it in History and turn on its texts, or run `toscanini history texts on --project NAME` in a terminal. The other projects go on sending only numbers. Version 0.11.0 and earlier do not know `--project` here and take it as all projects, so upgrade before you use it.
- History says "you" only for an answer that Toscanini saw you give. For the others it says that the main agent gave it, and an older record says neither. For a task that you brought in with `toscanini history add`, add the same folder again to correct it, on the computer where you added it before.
- When only the numbers of a task came to the web or to another computer, History says at once that its name and the reasons, or its texts when nothing was rejected, are on the computer that sent it, and how to see them: above the list, with how many tasks are like that, at the top of the task, and where you click a ✗. In the list the date of such a task is no longer in bold, as if it was a name. Every task says which flow it ran, and whether Studio has a flow with that name.
- A click on a ✗, or on any step of a task in History, brings what was said there into sight, also on a wide screen. It is right under the steps. What an agent wrote is shown whole, without a scroll of its own, and its Markdown is shown as it is meant: bold, headings, lists and code. Each problem has its level, such as P1, in front.
- In a task, the drawing of the whole flow is under what was said, and closed until you open it. This browser remembers if you left it open.
- When several agents recorded exactly the same words, History shows them once, under all their names.
- Tasks that run in the cloud go to your history by themselves. On the web, in Account, mark the projects, press "Get the key" and paste its line in the cloud environment. It is one key for all of them, and you can change its projects later without touching the cloud. The key only adds to the history of its projects, without titles or texts, and you disconnect it like a computer. `docs/web.md` has the details.
- On the web, Account is now a page of Studio: your computers, the keys for the cloud and how to delete the account. "Sign out" is there too. The pages to connect a computer and to delete the account have the same look.
- The pages to connect a computer and to delete an account now name the account, and act only on that one, also when another one was opened meanwhile in the same browser.
- The community list has one more skill, OpenSpec check: it checks that the finished code matches its OpenSpec change. It needs `openspec` 2.5.0 or later and a project set up with it, and it only advises, so say in the agent's instructions when to reject. OpenSpec proposal, already there, points to the same version of OpenSpec, with the same text as before.
- The community list has 11 more skills, so that each step has more to choose from. Spec and Review: Spec Kit, our own, which uses the GitHub Spec Kit that your project already has. Tests first: one by Addy Osmani. Build: Kotlin, PHP, Django, Ruby and Elixir. Journeys: Cypress, real APIs, Android Journeys, and mobile apps with Appium, Detox or Maestro. Each skill shows the day it was checked, and searching for "TDD" finds the three for tests first.
- `toscanini init` and Studio now suggest a skill for Kotlin, PHP, Django, Ruby and Elixir too.
- A task links to its pull request and to its conversation. Your coding agent adds them with `toscanini task link <address>`, also after the task is over, and History opens them. The rules of your project ask for it: `toscanini update`, or the next task, brings them. Links stay on this computer, and go to your account only when titles and texts do. A computer that already sends those sends links too.
- History shows what runs now first, under "Running now": whether it is working or waits for you, also with a question in the middle of a step, the step and who is in it, or that the main agent does the work of an agent, where it runs, and when it was last heard of. On a computer History opens on it, at the step where it is. After 24 hours without news, a task that never ended goes to the others, under "Earlier", in grey.
- History on a phone, or in a small window, opens what you choose in a panel that comes from the side, over the list. Its button, Back, Escape or a tap beside it closes it, and the list is where you left it, with that task marked. What you were writing about a lesson is still there when you open it again. So History opens there on the list, with what runs now first. Before, a task opened under the whole list.
- On a computer, the list of History and the task each have their own scroll. A task far down the list is seen from its top, and the list stays where it is, with the choice of the project at its top.
- With Node 24, the history of a task in the cloud arrives also through a proxy. Before, it sometimes did not, and the note said that the address could not be reached.
- A command no longer stops with "database is locked" when it starts at the same moment as another one, or while Studio opens or closes.
- With the texts on, the reason of a rejection arrives whole in your account, on the web and on your other computers. Before, in a large task every text was cut, also after 300 characters. When a task is still too large, over 70,000 bytes, what approved is cut first, the longest first, and the rejections only when that is not enough. The tasks that are already in your account become whole by themselves, the next time the computer where they ran syncs, if their folder is still there. A computer or a server with an earlier version goes on working, and shows the first 4,000 characters of each text until you upgrade it. An earlier version on the same computer, such as a Mac app that is not upgraded yet, can still cut a text in your account again, and this version makes it whole at its next sync.
- The Instructions tab of an agent says what each text is for. What a teammate brings from the team, to every flow, is under "In every flow", as text that you only read there, with a link to edit it in Team. Below it is the text only for that agent in that step, under a title with the name of the step, for example "Only in Review, in this flow".

## 0.11.0

- Before and after, in each step and each agent: an instruction the agent reads, and what Toscanini itself runs, the project's tests or a command of yours. When a check after a step fails, the task goes back to who edits the code and comes through the next steps again, whatever the agents said. The report says what ran, or that nothing did. Before, a task could end as approved with the project's tests failing.
- The two flows that come with Toscanini run the project's tests after Build. A flow you already have stays as it is: in Studio, open its Build step and tick "Run the project's tests" under After. If Studio then shows "Apply to projects", press it too. Toscanini asks you before it runs a command for the first time on each computer, and again when it changes.
- Your coding agent says how the tests of each folder run, and its technologies by any name, so no language is special. `toscanini init` ends with the question, a project that never answered gets it in its next task, and each task ends by checking that it is still right. `toscanini tests` does it at any time, and Studio shows the commands in the settings of the project, where you can change them.
- Studio: a step opens in the side panel, like an agent, and not in a window. It shows the step in order: before, who works in it, after, and your OK. Upgrade every computer that uses the same account: an earlier version does not show or run what comes before and after.
- What the agents reject, and a check that fails, becomes suggested lessons. When such a task ends, your coding agent looks at it with `toscanini task learn` and suggests up to three lessons, or says that nothing repeats. Nothing changes until you decide in Studio, in History: only this project, every project where that teammate works, edit it, or discard it. An agent that is not in your team yet joins it when you accept. Suggestions stay on the computer where they were made. `docs/flows.md` says more.
- `toscanini history missed <task> --proposed "<agent>=<lesson>"` suggests that lesson too, and the problem shows it as in use after you accept it. The words are also part of the texts of that problem, and go to your account only when you turned those on.
- There is a simpler flow to start with: Small Team, with Developer, Code review and QA, each with a skill. A new Studio has it beside the Toscanini Flow, and `toscanini init` offers it first.
- The Toscanini Flow asks only who the work needs. A small fix brings four agents and a bug fix five, where both brought eight, or ten with a screen. Only a new feature gets a spec and a plan that waits for your OK, and Journey joins only when a screen changes. App Journey still joins every new feature of a phone app. A flow you already have stays as it is: to get the new one, choose New flow in Studio.
- `toscanini init` suggests a skill for the technology of the project to the agent that writes the code, and adds it only if you say yes. Studio shows the same suggestion in the agent, inside a project. The skill counts only for that project.
- Agents that join if screens, the database or payments change do not depend on file names anymore. The spec answers with a reason, and a reviewer checks each "no" in the finished code. An agent can also call one that would stay out.
- `toscanini task next`, the report and History say why each agent joined, not only why the others stayed out.
- What came from the main branch during a task, by a merge, a pull or a rebase, does not count as changed by the task.
- A task with only files outside every registered folder, such as a document, does not call the agents for one technology in a step that edits no code, like Review or QA. A Review with only such agents has nobody then: keep one for any technology to have those changes reviewed.
- A task no longer asks which files will change for a step where only agents that are off for its type of work depend on it.
- "Validate my flow", in Studio, writes a request for your own Codex or Claude Code: it reads the flow, the skills and what ran, and says who joins for nothing, who is missing and which skills do not fit. Toscanini calls no AI, and nothing changes without you.
- "Worth a look" says when an agent joins for any technology and all its skills are for others, and when a flow with specialists has nobody for a technology of the project.
- Studio takes any name for a technology, on an agent and on a folder of a project. The ready names are only suggestions, so a language Studio never heard of works like the others.
- Studio: Skills looks like the list on toscanini.dev. It has the faces, the stars, the day of the last change, what each skill helps with and the order. A click opens the page of the skill, with its license, its files, who uses it and its whole text, easier to read.
- The same list opens wherever a skill is chosen: for a new teammate, for a new agent, or to add or change a skill. What is chosen stays in sight beside the list with all its details, and on a phone it opens over the list. To change a skill, the window opens on the one in use.
- A new skill comes with Toscanini, Scenario review: a reviewer walks the situations a change must survive, such as a second run, another computer, an answer that arrives late, a limit that fills up and a fix that breaks something else.
- `toscanini init --flow` says, before it writes, that a project with changes of its own leaves them behind when it goes to another flow.
- The flows for Laravel and iPhone in the community have a skill for every agent, and say they are by Toscanini.
- A new computer that signs in to an account with flows takes those, and the ones it came with leave if nobody edited or used them. Before, only the Studio on the web did this with a flow of another name.
- On the web, a flow made from a ready-made one and not edited is kept. Before, a copy of the Toscanini Flow could be gone on the next visit.
- This repository is developed with Toscanini itself. Its flow, "Toscanini on Toscanini", is in `.toscanini`, and `.toscanini/lessons.md` keeps what reached a pull request and what to look for next time.

## 0.10.9

- History goes with your account: on every computer, on the web and on a phone, you see which agents ran in each task, their verdicts, times and tokens, and how many problems got through. It keeps the newest 120 tasks, also after their record in the project is gone.
- Titles, and what you and the agents wrote, stay on the computer where the task ran. They go to your account only when you say so: `toscanini login` asks, `toscanini upgrade` and Studio tell whoever is already connected, and `toscanini history texts on` or `off` changes it. Off takes them out of the account again. The server keeps no text without that yes. `docs/web.md` says exactly what goes.
- History shows who ran and who did not, with the time of each agent and, in Claude Code, its tokens.
- Eval, in History: what got through the flow and was found later, why, which agents should have seen it, and what was learned. `toscanini history missed <task>` records it, and `toscanini history add <folder>` brings in tasks that ran somewhere else. The Toscanini skill tells your coding agent how. That skill is written again by `toscanini setup`, which `toscanini upgrade` runs.
- Studio fills the screen it is on. The flow grows until it fits the window, in width and in height, and on a big monitor the whole page is drawn larger. The buttons in the corner of the flow zoom in and out, and so does pinching on a trackpad, or scrolling with ⌘ or Ctrl held. Drag an empty part of the flow to move around, and press Fit to see all of it again.
- A verdict that a subagent hands back with Claude Code's `SubagentHandback` tool, used in auto mode, is recorded as seen. Before, the task stayed in the same step. A report handed back without a verdict is asked for one. Projects get the new hook with `toscanini update`, or by themselves with the first task after the upgrade.
- `toscanini task start` warns when Toscanini did not see the conversation start, for example when it is older than `toscanini init`: the agents of the project may not be loaded there. It says how to go on, and stops nothing.
- When a task comes back, everybody who checks it reads who found what since they last looked, and which files the fix changed, with a command that shows the difference, new files too. Before, only who rejected read what was found, and nobody saw what the fix changed. Toscanini keeps the changed files of each step as loose objects in the project's Git folder, up to 2,000 files and 50 MB, and does not touch your branches or what you prepared for a commit.
- What one step found stays in the brief until that step passes, also when another step rejects after it.
- In a "Pick one" Build with an agent for each folder, each developer reads which findings are first for the others, and still fixes whatever they say about its own folders. A finding from an agent that checks none of their folders goes to all.
- A task started with a `--session` that is not this conversation warns at once, with the command that solves it. When a task is open under another session, the refusal of an edit and of `toscanini task` names it.
- `toscanini task take <id>` gives an open task to this conversation, with what was already done, and the report says so. It is only for the conversation's own work, started under a wrong session or before the conversation was cleared. `toscanini task list` shows the session of each task.
- `toscanini task take <id>` also goes on with a task that this conversation left with `toscanini task skip`, and the flow applies again. After a skip, an open task that belongs to no session no longer brings the flow back by itself. The refusals and `toscanini task next` name the task that was left, with the command to take it, to use only if the person asks. A skip with an invented `--session`, one that is not this conversation and that Toscanini has not seen, is refused, because it had no effect. For another conversation that Toscanini has seen, the skip works and says which session it is for. After `take`, a task that waits for the person needs a new answer: what they said before does not count.
- A planned folder with registered folders inside also calls the agent of the folder around it. With Node for the whole project and Swift in `packages/ios`, `toscanini task files packages` now brings both. Before, only Swift joined.
- When product code changes in a step where no agent changes code, for example by a shell command, `toscanini task next` says which files, and the report keeps it with the step. It stops nothing and does not say who did it. Of a repository inside the project the report says that it is not known.
- A task in the project that cannot be read no longer lets edits through or stops the other tasks. When it is the task of the conversation, the edit is refused with the reason.
- Studio: History shows every task the projects on this computer ran. It has the path from agent to agent, each time the task went back and why, how long each step took and how long it waited for you. Pointing at a step lights the same path in the drawing of the flow, as the flow was when the task started. Tasks in other working copies of a project (Git worktrees) are there too.
- The icon is the conductor, our logo, and not a small face: in the Mac app, in the browser tab of Studio and of the website, and on a phone's home screen. An app you already made gets it when you make it again.
- Each new version is a release on GitHub, with Toscanini Studio for Mac ready to download, for Macs with Apple silicon. The text of the release says how to open it the first time, because Apple did not notarize it.
- Lessons written at the same moment keep the order they were written in.
- The README and the website say the same: install from npm, what a flow does, and what Toscanini does not check, such as the evidence of an agent. The version with fixed agents has its own page, `docs/earlier-version.md`.
- What you answer when a task waits for you is recorded with only your own words. In a conversation of a claude.ai project, the message of the coordinator around them stays out, and a message with nothing of yours is not an answer. When you wrote several messages, the last one with the words the coding agent quoted is kept, whole, and not the earlier ones about something else.

## 0.10.8

- Studio on the web: a person can delete their account, in Account. Everything of it on the web goes, and their computers keep what they have.
- The specialist follows the folders a task touches. In a "Pick one" step, a project with Laravel, Swift and Kotlin in different folders gets the agent for the folder of the files, and a task in two folders gets one for each, in turn when they change code. The brief of each one says which folders are theirs. When the task goes back to Build, the files that changed count beside the planned ones. Before, the first specialist of the list always joined. Studio shows the same.
- A file outside the folders with a technology, such as `docs/protocol.md`, brings the general agents and not the specialists, unless a specialist has a file pattern that matches it. When a task touches only such files and nobody else could join a step, any technology counts there, so the step is not passed over.
- When a step depends on technology and the files can change who joins, Toscanini asks first which files will change. This is so when the project has more than one technology, or has one that is not for the whole project and the step also has a general agent. It says the folders it knows, with their technology, and where to add one.
- Toscanini also finds the technologies inside a folder that has one of its own, such as `odkey/ios` beside `odkey/package.json`. Flutter and React Native folders stay whole, and a module of a Kotlin project counts as Kotlin.
- It looks three folders down, so `odkey/ios/App` and `odkey/sdk/laravel` are found. The third level counts only inside folders that have no technology of their own and are not samples.
- A package made for Laravel, with `illuminate/*` or `orchestra/testbench` in `composer.json`, counts as Laravel and not as PHP.
- `toscanini task files odkey/android` now matches a pattern like `odkey/android/**` without the last slash, also for a folder that does not exist yet. A full path, a path typed inside a folder of the project and a pattern like `odkey/**` work too, and a path outside the project is refused.
- Studio can be a Mac app, made with Electron: `desktop/README.md`. It has its own window, and tells you when a task starts to wait for you. It is not part of what is installed on a computer.

## 0.10.7

- Ask your coding agent for a skill for an agent: it searches the community list with `toscanini skills search`, compares what each one does, its license and its scripts, and suggests one. You add it in Studio. `toscanini skills show` gives the text of one, and `toscanini skills list`, also at toscanini.dev/skills.txt, gives all.
- An agent or a teammate can follow many skills. Each counts always, only for one technology, or where no skill for a technology fits. Upgrade every computer that uses the same account: an earlier version drops the additional skills when it saves.
- Studio: every skill shows its text, its link on GitHub and who uses it, in a flow, in Team and in Skills.
- Studio: the community list has 113 skills, with filters by technology and by subject, and a link to suggest one.
- Studio: a button in Flows shows the drawing of a flow.
- The ready-made flow gives a skill to every agent. A flow you already have stays as it is.
- A project gets copies only of the skills that count for its technologies. `toscanini update` says again which skill could not be copied.
- A skill copy changed by hand in a project stays, with its whole folder, also after more updates and when its technology leaves the project. Before, it could be deleted or given to another skill. `--force` names every skill file it replaces or removes. The automatic update before a task says which files stayed, which skills were removed and which could not be copied.
- Two agents can follow different versions of the same skill.
- Studio: picking a skill opens on the community list, a search shows first the skills with that name, and one that is already there is pointed out.
- Two agents that change code in the same step now run one after the other, as Studio says. Before, the task told the coding agent to start them at the same time.

## 0.10.6

- Install from npm: `npm install -g maestro-toscanini`. The package has only what a computer needs, without the server on the web and the big picture.
- `toscanini upgrade` uses npm when no other place was given, and says where the new version comes from. `--from npm` goes back from GitHub or a file, and installing again by hand counts more than a place chosen before. Earlier versions remembered GitHub after any upgrade: on those computers, run `toscanini upgrade --from npm` once, or install from npm by hand.
- Publishing is refused when the versions disagree, a file is not committed, or Studio's page is not built from its source: `docs/releasing.md`.
- Studio can run on a server, behind a WorkOS login: `docs/web.md`. Each person only sees what is theirs. What is there is kept in Firestore. The website can be on the same server, at its own address.
- The website, with the list of skills, is in `site/`. It is not part of what is installed on a computer.
- `toscanini login` keeps Studio on a computer equal to the one on the web, both ways. Without it nothing leaves the computer.
- Studio: an answer that takes long no longer takes back what was typed meanwhile. When something was also changed elsewhere, the page asks which one stays.
- An agent can have at most 40 skills.
- Studio and the website answer soon, however long a link, an address, a name or a date is, however many agents are the same teammate, and however much comes back after it was deleted. In an account on the web, each agent and each step counts as 500 bytes more than its text. A link to GitHub can have at most 2,000 characters.
- Studio works on a phone: the flow goes from top to bottom, an agent opens over the whole screen, and everything can be done by touch, without a mouse or dragging.
- `toscanini remove`, `update` and `doctor` use the project named in `--target=PATH`. Before, only `--target PATH` worked, and the other form changed the project of the current folder.
- The commands of the earlier version accept `--target=PATH` too.
- An empty `--target` is refused in every command. Before, some commands used the current folder.
- When `--target` is given twice, `remove`, `update` and `doctor` use the last one, like the other commands. Before, they used the first.
- `toscanini remove`, `update`, `doctor` and `task` stop at the top of the Git repository they run in. A repository, worktree or submodule inside another project no longer uses the outer project's flow.
- `toscanini remove` shows the folder it works on, and in a terminal it asks first. `--yes` skips the question.
- When the project changes while `remove` or `init` waits for an answer, nothing is changed, and a message says to run it again. With `--force`, the files it shows are replaced as they are at that moment.
- `toscanini update` in a folder without Toscanini says so. Before, it installed the earlier version there.
- Files stay inside the project. The flow, the lock, the tasks and the earlier version's manifest that come with a repository are checked before they are used, and links that lead out of the project are refused with a message. A personal `CLAUDE.local.md` may still be a link.
- `toscanini init` changes Studio only after the yes, and after the files are written. What it shows before the question, and with `--dry-run`, is what it writes, with what each teammate brings.
- A task that is running keeps the agents it needs, with their skills, when the flow of the project changes. They go away with the next task or update after it ends. Before, they were deleted and the task could not go on. This counts also for a task that starts while another conversation updates the project.
- A `CLAUDE.md` that is a link to `AGENTS.md`, or any other file you share with Toscanini that is a link inside the project, stays a link, and the file it leads to gets the text once. `remove` takes Toscanini's part out of that file too. When nothing is left, the link goes and the file it leads to stays, empty.
- When `.claude/settings.json` and `.codex/hooks.json` are one file through a link, it stays so while one coding agent is used. With both, the link becomes a file of its own, so neither runs the hooks of the other. What you had in the file stays in both.
- When a file of Toscanini's own, such as an agent, or the folder of a skill is a link, only the link is replaced or removed, never what it leads to. Where `.toscanini/skills` itself is a link, a skill that was already there stays yours.
- When only the `SKILL.md` of a skill on this computer is a link, a project gets its text and the files of the skill's own folder, and nothing from the folder it leads to. References that are only there do not come. A skill folder that is a link still comes whole.
- `toscanini task files` with a folder or `.` brings in every agent that is for files that can be in it. Before, agents that join by file patterns stayed out. A path that is not there yet is a file when its name ends like one, as `page.tsx`. With `/` at the end it is always a folder.
- `toscanini task files` in a subfolder: a name that can be meant from there and from the top of the project counts both ways, so nobody who is for one of them stays out.
- A file that had changes before a task and is put back or deleted during it counts as changed by the task. One that is only ignored by Git now does not.

## 0.10.5

- Studio: a slow search for skills in a repository no longer replaces the skill or the name you chose while waiting.

## 0.10.4

- Studio: a skill found in a repository is picked at once when it is the only one, and the window always says which skill was picked. Adding without one is now said on the button.
- Studio: the window to pick a skill shows the names again when it opens from Team or from an agent.
- Studio: members of a team are called teammates.

## 0.10.3

- Install from GitHub with one command: `npm install -g --allow-git=root github:andremellow/toscanini`. Studio's built page is now part of the repository.
- `toscanini upgrade` uses GitHub when no other source was given. `--from github#name` follows a branch or tag.

## 0.10.2

- A step can wait for the person's OK. The task stops after its agents finish, and goes on only after a message from the person.
- After an upgrade, the next task also refreshes the project's files. In Codex, trust the hooks again with `/hooks`.

## 0.10.1

- Codex starts the flow's own agents: their names have no hyphens there, and each task says how to start them. A brief can also turn a general helper into the agent it is for.
- The flow is checked against Studio when a conversation starts, because Codex keeps commands away from the home folder.
- What a person of the team has learned goes into the brief of each task. It stays on this computer.

## 0.10.0

- Add `toscanini studio`: a local visual editor for a global flow, each project's own changes, and the skills of every agent. Everything is saved in `~/.toscanini/toscanini.db`.
- `toscanini init` now uses a flow from Studio in a project, for Claude Code and Codex, and `toscanini task` takes each request through its steps. The installer with fixed agents is `toscanini init --classic`; its other commands did not change.
- Add `toscanini update`, `doctor` and `remove` for projects with a flow, and `toscanini setup` and `upgrade` for the computer.
- Node 20 or newer is required.

## 0.9.1

- Lock validation to the changed feature: exact review paths, approved QA scenarios and causal finding evidence; reject unauthorized QA coverage and unrelated in-contract findings.

## 0.9.0

- Check execution prerequisites during planning and gate Worker start on resolved, evidenced dependencies, access, services, verification and permissions. Preserve architecture-only approval independently of operational readiness.

- Require per-repository framework/reference suitability evidence and explicit decisions for material deviations before architecture approval; consult available Laravel Boost guidance and keep TDD strategy separate.

- Move architecture approval directly to the product owner; retire the document reviewer, add Architect conformance after QA and migrate existing installations.
- Expand the Architect output contract and ship schema v3 with 7/14/17 specialist ceilings in version 0.9.0.

## Earlier changes

- Fix Markdown fragment navigation using stable heading anchors with duplicate and Unicode support.

- Add manifest-driven document reports with immutable Markdown snapshots, document/version navigation, sandboxed rendering and optional loopback serving.

- Validate selected execution contracts in generic projects, respect Laravel adapter opt-outs, reject ledger references outside the frozen contract, and install Specification Reviewer during legacy migration.

- Tune the Spec Kit adapter for unlimited material clarification, concrete rule scenarios, and scenario-to-test evidence without additional mandatory review loops.
- Add optional pre-implementation discovery to Test Analyst and preserve upstream Spec Kit commands.

- Replaced unlimited critical-assurance loops with a two-batch, 18-specialist stop-and-replan budget.
- Added an explainable execution-efficiency score based on elapsed/baseline ratio, repeated starts, remediation batches, late findings, and scope drift.
- Separated the specialist that detects a finding from the workflow stage that should have prevented it.
- Added user-approved learning proposals to execution reports; learnings are never applied automatically.
- Blocked repeated whole-scope reviews and new blocker families discovered during final review from starting open-ended correction loops.
- Bound independent approvals to stable scope and implementation checkpoint IDs.
- Prevented directed reviews and partial QA coverage from replacing full independent gates.
- Counted actual remediation batches instead of interpreting the highest round number as the budget usage.
- Froze validation and QA scope before implementation and made blocking findings prove their contractual basis.
- Restricted remediation checks to assigned findings and direct regressions introduced by the remediation delta.
- Added an automatic execution quality and efficiency report to every completion-gate attempt.
- Added adapter-owned, read-only project diagnostics through `toscanini analyze`.
- Added a visible `toscanini verify` preflight for Spec Kit approvals and Laravel Boost policy.
- Added an independent Specification Reviewer specialist.
- Added `toscanini version` to compare the CLI and project installation versions.
- Made the core independent from Laravel and Spec Kit.
- Added opt-in `laravel`, `spec-kit`, and evidence-based `auto` adapters.
- Added per-agent installation controls and community extension packs.
- Added an interactive Node CLI with incremental adapter and agent management.
- Made the current directory the documented and tested default CLI target.
- Added the optional `terminal-ui` adapter and responsive ANSI command center with live Codex App Server thread status.
- Added an independent Test Analyst gate and made QA a code-independent runtime role that validates representative data through the executable UI/API.
- Added a run-scoped deterministic completion gate so missing or stale specialist approvals block completion.
- Required neutral zero-history review contexts and made inherited-context approvals fail the completion gate.
- Expanded community documentation, architecture diagrams, and contribution guidance.

## 0.1.0 - 2026-08-31

- Initial plugin, project installer, specialist agents, verification workflow, fixtures, and local observability dashboard.
