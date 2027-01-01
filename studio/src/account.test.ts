import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import starter from "../../tests/fixtures/default-flow-0.10.8.json";
import type { AccountPage, AccountProject, CloudKey } from "./api";
import { bare, NO_CHANGES, type Flow } from "./model";

// A small React of our own, without a browser: it draws the whole tree, keeps the state of each screen in its place, runs effects, and forgets
// what left. What a click does is then seen in what is drawn after it.
type Slot = { value?: any; deps?: unknown[]; end?: () => void; todo?: () => void };
const stage = vi.hoisted(() => ({ slots: null as Slot[] | null, at: 0 }));
vi.mock("react", async (load) => {
  const real = await load<typeof import("react")>(), slot = () => (stage.slots![stage.at++] ??= {}), same = (some?: unknown[], other?: unknown[]) => !!some && !!other && some.length === other.length && some.every((one, at) => Object.is(one, other[at]));
  const acts: Record<string, Function> = {
    useState: (first: unknown) => { const one = slot(); if (!("value" in one)) one.value = typeof first === "function" ? first() : first; return [one.value, (next: unknown) => { one.value = typeof next === "function" ? next(one.value) : next; }]; },
    useRef: (current: unknown) => { const one = slot(); return (one.value ??= { current }); },
    useMemo: (make: () => unknown, deps: unknown[]) => { const one = slot(); if (!same(one.deps, deps)) Object.assign(one, { value: make(), deps }); return one.value; },
    useCallback: (made: unknown, deps: unknown[]) => { const one = slot(); if (!same(one.deps, deps)) Object.assign(one, { value: made, deps }); return one.value; },
    useEffect: (run: () => unknown, deps?: unknown[]) => { const one = slot(); if (!same(one.deps, deps)) Object.assign(one, { deps, todo: () => { one.end?.(); const end = run(); one.end = typeof end === "function" ? end as () => void : undefined; } }); },
    useId: () => "id", useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
  };
  return { ...real, ...Object.fromEntries(Object.entries(acts).map(([name, act]) => [name, (...all: unknown[]) => (stage.slots ? act(...all) : (real as unknown as Record<string, Function>)[name](...all))])) };
});

const kept = new Map<string, string>(), went: string[] = [], place = { hash: "#/account", protocol: "https:", assign: (to: string) => { went.push(to); }, reload: () => { went.push("reload"); } };
for (const [name, value] of Object.entries({
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } },
  document: { activeElement: null, hidden: true, addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {}, location: place,
})) vi.stubGlobal(name, value);
const { attemptFor, dayOf, isUnclear, namesOf, newSecret, rebase, useKeyMaker } = await import("./CloudKeys"), { api, Refused } = await import("./api"), { Account } = await import("./Account"), { App } = await import("./App");

