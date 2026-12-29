// Firestore for hub.mjs, over its REST API: no package to install, and the key of the service account stays in the environment.

import { createSign } from "node:crypto";

const SIGN_IN = "https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit";

const VERSION = Symbol("when Firestore last wrote it");
const encode = (value) => ({ fields: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, item === null ? { nullValue: null } : Number.isInteger(item) ? { integerValue: String(item) } : { stringValue: item }])) });
const decode = ({ fields = {}, updateTime }) => ({ ...Object.fromEntries(Object.entries(fields).map(([key, item]) => [key, "nullValue" in item ? null : "integerValue" in item ? Number(item.integerValue) : item.stringValue])), [VERSION]: updateTime });

/** A folder at the top, or one in a document. */
const partsOf = (folder) => { const at = folder.lastIndexOf("/"); return { parent: at < 0 ? "" : `/${folder.slice(0, at)}`, collectionId: folder.slice(at + 1) }; };

/** The JSON of a service account, in base64 as it is kept in the environment. The message never repeats what was in it. */
export function readCredentials(text) {
  let given;
  try { given = JSON.parse(Buffer.from(text, "base64").toString("utf8")); } catch { throw new Error("The Firebase credentials are not the JSON of a service account in base64"); }
  if (![given?.project_id, given?.client_email, given?.private_key].every((item) => typeof item === "string" && item)) throw new Error("The Firebase credentials need project_id, client_email and private_key");
  return { project: given.project_id, email: given.client_email, key: given.private_key };
}

/** With `emulator` ("host:port") it talks to Google's test server, which asks for no key. `apiKey` is the public one of the
    Firebase project: with it a page can wait for news of its account, and without it a page looks when the person comes back to it. */
export function firestoreDrive({ project, email, key, apiKey = "", emulator = "", signInEmulator = "", fetcher = fetch }) {
  const database = `projects/${project}/databases/(default)`, root = `${emulator ? `http://${emulator}` : "https://firestore.googleapis.com"}/v1/${database}/documents`;
  const name = (path) => `${database}/documents/${path}`;
  let token = { text: emulator ? "owner" : "", until: emulator ? Infinity : 0 };

  function signed(claims, now = Math.floor(Date.now() / 1000)) {
    const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const claim = `${part({ alg: emulator ? "none" : "RS256", typ: "JWT" })}.${part({ iss: email, iat: now, exp: now + 3600, ...claims })}`;
    return `${claim}.${emulator ? "" : createSign("RSA-SHA256").update(claim).sign(key, "base64url")}`;
  }
  async function tokenFor(scope) {
    const now = Math.floor(Date.now() / 1000), assertion = signed({ scope: `https://www.googleapis.com/auth/${scope}`, aud: "https://oauth2.googleapis.com/token" }, now);
    const response = await fetcher("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }), signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Google refused the Firebase credentials (${response.status})`);
    return response.json();
  }
  async function signIn() {
    const now = Math.floor(Date.now() / 1000), { access_token, expires_in } = await tokenFor("datastore");
    token = { text: access_token, until: now + expires_in - 300 };
  }
  async function ask(call, body, accepted = []) {
    if (token.until < Date.now() / 1000) await signIn();
    const response = await fetcher(`${root}${call}`, { method: "POST", headers: { Authorization: `Bearer ${token.text}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
    if (response.ok) return response.json();
    const { error = {} } = await response.json().then((value) => (Array.isArray(value) ? value[0] : value), () => ({}));
    if (accepted.includes(error.status)) return null;
    throw new Error(`Firestore did not answer as expected (${response.status} ${error.status ?? ""})`.replace(" )", ")"));
  }

  return {
    /** What lets a page wait for changes in one document of its account. The rules (firestore.rules) let it read nothing else. */
    pass: (account, path) => (apiKey ? { project, apiKey, path, token: signed({ sub: email, aud: SIGN_IN, uid: account }), ...(emulator ? { emulator, signInEmulator } : {}) } : null),
    /** Listening signs the page in to Firebase, which keeps the id of the account and when it came. This deletes that. */
    async forget(account) {
      if (!apiKey) return;
      const { access_token } = emulator ? { access_token: "owner" } : await tokenFor("identitytoolkit");
      const response = await fetcher(`${emulator ? `${signInEmulator}/identitytoolkit.googleapis.com` : "https://identitytoolkit.googleapis.com"}/v1/projects/${project}/accounts:delete`, { method: "POST", headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ localId: account }), signal: AbortSignal.timeout(20_000) });
      if (!response.ok && !/USER_NOT_FOUND/.test(await response.text())) throw new Error(`Firebase refused (${response.status})`);
    },
    async read(paths) {
      const found = new Map();
      for (const item of await ask(":batchGet", { documents: [...new Set(paths)].map(name) })) if (item.found) found.set(item.found.name, decode(item.found));
      return paths.map((path) => found.get(name(path)) ?? null);
    },
    /** Each one is [path, value, before]. With `before`, what was read earlier or null, it only goes in if that is still what is there. */
    async write(writes) {
      const answer = await ask(":commit", { writes: writes.map(([path, value, before]) => ({ ...(value ? { update: { name: name(path), ...encode(value) } } : { delete: name(path) }), ...(before === undefined ? {} : { currentDocument: before ? { updateTime: before[VERSION] } : { exists: false } }) })) }, ["FAILED_PRECONDITION", "ALREADY_EXISTS", "ABORTED", "NOT_FOUND"]);
      return answer !== null;
    },
    async after(folder, since) {
      const { parent, collectionId } = partsOf(folder), rows = await ask(`${parent}:runQuery`, { structuredQuery: { from: [{ collectionId }], where: { fieldFilter: { field: { fieldPath: "seq" }, op: "GREATER_THAN", value: { integerValue: String(since) } } }, orderBy: [{ field: { fieldPath: "seq" } }] } });
      return rows.flatMap((row) => (row.document ? [decode(row.document)] : []));
    },
    /** The documents of a folder where a text is this one, each with its `id`. */
    async where(folder, field, value) {
      const { parent, collectionId } = partsOf(folder), rows = await ask(`${parent}:runQuery`, { structuredQuery: { from: [{ collectionId }], where: { fieldFilter: { field: { fieldPath: field }, op: "EQUAL", value: { stringValue: value } } } } });
      return rows.flatMap((row) => (row.document ? [{ ...decode(row.document), id: row.document.name.split("/").at(-1) }] : []));
    },
  };
}
