// Studio on the web: the same Studio, behind a login. It runs on a server, so it never looks at folders there.

import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStudio } from "./studio.mjs";
import { createAccount } from "./studio/account.mjs";

export function createWeb({ home = mkdtempSync(join(tmpdir(), "toscanini-web-")), ...account }) {
  return createStudio({ home, web: true, gate: createAccount(account), secure: account.url.startsWith("https:") });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { env } = process, port = Number(env.PORT) || 3000;
  const url = env.TOSCANINI_URL || env.APP_URL || `http://localhost:${port}`;
  // On a server a secret made up here would sign everyone out at each restart, so it has to be given.
  const secret = env.TOSCANINI_SECRET || (url.startsWith("http://localhost") ? randomBytes(32).toString("hex") : "");
  const server = createWeb({ url, clientId: env.WORKOS_CLIENT_ID, emails: (env.TOSCANINI_EMAILS ?? "").split(","), secret });
  // No address here: Laravel Cloud also reaches it over IPv6.
  server.listen(port, () => console.log(`Toscanini Studio is on the web at ${url}`));
  process.on("SIGTERM", () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(1), 25_000).unref(); });
}
