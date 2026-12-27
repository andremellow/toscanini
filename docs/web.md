# Studio on the web

`npm start` runs Studio on a server, behind a login. It never reads folders of that server, and it is not needed to use Toscanini on a computer.

This is a trial. What is changed there lives only until the server restarts or goes to sleep, and does not reach any computer.

| Variable | What it is |
|---|---|
| `WORKOS_CLIENT_ID` | The client id of the AuthKit application. It is public. No API key is used |
| `TOSCANINI_EMAILS` | Who may come in, separated by commas. The email has to be confirmed in WorkOS. An account there is not enough, because other products may share the same users |
| `TOSCANINI_SECRET` | At least 32 random characters. It signs the visits. A new one signs everyone out |
| `TOSCANINI_URL` | Optional. The address of Studio, when it is not the one in `scripts/web.json`. To try it on a computer, `http://localhost:3000` |
| `TOSCANINI_SITE_URL` | Optional. The address of the website, when it is not the one in `scripts/web.json` |
| `PORT` | 3000 when absent |

The website is open to everyone and comes from the folder `site/`. Without that folder there is only Studio. The two need different addresses, and nothing of Studio answers at the one of the site.

The server does not start when something is missing, so it is never open by mistake.

In WorkOS, the application needs the redirect URI `<address>/auth/callback` and the sign-out redirect `<address>`.

On Laravel Cloud, the build command is `npm ci --audit false`, the start command is `node scripts/web.mjs`, and health checks can use `/up`.
