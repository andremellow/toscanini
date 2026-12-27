// Who may talk to the server. Normally only this computer. With `--lan`, also computers on the same
// private network that opened the link with the key: there is no login, and Studio can list folders and save flows.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isIPv4 } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";

const COOKIE = "toscanini_studio";
const plain = (address = "") => address.replace(/^::ffff:/, "");
const isHere = (address) => plain(address) === "::1" || plain(address).startsWith("127.");
export function isPrivate(address) {
  if (!isIPv4(plain(address))) return false;
  const [a, b] = plain(address).split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254);
}
export const localAddresses = () => Object.values(networkInterfaces()).flat().filter((item) => !item.internal && item.family === "IPv4" && isPrivate(item.address)).map((item) => item.address);

/** The key stays in the Studio folder, so the same link works after a restart. */
export function linkKey(folder) {
  const file = join(folder, "link-key");
  if (!existsSync(file)) writeFileSync(file, randomBytes(18).toString("base64url"), { mode: 0o600 });
  return readFileSync(file, "utf8").trim();
}

const matches = (given, key) => { const a = Buffer.from(given ?? ""), b = Buffer.from(key); return a.length === b.length && timingSafeEqual(a, b); };

/** Returns nothing when the request may go on, `{ refuse }` with the reason, or `{ cookie }` when the link was just opened. */
export function check(request, key) {
  const [name, port] = (request.headers.host ?? "").toLowerCase().split(":");
  const address = request.socket.remoteAddress;
  const local = ["localhost", "127.0.0.1"].includes(name);
  const computer = hostname().toLowerCase();
  // The name is checked too: another site can point its own name at this address.
  if (!port || !(local || (key && [...localAddresses(), computer, `${computer.replace(/\.local$/, "")}.local`].includes(name)))) return { refuse: "Open Studio at its own address" };
  if (request.headers.origin && request.headers.origin.toLowerCase() !== `http://${name}:${port}`) return { refuse: "Requests from other sites are refused" };
  if (isHere(address)) return {};
  if (!key || !isPrivate(address)) return { refuse: "Studio is only open to this network" };
  const cookies = (request.headers.cookie ?? "").split(/;\s*/).filter((item) => item.startsWith(`${COOKIE}=`)).map((item) => item.slice(COOKIE.length + 1));
  if (cookies.some((item) => matches(item, key))) return {};
  if (request.method === "GET" && matches(new URL(request.url, "http://studio").searchParams.get("key"), key)) return { cookie: `${COOKIE}=${key}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000` };
  return { refuse: "Open Studio with the full link it printed, including the key at the end" };
}