type Host = { type: string; props: Record<string, any>; inside: (Host | string)[] };
const words = (node: Host | string): string => (typeof node === "string" ? node : node.inside.map(words).join("")), flat = (nodes: (Host | string)[]): Host[] => nodes.flatMap((one) => (typeof one === "string" ? [] : [one, ...flat(one.inside)]));
function open(root: () => ReactNode) {
  const places = new Map<string, Slot[]>();
  function draw() {
    const seen = new Set<string>();
    const walk = (node: ReactNode, path: string): (Host | string)[] => {
      if (Array.isArray(node)) return node.flatMap((one, at) => walk(one, `${path}/${(one as ReactElement | null)?.key ?? at}`));
      if (typeof node === "string" || typeof node === "number") return [String(node)];
      const { type, props } = (node ?? {}) as ReactElement<Record<string, any>>;
      if (!type) return [];
      if (type === Fragment) return walk(props.children, `${path}/-`);
      if (typeof type === "string") return [{ type, props, inside: walk(props.children, `${path}/${type}`) }];
      const here = `${path}/${(type as Function).name}`, slots = places.get(here) ?? []; places.set(here, slots); seen.add(here);
      Object.assign(stage, { slots, at: 0 });
      let out; try { out = (type as (props: object) => ReactNode)(props); } finally { stage.slots = null; }
      return walk(out, here);
    };
    const drawn = walk(root(), "");
    for (const [path, slots] of places) if (!seen.has(path)) { for (const one of slots) one?.end?.(); places.delete(path); }
    const todo = [...places.values()].flat().filter((one) => one?.todo); for (const one of todo) { const run = one.todo!; one.todo = undefined; run(); }
    return drawn;
  }
  const all = () => flat(draw()), text = () => draw().map(words).join(""), named = (name: string) => all().filter((one) => one.type === "button" && (words(one) === name || one.props["aria-label"] === name));
  /** Draws, and waits for what was asked. */
  const settle = async () => { for (let at = 0; at < 12; at += 1) { draw(); await Promise.resolve(); await new Promise((done) => setTimeout(done)); } };
  const press = async (name: string, at = 0) => { const button = named(name)[at]; if (!button || button.props.disabled) throw new Error(`Cannot press ${name}`); if (button.props.onClick) button.props.onClick({}); else all().filter((one) => one.type === "form").find((one) => flat(one.inside).some((other) => words(other) === name))!.props.onSubmit({ preventDefault() {} }); await settle(); };
  const boxes = () => all().filter((one) => one.type === "label" && flat(one.inside).some(({ props }) => props.type === "checkbox")).map((one) => ({ name: words(one), ...flat(one.inside)[0].props }) as Record<string, any>);
  return { all, text, settle, press, boxes, off: (name: string) => named(name)[0]?.props.disabled, count: (name: string) => named(name).length, rows: () => all().filter((one) => String(one.props.className).startsWith("entry")).map(words), marks: () => boxes().filter(({ checked }) => checked).map(({ name }) => name), mark: (name: string) => boxes().find((one) => one.name === name)!.onChange(), alerts: () => all().filter((one) => one.props.role === "alert"), links: () => all().filter((one) => one.type === "a").map((one) => one.props.href) };
}

vi.useFakeTimers({ toFake: ["Date"] }); afterAll(() => { vi.useRealTimers(); });
const ME = "me@example.com", OTHER = "Another account is open in this browser now. Reload the page.", CHANGED = "This key was changed or disconnected somewhere else.";
const project = (name: string, twin = false): AccountProject => ({ id: `${name}-id`, name, twin }), three = ["shop", "api", "website"].map((name) => project(name)), idsOf = (...names: string[]) => names.map((name) => `${name}-id`);
const key = (id: string, ...names: string[]): CloudKey => ({ id, name: "Last names", at: new Date().toISOString(), code: id.toUpperCase(), projects: idsOf(...names) });
const computer = (id: string, name: string) => ({ id, name, at: new Date(2027, 0, 1, 12).toISOString(), code: id.toUpperCase() });

