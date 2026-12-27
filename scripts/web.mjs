// Studio on the web: the same Studio, behind a login. It runs on a server, so it never looks at folders there.
// The website can live on the same server, at another address.

import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./studio.mjs";
import { createAccount } from "./studio/account.mjs";
import { createSite } from "./studio/site.mjs";

/** The two addresses are in web.json, and the environment can replace each one. The site only exists when its folder does. */
export function addresses(env = process.env, folder = fileURLToPath(new URL("../site", import.meta.url))) {
  const usual = JSON.parse(readFileSync(new URL("web.json", import.meta.url), "utf8"));
  return { url: env.TOSCANINI_URL || usual.studio, site: existsSync(folder) ? { url: env.TOSCANINI_SITE_URL || usual.site, folder } : undefined };
}

export function createWeb({ home = mkdtempSync(join(tmpdir(), "toscanini-web-")), site, ...account }) {
  const signedIn = createAccount(account), open = site && createSite(site);
  if (site && new URL(site.url).host === new URL(account.url).host) throw new Error("The site and Studio need different addresses");
  return createStudio({ home, web: true, gate: (request) => open?.(request) ?? signedIn(request), secure: account.url.startsWith("https:") });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process, port = Number(env.PORT) || 3000, { url, site } = addresses();
  // On a server a secret made up here would sign everyone out at each restart, so it has to be given.
  const secret = env.TOSCANINI_SECRET || (url.startsWith("http://localhost") ? randomBytes(32).toString("hex") : "");
  const server = createWeb({ site, url, clientId: env.WORKOS_CLIENT_ID, emails: (env.TOSCANINI_EMAILS ?? "").split(","), secret });
  // No address here: Laravel Cloud also reaches it over IPv6.
  server.listen(port, () => console.log(`Toscanini Studio is on the web at ${url}`));
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 25_000).unref(); });
}
