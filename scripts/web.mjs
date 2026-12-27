// Studio on the web: the same Studio, behind a login. It runs on a server, so it never looks at folders there.
// The website can live on the same server, at another address.

import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./studio.mjs";
import { createAccount } from "./studio/account.mjs";
import { createSite } from "./studio/site.mjs";

export function createWeb({ home = mkdtempSync(join(tmpdir(), "toscanini-web-")), site, ...account }) {
  const signedIn = createAccount(account), open = site && createSite(site);
  if (site && new URL(site.url).host === new URL(account.url).host) throw new Error("The site and Studio need different addresses");
  return createStudio({ home, web: true, gate: (request) => open?.(request) ?? signedIn(request), secure: account.url.startsWith("https:") });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process, port = Number(env.PORT) || 3000;
  const url = env.TOSCANINI_URL || env.APP_URL || `http://localhost:${port}`;
  // On a server a secret made up here would sign everyone out at each restart, so it has to be given.
  const secret = env.TOSCANINI_SECRET || (url.startsWith("http://localhost") ? randomBytes(32).toString("hex") : "");
  const site = env.TOSCANINI_SITE_URL ? { url: env.TOSCANINI_SITE_URL, folder: fileURLToPath(new URL("../site", import.meta.url)) } : undefined;
  const server = createWeb({ site, url, clientId: env.WORKOS_CLIENT_ID, emails: (env.TOSCANINI_EMAILS ?? "").split(","), secret });
  // No address here: Laravel Cloud also reaches it over IPv6.
  server.listen(port, () => console.log(`Toscanini Studio is on the web at ${url}`));
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 25_000).unref(); });
}
