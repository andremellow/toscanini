# Studio on the web

`npm start` runs Studio on a server, behind a login. It never reads folders of that server, and it is not needed to use Toscanini on a computer.

What a person has there is kept in Firestore: flows, team, lessons and projects. Without the Firebase key it is only a trial, and forgets everything when the server stops.

## The same on a computer

`toscanini login` opens a page on the web. Compare the code, say yes, and that computer is connected. The link works once, for one account. `/auth/computers` shows the connected computers and disconnects them. Everything already in its Studio goes up, and from then on both sides are the same:

- A change on the web reaches the computer at once while Studio is open there, and at the start of the next task when it is not. Nobody keeps asking: Firestore tells the open page that there is news, and only then it is fetched, once.
- A change on the computer goes up when it is saved. Without internet everything keeps working, and goes up later.
- When the same thing was changed in both places, both stay: the one from here becomes a copy with its own name. For a project, the shared one is in use and Studio asks which one stays. On the web, the page asks before it saves. An edit wins over a deletion, and what it needs comes back with it.
- Where a project is on the computer, and its code, never go to the web. The names of the folders inside a project that have a technology, like `api`, do.
- Of what ran, only what can be counted goes: the type of work and the dates of each task, the names and looks of the steps and agents, the verdicts, which rejections did not send the task back, how often a task went back, whether Toscanini saw each answer of the person, times and tokens, and of each problem that got through its level, its date, the agents that did not see it and how many lessons it left and which of them are in use. The title of the task, what the agents and the person wrote, the links of the task, the words of a problem and its link stay on the computer where it ran. The commands Toscanini runs before and after a step, and what they printed, do not go with the history, also with the yes below. There History shows all of it. On the web and on the other computers a task is told by its type and when it started.
- Titles, links and texts go too only when a person says so. The yes is for what ran on that computer, for that account, and until `toscanini logout`: at `toscanini login`, in Studio, in History under "Texts of what runs here stay on this computer", or with `toscanini history texts on` in a terminal, which a coding agent cannot answer. It can also be for only one project: choose the project in History first, or add `--project NAME`. The other projects go on sending only what can be counted. While all projects are on, one of them cannot be turned off alone: turn all off first, and then turn on the ones you want. Agents quote real things when they find a problem, so a text can have the data of a customer. Think of that before you say yes, above all with the code of a company. Before a text goes, Toscanini takes out blocks and lines of code, code between backticks, the folders of a full path, and what looks like a password, a key, an email, a phone, a card or a document number. It goes by how the text looks and is not perfect: a name, an address, a bit of code inside a sentence or a secret that nothing names can still go. When an agent cannot run and you are asked about it with `toscanini task without`, the reason and what you write about it never go, also after this yes. The same for why you stop the task while it asks. In their place Toscanini says which agent it was, what you decided, and that the words stayed in the record of the task, on the computer where it ran. That record stays in the project for about 30 days, and Studio keeps no copy of them. An agent that repeats them in its own message still sends them, as part of that message.
- `toscanini history texts off`, or the same switch, takes the texts of that computer out of the account again, and out of the other computers and the web when they next sync. With one project chosen, or with `--project NAME`, it does that only for the project. On the web, "Take the texts out of my account" in History does it for all projects and all computers at once, and each one stops sending when it next syncs. The computer where a task ran always keeps its own, except what was written about an agent that cannot run, which goes away with the record of the task. The server also takes the texts out of what a computer sends without that yes, such as one with an earlier version. An earlier version on the same computer, such as an older Mac app, does not know a yes for one project: it takes the texts out of the account each time it syncs, and this version puts them back. One that does not know links can leave them out of what is in the account, and then the web and your other computers do not show them until the task changes. The computer with the task still does. Keep the same version everywhere, on all your computers. Removing the project in Studio, or the account, removes all of this from the account. The yes for one project ends with the project, also when the project comes back later.
- Lessons that your coding agent suggested, why, and what you decided about each one stay on the computer where they were suggested, and are never on the web, also after a yes for the texts. The exception is a lesson that came with a problem that got through: that it is in use goes with the numbers of that problem, so your other computers count it, without its words, until that problem is told again, on this computer or on another one: then they count from what was told that time. The lesson itself stays in use. The words are also part of the texts of that problem, and go to your account only after that yes. When you accept a lesson, it goes with your other lessons, with or without a yes for the texts.
- The newest 120 tasks and 200 problems stay. A new one takes the place of the oldest.
- What comes before and after an agent or a step goes up with the flow, commands too, and the test commands of a project. A yes to run a command does not: each computer asks for its own. A version of Toscanini from before this does not know these fields and leaves them out when it saves. The shared copy notices and puts them back. While somebody goes on typing in that earlier version, it can keep a copy of the flow called "(from this computer)", without these fields. So update every computer of the account. On a computer without an account, an earlier version that saves a project leaves these fields out for good.
- The flows that some types of work use in a project go up with the project too. An earlier version shows and changes only the main one, and leaves the others out when it saves the project. The shared copy puts them back, for the types that are still on, when the server runs this version, so upgrade the server before the computers. When the earlier version turns a type off, or chooses as the main flow the one that a type uses, that counts. On a server of an earlier version, or on a computer without an account, an earlier version that saves the project leaves them out for good.
- What was synced with one account goes to another one only after a yes in the terminal.
- On a second computer, `toscanini init` in a terminal asks if the folder is one of the projects that came from the first. Without a terminal, `--project NAME` connects it and `--project new` keeps them apart.

`toscanini logout` disconnects the computer and leaves everything there.

## A key for the cloud

A machine in the cloud should not have your login. In Account (`/auth/computers`), choose a project, press "Make a key" and paste the line it shows in the environment variables of the cloud environment:

```
TOSCANINI_HISTORY_KEY=shop:<secret>
```

From then on, the tasks of that repository that run there show in History, on your computers and on the web. Only what can be counted goes, as listed above, whatever you chose for the texts of a computer.

- The key only adds to the history of that project. It reads nothing, deletes nothing, and changes only what it added itself. When a computer writes one of those records, the key leaves it alone. Taking the texts out on the web changes nothing for the key: it goes on with the tasks it added.
- The line is shown once, with the code this key has in Account, and the server keeps only its fingerprint. "Disconnect" in Account cancels a key at once, and what it added stays. A key counts as one of the 20 computers, and an account has at most 5 keys.
- The cloud environment has to allow the address of Studio, `studio.toscanini.dev`. For another address, also set `TOSCANINI_URL` there. A proxy in `HTTPS_PROXY` is used, and `NO_PROXY` is respected.
- The name before the `:` must be the one of the repository: the last part of its Git `origin`, or else its main folder. For a project in a folder of a repository, it is the name of that folder. You can change that name in the line. For several projects, put their keys in the same variable with a space between them.
- The machine needs a version of Toscanini that knows keys. On a computer that is signed in, the login is used and the key is not.
- Tasks go with `toscanini task next`, `ask`, `answer`, `without` and `cancel`, and problems with `toscanini history missed`. A link stays on that machine, in the record of the task, and arrives when the folder is added on a computer. Each command tries once, for 4 seconds at most, also when the name of the server is not answered, and never stops the work. An open task that only took longer goes once a minute at most. What did not go goes with the next command. When the machine disappears before that, its last state is lost.
- Tasks that are still in the checkout when you add the key go too. Each key keeps its newest 60 tasks and 100 problems, and a new one takes the place of the oldest, which can be a task that is still running. A task takes at most 25,000 bytes, counted as below, and a problem 2,000. A longer task, which is one that went through more than about 40 steps of the Toscanini Flow or 85 of Small Team, is not sent anymore and stays in History in the state it had, and one line tells you to add it later on a computer with `toscanini history add <folder>`. A problem that names too many agents does not go either, and a line says that too. What a disconnected key added stays there and goes on counting.
- Another line that starts with "Note:" tells when the key is not whole, was cancelled, is for another repository or for a project that is gone, or when the address was not reached or does not start with `https://`. It comes once, until something changes.
- The same task on a computer and in the cloud, or from two keys, shows once. When a computer has more than 120, a copy of a task that ended makes room before any other task. A copy that is still open stays, and so does one whose texts were taken out on the web: they count in the 120 like any task. The tasks of a key count in the newest 120 that a computer keeps, and push out older ones. Every computer should have this version, because an earlier one does not know about copies. The same problem told in both counts twice.

## Accounts

Each person only sees and changes what is theirs. Signing out ends the visit everywhere, also for a copied cookie. In Account a person deletes theirs, for good: everything of it on the web goes, every visit ends and every computer is disconnected, and keeps what it has. Only the id of the account stays, with the time it was closed, so nothing that was on its way comes in later. When Firestore does not answer in the middle, the server goes on by itself every hour. The id that Firebase keeps for a page that listened goes a little later, when its last pass is over. The sign-in in WorkOS is not deleted, and signing in again starts an empty account. An account holds up to 2,000 things and 10 MB, one thing up to 900 KB, and up to 20 computers and keys. Each agent and each step counts as 500 bytes more than its text. What does not fit is refused by name and does not hold the rest. An account may do 300 requests a minute, eight at the same time, at a pace that also counts how much it holds, and 15,000 reads and 5,000 writes of documents a day. Its keys have their own share, 60 requests a minute each and 5,000 reads and writes a day together, so they never use up yours. Opening Account reads your projects, and those count as yours. When the reads of the day are used up it still opens, to disconnect a computer or a key. Without a paid Firebase plan everyone shares its free daily amount, and when it ends nobody can save on the web until the next day. Computers go on working.

## The server

| Variable | What it is |
|---|---|
| `WORKOS_CLIENT_ID` | The client id of the AuthKit application. It is public. No API key is used |
| `TOSCANINI_EMAILS` | Optional. Without it anyone can make an account in WorkOS and come in, with a confirmed email. With it only these emails come in, separated by commas |
| `TOSCANINI_SECRET` | At least 32 random characters. It signs the visits. A new one signs everyone out |
| `FIREBASE_CREDENTIALS_BASE64` | The JSON of a Firebase service account, in base64. Only the server has it |
| `FIREBASE_API_KEY` | The public `apiKey` of a web app in the same Firebase project. With it an open page hears changes at once. Without it, it looks when the person comes back to it |
| `TOSCANINI_URL` | Optional. The address of Studio, when it is not the one in `scripts/web.json`. To try it on a computer, `http://localhost:3000` |
| `TOSCANINI_SITE_URL` | Optional. The address of the website, when it is not the one in `scripts/web.json` |
| `PORT` | 3000 when absent |

The website is open to everyone and comes from the folder `site/`. Without that folder there is only Studio. The two need different addresses, and nothing of Studio answers at the one of the site.

The server does not start without the client id or the secret, so Studio never answers without a login.

In WorkOS, the application needs the redirect URI `<address>/auth/callback` and the sign-out redirect `<address>`.

On Laravel Cloud, the build command is `npm ci --audit false`, the start command is `node scripts/web.mjs`, and health checks can use `/up`.

## Firebase

1. In Authentication, press Get started. No sign-in method has to be turned on: people sign in with WorkOS, and the server gives the page a short pass for Firebase.
2. In Firestore, paste `firestore.rules` in Rules and publish. A page can only follow one small document of its own account: a number that grows with each change, and how much the account holds. Everything else goes through the server.