/** The account as the server has it, and each request. `fail` has what goes wrong next: a status with its words, or an answer that is lost after the work is done. */
let server: AccountPage, asked: { method: string; path: string; body: any }[], fail: ("lost" | "late" | [number, string])[], state: [number, object], lateRead: boolean, free: () => void, slow: Promise<void>;
const changes = () => asked.filter(({ method }) => method !== "GET"), reads = () => asked.filter(({ method, path }) => method === "GET" && path === "/api/account").length;
beforeEach(() => {
  vi.setSystemTime(new Date(2027, 0, 5, 12)); went.length = 0; kept.clear(); asked = []; fail = []; lateRead = false; place.hash = "#/account"; state = [500, { error: "Too much today" }]; slow = new Promise((done) => { free = done; });
  server = { email: ME, computers: [], keys: [], projects: three };
});
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
vi.stubGlobal("fetch", async (path: string, { method = "GET", body }: RequestInit = {}) => {
  const given = body ? JSON.parse(String(body)) : undefined; asked.push({ method, path, body: given });
  if (path === "/api/state") return answer(...state);
  if (path !== "/api/account") return answer(404, { error: "Not found" });
  if (method === "GET") { const now = structuredClone(server); if (lateRead) await slow; return answer(200, now); }
  const wrong = fail.shift();
  if (Array.isArray(wrong)) return answer(wrong[0], { error: wrong[1] });
  if (wrong === "late") await slow;
  let result: unknown = {};
  if (given.email !== server.email) return answer(409, { error: OTHER });
  if (method === "DELETE") { server.computers = server.computers.filter(({ id }) => id !== given.id); server.keys = server.keys.filter(({ id }) => id !== given.id); }
  if (method === "POST") { const id = `k-${given.secret.slice(0, 6)}`, made = server.keys.find((one) => one.id === id) ?? { ...key(id), projects: given.projects }; if (!server.keys.includes(made)) server.keys.push(made); result = { key: made, line: `TOSCANINI_HISTORY_KEY=${given.secret}`, host: "studio.test" }; }
  if (method === "PUT") { const one = server.keys.find(({ id }) => id === given.id); if (!one || JSON.stringify(one.projects) !== JSON.stringify(given.was)) return answer(409, { error: CHANGED }); one.projects = given.projects; result = one; }
  if (wrong === "lost") throw new TypeError("cut");
  return answer(200, structuredClone(result));
});
/** The page with the key maker of App around it. `away` is another page of Studio. */
async function account() {
  const now = { away: false };
  function Page() { const maker = useKeyMaker(); return now.away ? "Flows" : createElement(Account, { maker }); }
  const page = open(() => createElement(Page)); await page.settle();
  return { ...page, leave: async () => { now.away = true; await page.settle(); }, back: async () => { now.away = false; await page.settle(); } };
}
const madeWith = async (page: Awaited<ReturnType<typeof account>>, ...names: string[]) => { for (const name of names) page.mark(name); await page.press("Get the key"); };

describe("the words", () => {
  it("says the day by the calendar, not by 24 hours", () => {
    const now = new Date(2027, 0, 5, 0, 30);
    expect([new Date(2027, 0, 5, 0, 1), new Date(2027, 0, 4, 23, 50), new Date(2027, 0, 1, 12), new Date(2027, 0, 6)].map((at) => dayOf(at.toISOString(), now))).toEqual(["today", "yesterday", "4 days ago", "today"]);
  });
  it("says up to four projects, and then how many more", () => {
    const many = ["a", "b", "c", "d", "e", "f", "g"].map((name) => project(name)), ids = many.map(({ id }) => id);
    expect([1, 2, 4, 5, 7].map((count) => namesOf(ids.slice(0, count), many))).toEqual(["a", "a and b", "a, b, c and d", "a, b, c and 2 more", "a, b, c and 4 more"]);
    expect(namesOf(idsOf("shop", "api"), three, "or")).toBe("shop or api");
  });
  it("leaves out what is gone, and shows the id of two with one name", () => {
    expect([namesOf(["shop-id", "gone"], three), namesOf(["gone"], three), namesOf(["My Shop-id"], [project("My Shop", true)])]).toEqual(["shop", "", "My Shop (My Shop-id)"]);
  });
  it("keeps what the person marked and took out, over what another window left", () => {
    expect(rebase(["shop", "api", "website"], ["shop", "api"], ["shop"])).toEqual(["shop", "website"]);
    expect(rebase(["shop"], ["shop", "api"], ["shop", "api", "website"])).toEqual(["shop", "website"]);
  });
  it("has a secret of 32 bytes, the same for the same marks in any order", () => {
    expect(newSecret()).toMatch(/^[\w-]{43}$/); expect(newSecret()).not.toBe(newSecret());
    const first = attemptFor(null, ["a", "b"]);
    expect([attemptFor(first, ["b", "a"]) === first, attemptFor(first, ["a"]).secret === first.secret, attemptFor(first, ["a", "c"]).secret === first.secret]).toEqual([true, false, false]);
  });
});

