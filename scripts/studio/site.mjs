// The website of Toscanini, on the same server as Studio but at its own address, open to everyone.

import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".mp3": "audio/mpeg" };

/** Answers for everything that comes to the address of the site, so nothing of Studio can be reached there. Nothing means it is another address. */
export function createSite({ url, folder }) {
  const { host } = new URL(url), files = new Map();
  // All of it is read once: a request only picks from this list, and cannot name another file of the server.
  for (const item of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const path = join(item.parentPath, item.name), type = TYPES[extname(item.name)];
    if (item.isFile() && type) files.set(`/${relative(folder, path).split(sep).join("/")}`, { type, body: readFileSync(path) });
  }
  if (!files.has("/index.html")) throw new Error(`The site has no index.html in ${folder}`);

  return function site(request) {
    if ((request.headers.host ?? "").toLowerCase() !== host) return null;
    if (!["GET", "HEAD"].includes(request.method)) return { status: 405, headers: { Allow: "GET, HEAD" } };
    const { pathname } = new URL(request.url, url);
    let end = pathname.length;
    while (pathname[end - 1] === "/") end -= 1;
    const path = pathname.slice(0, end);
    const found = files.get(path) ?? files.get(`${path}.html`) ?? files.get(`${path}/index.html`), file = found ?? files.get("/404.html");
    return { status: found ? 200 : 404, headers: { "Content-Type": file?.type ?? TYPES[".txt"], "Cache-Control": found ? "public, max-age=300" : "no-store" }, body: file?.body ?? "Not found" };
  };
}
