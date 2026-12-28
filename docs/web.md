# Studio on the web

`npm start` runs Studio on a server, behind a login. It never reads folders of that server, and it is not needed to use Toscanini on a computer.

What a person has there is kept in Firestore: flows, team, lessons and projects. Without the Firebase key it is only a trial, and forgets everything when the server stops.

## The same on a computer

`toscanini login` opens a page on the web. Compare the code, say yes, and that computer is connected. Everything already in its Studio goes up, and from then on both sides are the same:

- A change on the web reaches the computer at once while Studio is open there, and at the start of the next task when it is not. Nobody keeps asking: Firestore tells the open page that there is news, and only then it is fetched, once.
- A change on the computer goes up when it is saved. Without internet everything keeps working, and goes up later.
- When the same thing was changed in both places, both stay: the one from here becomes a copy with its own name. For a project, the shared one counts and the other stays in the database. An edit wins over a deletion.
- The folder of a project, its code and what its tasks did never leave the computer.

`toscanini logout` disconnects the computer and leaves everything there.

## Accounts

Each person only sees and changes what is theirs. An account holds up to 5,000 things and 20 MB, and answers up to 300 requests a minute. Without a paid Firebase plan everyone shares its free daily amount, and when it ends nobody can save on the web until the next day. Computers go on working.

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
2. In Firestore, paste `firestore.rules` in Rules and publish. A page can only follow one number, the one that grows with each change in its own account. Everything else goes through the server.