describe("the page", () => {
  it("shows the account, its computers and the ways out", async () => {
    server.computers = [computer("a", "MacBook"), computer("b", "")]; server.keys = [key("k", "shop", "api"), key("old", "gone")];
    const page = await account(), text = page.text();
    expect(text).toContain(`You are signed in as ${ME}.`);
    expect(page.rows()).toEqual(["MacBookConnected 4 days ago, code ADisconnect", "A computerConnected 4 days ago, code BDisconnect", "shop and apiKey made today, code KChange projectsDisconnect", "No project leftKey made today, code OLDChange projectsDisconnect"]);
    expect(page.links()).toEqual(["/auth/logout", "/auth/delete"]);
  });
  it("says what to do without computers and projects", async () => {
    server.projects = []; const page = await account();
    expect(page.text()).toMatch(/None yet\. Run toscanini login.*First add a project: run toscanini init in it/); expect(page.count("Get the key")).toBe(0);
  });
  it("says what is wrong, still lets the person out, and tries again", async () => {
    const real = globalThis.fetch; vi.stubGlobal("fetch", async () => { throw new TypeError("no net"); });
    const page = await account(); vi.stubGlobal("fetch", real);
    expect(page.text()).toContain("Studio could not be reached. Check your connection."); expect(page.links()).toEqual(["/auth/logout", "/auth/delete"]); expect(page.text()).not.toMatch(/None yet|Get the key/);
    await page.press("Try again"); expect(page.text()).toContain(`signed in as ${ME}`);
  });
  it("offers only to disconnect when the projects cannot be read", async () => {
    server.projects = null; server.keys = [key("k", "shop")]; const page = await account();
    expect(page.rows()).toEqual(["Last namesKey made today, code KDisconnect"]); expect(page.text()).toContain("did too much today"); expect([page.count("New key"), page.count("Get the key")]).toEqual([0, 0]);
  });
  it("takes a row out when it is disconnected, and only then", async () => {
    server.computers = [computer("a", "Mac"), computer("b", "Mini")]; const page = await account();
    fail = [[429, "Too many requests."]]; await page.press("Disconnect Mac, code A");
    expect([page.rows().length, page.rows()[0], reads()]).toEqual([2, "MacConnected 4 days ago, code ADisconnectToo many requests.", 1]);
    await page.press("Disconnect Mac, code A"); expect(page.rows()).toEqual(["MiniConnected 4 days ago, code BDisconnect"]);
    fail = ["lost"]; await page.press("Disconnect Mini, code B"); expect([page.rows(), page.alerts()]).toEqual([[], []]);
    expect(changes().map(({ method, body }) => [method, body])).toEqual(["a", "a", "b"].map((id) => ["DELETE", { email: ME, id }]));
  });
  it("takes out only the key that was disconnected", async () => {
    server.keys = [key("k", "shop"), key("l", "api")]; const page = await account(); await page.press("Disconnect shop, code K");
    expect([page.rows(), reads()]).toEqual([["apiKey made today, code LChange projectsDisconnect"], 1]);
  });
  it("does not bring back what was disconnected while the account was being read", async () => {
    server.computers = [computer("a", "Mac"), computer("b", "Mini")]; const page = await account(); fail = [[503, "Not finished"]]; lateRead = true; await page.press("Disconnect Mac, code A"); await page.press("Disconnect Mini, code B");
    lateRead = false; free(); await page.settle(); expect(page.rows()).toEqual(["MacConnected 4 days ago, code ADisconnectNot finished"]);
  });
  it("offers the way in when the visit ended, and keeps the row", async () => {
    server.computers = [computer("a", "Mac")]; const page = await account(); fail = [[401, "Ended"]]; await page.press("Disconnect Mac, code A");
    expect([page.rows().length, page.alerts().map(words), page.links().includes("/auth/computers"), went]).toEqual([1, ["Your visit has ended. Sign in again"], true, []]);
  });
});

