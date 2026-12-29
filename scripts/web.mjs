// Studio on the web: the same Studio, behind a login. It runs on a server, so it never looks at folders there.
// What a person has is kept in Firestore, and comes back from there every time the server starts.
// The website can live on the same server, at another address.

import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./studio.mjs";
import { createAccount } from "./studio/account.mjs";
import { firestoreDrive, readCredentials } from "./studio/firestore.mjs";
import { createHub, memoryDrive } from "./studio/hub.mjs";
import { createSite } from "./studio/site.mjs";

/** The two addresses are in web.json, and the environment can replace each one. The site only exists when its folder does. */
export function addresses(env = process.env, folder = fileURLToPath(new URL("../site", import.meta.url))) {
  const usual = JSON.parse(readFileSync(new URL("web.json", import.meta.url), "utf8"));
  return { url: env.TOSCANINI_URL || usual.studio, site: existsSync(folder) ? { url: env.TOSCANINI_SITE_URL || usual.site, folder } : undefined };
}

/** Without `drive` nothing is kept: a trial that forgets everything when the server stops. */
export function createWeb({ home = mkdtempSync(join(tmpdir(), "toscanini-web-")), site, drive, ...account }) {
  const hub = createHub(drive ?? memoryDrive()), signedIn = createAccount({ ...account, hub }), open = site && createSite(site);
  if (site && new URL(site.url).host === new URL(account.url).host) throw new Error("The site and Studio need different addresses");
  const connect = (person) => ({ account: person.account, email: person.email, kept: !!drive, pass: () => hub.pass(person.account), exchange: (since, changes) => hub.exchange(person.account, since, changes, { whole: true, born: person.born }) });
  // What a stopped server, or a bad hour of Firestore, left of a deleted account.
  const clear = () => hub.clearAll().catch((error) => console.error(`Accounts that were being deleted have to wait: ${error.message}`)), hourly = setInterval(clear, 60 * 60_000).unref();
  clear();
  const server = createStudio({ home, fetcher: account.fetcher, web: { connect, wasClosed: ({ account: id, born }) => hub.wasClosed(id, born) }, gate: (request) => open?.(request) ?? signedIn(request), secure: account.url.startsWith("https:") });
  server.on("close", () => clearInterval(hourly));
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process, port = Number(env.PORT) || 3000, { url, site } = addresses();
  // On a server a secret made up here would sign everyone out at each restart, so it has to be given.
  const secret = env.TOSCANINI_SECRET || (url.startsWith("http://localhost") ? randomBytes(32).toString("hex") : "");
  const drive = env.FIREBASE_CREDENTIALS_BASE64 ? firestoreDrive({ ...readCredentials(env.FIREBASE_CREDENTIALS_BASE64), apiKey: env.FIREBASE_API_KEY }) : undefined;
  if (!drive) console.warn("FIREBASE_CREDENTIALS_BASE64 is missing: nothing is kept after this server stops");
  else if (!env.FIREBASE_API_KEY) console.warn("FIREBASE_API_KEY is missing: a change from elsewhere only shows when the person comes back to the page");
  const server = createWeb({ site, drive, url, clientId: env.WORKOS_CLIENT_ID, emails: (env.TOSCANINI_EMAILS ?? "").split(",").filter(Boolean), secret });
  // No address here: Laravel Cloud also reaches it over IPv6.
  server.listen(port, () => console.log(`Toscanini Studio is on the web at ${url}`));
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 25_000).unref(); });
}
