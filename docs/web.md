# Studio on the web

`npm start` runs Studio on a server, behind a login. It never reads folders of that server, and it is not needed to use Toscanini on a computer.

What a person has there is kept in Firestore: flows, team, lessons and projects. Without the Firebase key it is only a trial, and forgets everything when the server stops.

## The same on a computer

`toscanini login` opens a page on the web. Compare the code, say yes, and that computer is connected. The link works once, for one account. `/auth/computers` shows the connected computers and disconnects them. Everything already in its Studio goes up, and from then on both sides are the same:

- A change on the web reaches the computer at once while Studio is open there, and at the start of the next task when it is not. Nobody keeps asking: Firestore tells the open page that there is news, and only then it is fetched, once.
- A change on the computer goes up when it is saved. Without internet everything keeps working, and goes up later.
- When the same thing was changed in both places, both stay: the one from here becomes a copy with its own name. For a project, the shared one is in use and Studio asks which one stays. On the web, the page asks before it saves. An edit wins over a deletion, and what it needs comes back with it.
- Where a project is on the computer, and its code, never go to the web. The names of the folders inside a project that have a technology, like `api`, do.
- What ran goes too, so the History is the same everywhere: the title and type of each task, the names of the steps and agents, what each agent said and the person answered, times and tokens, and the problems that got through. Instructions, rules, skills, and the commands Toscanini runs before and after a step do not go with it, nor what those commands printed. Before it leaves the computer, Toscanini takes out blocks and lines of code, code between backticks, the folders of a full path, and what looks like a password or a key. It goes by how the text looks and is not perfect: a bit of code inside a sentence, or a secret that nothing names, can still go, so keep those out of what you tell an agent. A line that only looks like code is taken out too. Studio on the computer that ran the task still shows the whole text while its record is there. Removing the project in Studio, or the account, removes all of this from the account.
- The newest 120 tasks and 200 problems stay. A new one takes the place of the oldest.
- What comes before and after an agent or a step goes up with the flow, commands too, and the test commands of a project. A yes to run a command does not: each computer asks for its own. A version of Toscanini from before this does not know these fields and leaves them out when it saves. The shared copy notices and puts them back. While somebody goes on typing in that earlier version, it can keep a copy of the flow called "(from this computer)", without these fields. So update every computer of the account. On a computer without an account, an earlier version that saves a project leaves these fields out for good.
- What was synced with one account goes to another one only after a yes in the terminal.
- On a second computer, `toscanini init` in a terminal asks if the folder is one of the projects that came from the first. Without a terminal, `--project NAME` connects it and `--project new` keeps them apart.

`toscanini logout` disconnects the computer and leaves everything there.

## Accounts

Each person only sees and changes what is theirs. Signing out ends the visit everywhere, also for a copied cookie. In Account a person deletes theirs, for good: everything of it on the web goes, every visit ends and every computer is disconnected, and keeps what it has. Only the id of the account stays, with the time it was closed, so nothing that was on its way comes in later. When Firestore does not answer in the middle, the server goes on by itself every hour. The id that Firebase keeps for a page that listened goes a little later, when its last pass is over. The sign-in in WorkOS is not deleted, and signing in again starts an empty account. An account holds up to 2,000 things and 10 MB, one thing up to 900 KB, and up to 20 computers. Each agent and each step counts as 500 bytes more than its text. What does not fit is refused by name and does not hold the rest. An account may do 300 requests a minute, eight at the same time, at a pace that also counts how much it holds, and 15,000 reads and 5,000 writes of documents a day. Without a paid Firebase plan everyone shares its free daily amount, and when it ends nobody can save on the web until the next day. Computers go on working.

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