describe("another account that was signed in meanwhile", () => {
  const swap = () => { server = { email: "other@example.com", computers: [computer("z", "Theirs")], keys: [key("t", "shop")], projects: three }; };
  it("changes nothing on screen, whatever is pressed, and says so", async () => {
    server.computers = [computer("a", "Mac")]; server.keys = [key("k", "shop")]; const page = await account(), before = page.rows(); swap();
    await page.press("Disconnect Mac, code A"); expect(page.alerts().map(words)).toEqual([OTHER]); expect(page.rows()[1]).toBe(before[1]);
    await page.press("Change projects of shop, code K"); page.mark("api"); await page.press("Save");
    expect([page.marks(), page.alerts().map(words), page.off("Save")]).toEqual([["shop", "api"], [OTHER, OTHER], false]);
    await page.press("Cancel"); await page.press("New key"); page.mark("website"); await page.press("Get the key");
    expect([page.marks(), page.alerts().map(words)]).toEqual([["website"], [OTHER, OTHER]]);
    expect(page.text()).toContain(ME); expect(page.text()).not.toContain("Theirs"); expect(changes().every(({ body }) => body.email === ME)).toBe(true);
  });
  it("keeps the secret of a key that may be made, for when this account is back", async () => {
    const page = await account(), mine = server; fail = ["lost"]; await madeWith(page, "shop"); swap(); await page.press("Get the key"); server = mine; await page.press("Get the key");
    expect([new Set(changes().map(({ body }) => body.secret)).size, server.keys.length, page.text().includes("is ready")]).toEqual([1, 1, true]);
  });
  it("shows nothing of the first one when Account opens again", async () => {
    const page = await account(); await madeWith(page, "shop"); expect(page.text()).toContain("TOSCANINI_HISTORY_KEY"); await page.leave(); swap(); await page.back();
    expect(page.text()).toContain("other@example.com"); expect(page.text()).not.toContain("TOSCANINI_HISTORY_KEY");
  });
  it("does not show a key that was still on its way for the first one", async () => {
    const page = await account(); fail = ["late"]; page.mark("shop"); await page.press("Get the key"); await page.leave(); const mine = server; swap(); await page.back(); server = mine; free(); await page.settle();
    expect(page.text()).not.toContain("TOSCANINI_HISTORY_KEY");
  });
});

describe("a new key", () => {
  it("has nothing marked at first, and the only project when there is one", async () => {
    const some = await account(); expect([some.marks(), some.off("Get the key")]).toEqual([[], true]);
    some.mark("api"); some.mark("shop"); expect([some.marks(), some.off("Get the key")]).toEqual([["shop", "api"], false]);
    server.projects = [project("shop")]; const one = await account(); expect([one.marks(), one.off("Get the key")]).toEqual([["shop"], false]);
  });
  it("shows the line with its steps until Done, also after a look at another page, and keeps it nowhere else", async () => {
    const page = await account(); await madeWith(page, "shop", "api"); const [{ method, body }] = changes(), line = `TOSCANINI_HISTORY_KEY=${body.secret}`;
    expect([method, body]).toEqual(["POST", { email: ME, secret: expect.stringMatching(/^[\w-]{43}$/), projects: idsOf("shop", "api") }]);
    await page.leave(); await page.back();
    for (const text of ["Your key for shop and api is ready", `code K-`, line, "studio.test", "The next task of shop or api that runs there"]) expect(page.text()).toContain(text);
    expect([[...kept.values()].join().includes(body.secret), place.hash]).toEqual([false, "#/account"]);
    await page.press("Done"); expect([page.rows().length, page.text().includes(body.secret), page.count("New key")]).toEqual([1, false, 1]);
  });
  it("is locked while it waits, and arrives also on another page", async () => {
    const page = await account(); fail = ["late"]; page.mark("shop"); await page.press("Get the key");
    expect([page.off("Get the key"), page.boxes().map(({ disabled }) => disabled)]).toEqual([true, [true, true, true]]);
    await page.leave(); free(); await page.settle(); await page.back(); expect(page.text()).toContain("Your key for shop is ready");
  });
  it("is asked for again with the same secret after a lost answer, and with another one for other marks", async () => {
    const page = await account(); fail = ["lost", [503, "Not finished"], "lost"]; await madeWith(page, "shop");
    expect([page.rows().length, page.marks(), page.alerts().length]).toEqual([1, ["shop"], 1]);
    await page.press("Get the key"); await page.press("Get the key"); page.mark("api"); await page.press("Get the key");
    const secrets = changes().map(({ body }) => body.secret); expect([secrets[1] === secrets[0], secrets[2] === secrets[0], secrets[3] === secrets[0], server.keys.length]).toEqual([true, true, false, 2]);
  });
  it("gets another secret after a no, and after a key", async () => {
    const page = await account(); fail = [[409, "Disconnected"]]; await madeWith(page, "shop"); await page.press("Get the key"); await page.press("Done"); await page.press("New key"); await madeWith(page, "shop");
    expect(new Set(changes().map(({ body }) => body.secret)).size).toBe(3);
  });
  it("keeps the marks and not the old problem when its form closes, or when something was disconnected", async () => {
    server.keys = [key("k", "shop"), key("l", "api")]; server.computers = [computer("a", "Mac")]; const page = await account(), full: [number, string] = [409, "5 keys already"]; await page.press("New key"); page.mark("shop");
    const again = async () => { fail = [full]; await page.press("Get the key"); expect(page.alerts().map(words)).toEqual(["5 keys already"]); };
    await again(); await page.press("Cancel"); await page.press("New key"); expect([page.alerts(), page.marks()]).toEqual([[], ["shop"]]);
    await again(); await page.press("Change projects of shop, code K"); await page.press("Cancel"); await page.press("New key"); expect([page.alerts(), page.marks()]).toEqual([[], ["shop"]]);
    await again(); await page.press("Disconnect api, code L"); expect([page.alerts(), page.marks()]).toEqual([[], ["shop"]]);
    await again(); fail = ["lost"]; await page.press("Disconnect Mac, code A"); expect(page.alerts()).toEqual([]);
  });
  it("has no old problem when its form comes by itself, because every key is gone", async () => {
    for (const [close, press, left] of [["Change projects of shop, code K", "Save", CHANGED], ["Cancel", "Disconnect Mac, code A", "Not finished"]]) {
      server.keys = [key("k", "shop")]; server.computers = [computer("a", "Mac")]; const page = await account(); await page.press("New key"); page.mark("shop"); fail = [[409, "5 keys already"]]; await page.press("Get the key");
      await page.press(close); server.keys = []; fail = close === "Cancel" ? [[503, "Not finished"]] : []; await page.press(press); expect([page.count("Get the key"), page.alerts().map(words)]).toEqual([1, [left]]);
    }
  });
  it("is there also when the account cannot be read anymore", async () => {
    const page = await account(), real = globalThis.fetch; await madeWith(page, "shop"); await page.leave(); vi.stubGlobal("fetch", async () => { throw new TypeError("no net"); }); await page.back(); vi.stubGlobal("fetch", real);
    expect(page.text()).toContain(`TOSCANINI_HISTORY_KEY=${changes()[0].body.secret}`);
  });
  it("shows the id beside two projects with one name", async () => {
    server.projects = [{ id: "my-shop-1", name: "My Shop", twin: true }, { id: "my-shop-2", name: "my-shop", twin: true }, project("api")];
    expect((await account()).boxes().map(({ name }) => name)).toEqual(["My Shop my-shop-1", "my-shop my-shop-2", "api"]);
  });
  it("copies each line, and selects it when the browser does not let it", async () => {
    const copied: string[] = [], selected: unknown[] = []; vi.stubGlobal("navigator", { clipboard: { writeText: async (text: string) => { copied.push(text); } } }); vi.stubGlobal("getSelection", () => ({ selectAllChildren: (box: unknown) => { selected.push(box); } }));
    const page = await account(); await madeWith(page, "shop"); await page.press("Copy the line"); await page.press("Copy the address");
    expect([copied, page.text().split("Copied.").length]).toEqual([[`TOSCANINI_HISTORY_KEY=${changes()[0].body.secret}`, "studio.test"], 3]);
    vi.stubGlobal("navigator", {}); await page.press("Copy the line"); expect([selected.length, page.text().includes("It is selected. Copy it with your keyboard")]).toEqual([1, true]);
  });
});

describe("the projects of a key", () => {
  const change = async (...names: string[]) => { server.keys = [key("k", ...names), key("l", "website")]; const page = await account(); await page.press(`Change projects of ${namesOf(idsOf(...names), three)}, code K`); return page; };
  it("are saved with what the page had, gone ones too, and the row says the new ones", async () => {
    server.keys = [key("k", "shop", "gone")]; const page = await account(); await page.press("Change projects of shop, code K"); expect([page.marks(), page.count("New key")]).toEqual([["shop"], 0]);
    page.mark("shop"); expect(page.off("Save")).toBe(true); page.mark("api"); await page.press("Save");
    expect(changes()).toEqual([{ method: "PUT", path: "/api/account", body: { email: ME, id: "k", projects: idsOf("api"), was: idsOf("shop", "gone") } }]);
    expect([page.rows().map((row) => row.slice(0, 3)), page.count("New key"), reads()]).toEqual([["api"], 1, 1]);
  });
  it("stay as they were after Cancel", async () => {
    const page = await change("shop"); page.mark("api"); await page.press("Cancel"); expect([changes(), page.rows().length]).toEqual([[], 2]);
    await page.press("Change projects of shop, code K"); expect(page.marks()).toEqual(["shop"]);
  });
  it("are read again when another window changed them, and what it took out stays out", async () => {
    const page = await change("shop", "api"); server.keys[0].projects = idsOf("shop"); page.mark("website"); await page.press("Save");
    expect([page.marks(), page.alerts().map(words), page.off("Save")]).toEqual([["shop", "website"], [CHANGED], false]);
    await page.press("Save"); expect([server.keys[0].projects, changes()[1].body.was, page.alerts()]).toEqual([idsOf("shop", "website"), idsOf("shop"), []]);
  });
  it("are saved also when only the answer was lost, and wait when it was not done", async () => {
    const page = await change("shop"); page.mark("api"); fail = [[503, "Not finished"], "lost"]; await page.press("Save"); expect([page.marks(), page.alerts().map(words)]).toEqual([["shop", "api"], ["Not finished"]]);
    await page.press("Save"); expect([page.alerts(), page.rows()[0].startsWith("shop and api")]).toEqual([[], true]);
  });
  it("say that the key is gone when another window disconnected it", async () => {
    const page = await change("shop"); server.keys.shift(); page.mark("api"); await page.press("Save"); expect([page.rows().length, page.alerts().map(words), page.count("Save")]).toEqual([1, [CHANGED], 0]);
    await page.press("Disconnect website, code L"); expect(page.alerts()).toEqual([]);
  });
});

describe("Studio around it", () => {
  const base = starter as unknown as Flow, flows = ["main", "other"].map((id) => ({ ...bare(base), id, rev: 1, name: id, project: "" })), shop = { id: "shop", rev: 1, name: "shop", path: "", areas: [], types: null, flow: "main", base: bare(base), changes: NO_CHANGES };
  const good = (web: boolean) => ({ web, flows, projects: [shop], members: [], lessons: [], kept: [], problems: [], skills: [], catalog: { checked: "", skills: [] }, community: [], ready: { small: base, complete: base }, recommended: {}, sync: { on: false, kept: true, changed: 0, problem: "", retry: false, told: true } });
  const studio = async () => { const page = open(() => createElement(App)); await page.settle(); return page; };
  const title = (page: ReturnType<typeof open>) => page.all().filter(({ type }) => type === "h1").map(words), pill = (page: ReturnType<typeof open>) => page.all().find(({ props }) => props.href === "#/account" && props.className === "pill");
  it("opens Account also when Studio could not open, and only Account", async () => {
    const page = await studio(); expect([title(page), pill(page)?.props["aria-current"]]).toEqual([["Account"], "page"]); expect(page.text()).toContain(ME);
    place.hash = "#/projects"; expect(title(await studio())).toEqual(["Studio could not open"]);
  });
  it("has Account in the header only on the web, without Sign out and Auto save there", async () => {
    state = [200, good(true)]; const page = await studio(), header = words(page.all().find(({ type }) => type === "header")!);
    expect([title(page), pill(page)?.props["aria-current"], /Sign out|Auto save/.test(header)]).toEqual([["Account"], "page", false]);
    place.hash = "#/projects"; const other = await studio(); expect([title(other), pill(other)?.props["aria-current"], other.text().includes("Auto save")]).toEqual([["Projects"], undefined, true]);
    expect(other.all().find((one) => one.type === "a" && words(one) === "Your computers")?.props.href).toBe("#/account");
    place.hash = "#/account"; state = [200, good(false)]; asked = []; const local = await studio(); expect([title(local), pill(local), reads()]).toEqual([["Projects"], undefined, 0]);
  });
  it("still says there what is not saved yet", async () => {
    kept.set("toscanini.autosave", "off"); state = [200, good(true)]; const heard: Record<string, () => void> = {}; vi.stubGlobal("addEventListener", (name: string, run: () => void) => { heard[name] = run; });
    place.hash = "#/projects"; const page = await studio();
    page.all().find(({ type, props }) => type === "select" && props["aria-label"] === "Flow of shop")!.props.onChange({ target: { value: "other" } }); place.hash = "#/account"; heard.hashchange(); await page.settle(); vi.stubGlobal("addEventListener", () => {});
    expect(title(page)).toEqual(["Account"]); expect(page.text()).toContain("Not saved yet"); expect(page.count("Save")).toBe(1);
  });
});

describe("the requests", () => {
  it("send the account on screen with each change", async () => {
    await api.makeKey(ME, { secret: "s", projects: ["a"] }); await api.changeKey(ME, "k", ["b"], ["a"]).catch(() => {}); await api.disconnect(ME, "k");
    expect(asked).toEqual([{ method: "POST", path: "/api/account", body: { email: ME, secret: "s", projects: ["a"] } }, { method: "PUT", path: "/api/account", body: { email: ME, id: "k", projects: ["b"], was: ["a"] } }, { method: "DELETE", path: "/api/account", body: { email: ME, id: "k" } }]);
  });
  it("sign in and come back to Account when the visit ended, once, and not for a button", async () => {
    vi.stubGlobal("fetch", async () => answer(401, { error: "Ended" })); const no = (one: Promise<unknown>) => one.catch(() => {});
    await no(api.disconnect(ME, "k")); expect(went).toEqual([]);
    vi.setSystemTime(Date.now() + 60_000); await no(api.state()); await no(api.account()); expect(went).toEqual(["/auth/computers"]);
    vi.setSystemTime(Date.now() + 60_000); await no(api.account()); expect(went).toEqual(["/auth/computers", "/auth/computers"]);
    place.hash = "#/flows"; await no(api.state()); expect(went.at(-1)).toBe("reload");
  });
  it("do not take an answer that was cut for a yes", async () => {
    vi.stubGlobal("fetch", async () => new Response('{"key":', { status: 200 }));
    const wrong = await api.makeKey(ME, { secret: "a", projects: [] }).catch((error: unknown) => error); expect([wrong instanceof Error, isUnclear(wrong)]).toEqual([true, true]);
    expect([new Error("cut"), new Refused("", 503), new Refused("", 409), new Refused("", 401)].map(isUnclear)).toEqual([true, true, false, false]);
  });
});
