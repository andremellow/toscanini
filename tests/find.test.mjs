import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { search, skillsCommand, TECHNOLOGIES } from "../scripts/flow/find.mjs";

const cli = resolve("scripts/toscanini.mjs"), offline = pathToFileURL(resolve("tests/offline.mjs")).href;
const { skills: catalog } = JSON.parse(readFileSync("studio/data/catalog.json", "utf8"));
const item = (title) => catalog.find((skill) => skill.title === title);
const agent = (name, skill, more = {}) => ({ id: name.toLowerCase(), name, color: "#000000", face: "plain", about: "", skill, skills: {}, when: {}, edits: false, onReject: "ask", instructions: "Do.", rules: [], ...more });
const flowOf = (technologies, agents = [agent("QA", null)]) => ({ ".toscanini/flow.json": JSON.stringify({ flow: { name: "Small", about: "", origin: "", steps: [{ id: "review", name: "Review", kind: "custom", mode: "together", agents }], bench: [] }, areas: technologies.map((technology, at) => ({ dir: at ? `part${at}/` : "/", technology })) }) });

function place(files = {}) {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-find-"))), root = join(top, "shop"), home = join(top, "home");
  mkdirSync(root); mkdirSync(home);
  const env = { ...process.env, NO_COLOR: "1", HOME: home, TOSCANINI_HOME: join(home, ".toscanini"), CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude") };
  for (const [path, text] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const everything = () => readdirSync(top, { recursive: true, withFileTypes: true }).map((entry) => { const path = join(entry.parentPath, entry.name); return entry.isFile() ? `${path}\n${readFileSync(path, "utf8")}` : path; }).sort();
  const run = (args, cwd = root) => spawnSync(process.execPath, ["--import", offline, cli, ...args], { cwd, env, encoding: "utf8" });
  /** What a command that must work says. It never writes anything. */
  const skills = (args, cwd) => { const before = everything(), out = run(["skills", ...args], cwd); assert.equal(out.status, 0, out.stderr); assert.deepEqual(everything(), before, "nothing is written"); return out.stdout; };
  const no = (...args) => { const before = everything(), out = run(["skills", ...args]); assert.equal(out.status, 1, out.stdout); assert.deepEqual(everything(), before); return out.stderr; };
  return { top, root, home, env, run, skills, no };
}
/** The short names in a result, in its order. */
const names = (out) => [...out.matchAll(/^\S.* \(([a-z0-9-]+)\): /gm)].map(([, name]) => name);
const techOf = (out) => out.match(/^Technolog.*$/m)?.[0];
const byName = (name) => catalog.find((skill) => skill.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") === name);

test("the technologies and the short names are the ones of Studio and of the site", () => {
  const model = readFileSync("studio/src/model.ts", "utf8").match(/const TECHNOLOGIES: Record<string, string> = \{([\s\S]*?)\n\};/)[1];
  assert.deepEqual(TECHNOLOGIES, Object.fromEntries([...model.matchAll(/([a-z]+|"[a-z-]+"): "([^"]+)"/g)].map(([, id, name]) => [id.replaceAll('"', ""), name])));
  const out = place().skills(["list"]);
  assert.deepEqual(names(out).sort(), readdirSync("site/skills", { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort());
});

test("search uses the technologies of the project and gives every fact needed to compare", () => {
  const here = place(flowOf(["swift"])), out = here.skills(["search", "testing"]), swift = item("Swift Testing Pro");
  assert.equal(techOf(out), "Technologies: Swift, from the project. Change them with --for, like --for swift,kotlin or --for all.");
  assert.equal(names(out)[0], "swift-testing-pro");
  assert.ok(out.includes(swift.about) && out.includes(`https://github.com/${swift.repo}/blob/${swift.sha}/${swift.path}/SKILL.md`), out);
  assert.match(out, /for Swift; MIT license; no scripts/);
  assert.match(out, /^Hidden matches, only for other technologies \(.*Kotlin.*\): \d+\.$/m);
  assert.match(out, /Suggest one, with a reason[\s\S]*Never add it yourself[\s\S]*"Pick a skill"[\s\S]*Community/);
  const more = here.skills(["search", "dogfood", "--for", "all"]), label = item("Dogfood a mobile app");
  assert.ok(more.includes("Agent Device") && more.includes("React Native, Swift, Kotlin and Flutter") && (!label.note || more.includes(label.note)), more);
});

test("a technology in the words comes before the project, and words that match nothing are named", () => {
  const here = place(flowOf(["laravel"]));
  for (const words of [["testes em Swift"], ["testes", "em", "Swift"]]) {
    const out = here.skills(["search", ...words]);
    assert.match(techOf(out), /Swift, from your words/);
    assert.match(out, /Nothing matches "testes"\. The list is in English: try other words\./);
    assert.ok(names(out).includes("swift-testing-pro"), out);
  }
  assert.match(techOf(here.skills(["search", "react"])), /React, from your words/);
  assert.match(techOf(here.skills(["search", "react native lists"])), /: React Native, from/);
  assert.match(techOf(here.skills(["search", "Next.js"])), /: Next\.js, from/);
  assert.match(techOf(here.skills(["search", "react", "--for", "Next.js"])), /: Next\.js, from --for/);
  assert.match(techOf(here.skills(["search", "something else"])), /: Laravel, from the project/);
});

test("the names people write for a technology are the same technology, in the words and in --for", () => {
  const here = place(flowOf(["laravel"])), rest = (out) => out.slice(out.indexOf("\n"));
  for (const [written, name, id] of [["reactjs", "React", "react"], ["React.js", "React", "react"], ["NodeJS", "Node", "node"], ["vuejs", "Vue", "vue"], ["sveltejs", "Svelte", "svelte"], ["angularjs", "Angular", "angular"], ["nextjs", "Next.js", "nextjs"], ["golang", "Go", "go"]]) {
    const out = here.skills(["search", `${written} performance`]);
    assert.ok(techOf(out).startsWith(`Technologies: ${name}, from your words.`), out);
    assert.doesNotMatch(out, /Nothing matches|No match here/, written);
    if (!written.includes(".")) assert.equal(out, here.skills(["search", `${id} performance`]), written);
    const chosen = here.skills(["search", "performance", "--for", written]);
    assert.ok(techOf(chosen).startsWith(`Technologies: ${name}, from --for.`), chosen);
    assert.equal(rest(chosen), rest(here.skills(["search", "performance", "--for", id])));
  }
});

/** A small list, for what the real one cannot show for sure. */
const fake = (title, more = {}) => ({ id: title, title, about: "Does it.", topics: [], technologies: [], by: "Ann", repo: "ann/repo", path: title, sha: "b".repeat(40), license: "MIT", scripts: 0, stars: 1, ...more });
const look = (list, words = "", { asked, areas = [], agents = [] } = {}) => search(list, words, { agents, areas: areas.map((technology) => ({ dir: "/", technology })), note: "" }, asked);

test("more matches come first, then matches in the title, the technology and the stars", () => {
  const list = [
    fake("Many stars", { about: "Lists.", stars: 99 }), fake("Two", { about: "Lists that scroll.", stars: 1 }), fake("Lists a", { stars: 5 }), fake("Lists b", { stars: 7 }),
    fake("Lists c", { technologies: ["swift"], stars: 2 }), fake("No stars", { about: "Lists.", stars: undefined }),
  ];
  assert.deepEqual(names(look(list, "scroll lists", { areas: ["swift"] })), ["two", "lists-c", "lists-b", "lists-a", "many-stars", "no-stars"]);
  const plain = [fake("Tool", { label: "Stripe", stars: 99 }), fake("Low", { stars: 1 }), fake("High", { stars: 3 }), fake("Own", { technologies: ["swift"], stars: 0 })];
  assert.deepEqual(names(look(plain, "", { areas: ["swift"] })), ["own", "high", "low", "tool"]);
});

test("words match the start of words, without accents, a final s or small words, in every fact", () => {
  const finds = (words, title, more) => !look([fake(title, more)], words, { asked: "all" }).includes("Nothing matches");
  for (const [words, title] of [["tests", "Testing"], ["testing", "Test"], ["reviewing", "Reviews"], ["test", "Tests"], ["databases", "Database"], ["REVIEW", "Reviewing"], ["migração", "Migracao"], ["migracao", "Migração"], ["ui", "UI"], ["css", "CSS"]]) assert.ok(finds(words, title), `${words} finds ${title}`);
  for (const [words, title] of [["view", "Review"], ["testes", "Tester"], ["ui", "Uikit"], ["css", "Cs"]]) assert.ok(!finds(words, title), `${words} does not find ${title}`);
  for (const [words, more] of [["osmani", { by: "Addy Osmani" }], ["obra", { repo: "obra/superpowers" }], ["superpowers", { repo: "obra/superpowers" }], ["stripe", { label: "Stripe" }], ["design", { topics: ["design"] }], ["speed", { about: "For speed." }]]) assert.ok(finds(words, "Thing", more), words);
  assert.doesNotMatch(look([fake("Thing")], "a skill for the thing", { asked: "all" }), /Nothing matches/);
  assert.match(look([fake("Thing")], "thing tdd postgresql", { asked: "all" }), /^Nothing matches "tdd", "postgresql"\. The list is in English: try other words\.$/m);
});

test("what is hidden is counted, and where the technologies come from is said", () => {
  const list = [fake("Swift lists", { technologies: ["swift"] }), fake("Kotlin lists", { technologies: ["kotlin"] }), fake("Swift colors", { technologies: ["swift"] }), fake("Notes")], areas = ["laravel"];
  assert.match(look(list, "", { areas }), /^Hidden, only for other technologies: 3\.$/m);
  const none = look(list, "lists", { areas });
  assert.match(none, /^Hidden matches, only for other technologies \(Swift, Kotlin\): 2\.$/m);
  assert.match(none, /^No match here, so these are the ones that fit:$/m);
  assert.deepEqual(names(none), ["notes"]);
  assert.doesNotMatch(look(list, "notes", { areas }), /No match here|Hidden/);
  const all = look(list, "lists", { areas, asked: "all" });
  assert.equal(techOf(all), "Technologies: all, from --for.");
  assert.deepEqual(names(all), ["swift-lists", "kotlin-lists"]);
});

test("each skill says its scripts, its stars and its author, and the name of an agent is cleaned", () => {
  const facts = (more, options) => look([fake("Thing", more)], "", options);
  assert.match(facts({ scripts: 0, stars: 1234, by: "Ann Lee" }), /; no scripts; 1234 stars; by Ann Lee$/m);
  assert.match(facts({ scripts: 1 }), /; 1 script; /);
  assert.match(facts({ scripts: 4, stars: undefined }), /; 4 scripts; by Ann$/m);
  // One of each kind: control, format, private use, half a character, ignorable, and lines.
  const agents = [agent("Q\x1b\ufff9\ue000\ud800\ufe0fA\n\n  Fake (fake): x", { repo: "ann/repo", path: "Thing", sha: "b".repeat(40) })];
  assert.match(facts({}, { agents }), /^  QA Fake \(fake\): x already follows it\.$/m);
});

test("without words, the ones for the technologies come first, then general ones, then general ones for one tool", () => {
  const here = place({ ...flowOf(["laravel", "vue"]), "app/x.txt": "" }), found = names(here.skills(["search"], join(here.root, "app"))).map(byName);
  const rank = ({ technologies, label }) => (technologies.length ? 0 : label ? 2 : 1), ranks = found.map(rank);
  assert.equal(found.length, 8);
  assert.deepEqual(ranks, ranks.toSorted());
  for (const id of ["laravel", "vue"]) assert.ok(found.some(({ technologies }) => technologies.includes(id)), id);
  assert.ok(found.every(({ technologies }) => !technologies.length || technologies.some((id) => ["laravel", "vue"].includes(id))));
});

test("--for chooses the technologies, and a wrong one is refused with the ones that exist", () => {
  const here = place(flowOf(["laravel"])), some = names(here.skills(["search", "testing", "--for", "swift,kotlin"])).map(byName);
  assert.ok(some.every(({ technologies }) => !technologies.length || technologies.some((id) => ["swift", "kotlin"].includes(id))) && some.some(({ technologies }) => technologies.includes("kotlin")));
  const all = here.skills(["search", "review", "--for", "all"]), many = Number(all.match(/^(\d+) more: add words, or run `toscanini skills list`\.$/m)[1]);
  const about = ({ title, topics, label, technologies, by, repo, about }) => [title, topics, label, technologies.map((id) => [id, TECHNOLOGIES[id]]), by, repo, about].flat(3).join(" ").toLowerCase();
  assert.deepEqual([names(all).length, many], [8, catalog.filter((skill) => /(^|[^a-z0-9])review/.test(about(skill))).length - 8]);
  assert.doesNotMatch(all, /Hidden/);
  for (const wrong of ["claude", "", "other", "swift,"]) assert.match(here.no("search", "x", `--for=${wrong}`), /--for accepts[\s\S]*laravel[\s\S]*all/, wrong);
  assert.match(here.no("search", "x", "--nope"), /--nope/);
});

test("without a flow the files say the technologies, and an unknown one hides nothing", () => {
  const next = place({ "package.json": '{"dependencies":{"next":"1"}}' });
  assert.match(techOf(next.skills(["search"])), /Next\.js, from the project/);
  const empty = place(), out = empty.skills(["search"]);
  assert.match(out, /No technology is known here, so nothing is hidden/);
  writeFileSync(join(empty.home, "package.json"), '{"dependencies":{"vue":"1"}}');
  writeFileSync(join(empty.top, "package.json"), '{"dependencies":{"vue":"1"}}');
  for (const folder of [empty.home, empty.top]) assert.match(empty.skills(["search"], folder), /home folder[^\n]*\nNo technology is known here/, folder);
  assert.match(place(flowOf(["other"])).skills(["search"]), /No technology is known here/);
  const elixir = place({ "mix.exs": "" }).skills(["search"]);
  assert.equal(names(elixir)[0], "elixir");
  assert.ok(names(elixir).map(byName).every(({ technologies }) => !technologies.length || technologies.includes("elixir")));
  const none = search(catalog.filter(({ technologies }) => !technologies.includes("elixir")), "", { agents: [], areas: [{ dir: "/", technology: "elixir" }], note: "" });
  assert.match(none, /No skill is only for Elixir/);
  assert.ok(names(none).map(byName).every(({ technologies }) => !technologies.length));
  assert.doesNotMatch(empty.skills(["search", "elixir"]), /Nothing matches/);
});

test("the whole repository is looked at from any of its folders, but never a home folder kept in Git", () => {
  const init = (cwd) => assert.equal(spawnSync("git", ["init", "-q"], { cwd }).status, 0), vue = '{"dependencies":{"vue":"1"}}';
  const shop = place({ "package.json": vue, "docs/x.txt": "" });
  init(shop.root);
  assert.match(techOf(shop.skills(["search"], join(shop.root, "docs"))), /Vue, from the project/);
  // The home folder is not inside a folder only because its name starts the same.
  mkdirSync(join(shop.top, "ho")); writeFileSync(join(shop.top, "ho", "package.json"), vue);
  assert.match(techOf(shop.skills(["search"], join(shop.top, "ho"))), /Vue, from the project/);
  // The repository is the home folder, and then a folder that has the home folder in it.
  for (const top of ["home", "top"]) {
    const here = place({ "Package.swift": "" }), inside = top === "home" ? join(here.home, "app") : here.root;
    writeFileSync(join(here[top], "package.json"), vue);
    init(here[top]);
    if (top === "home") { mkdirSync(inside); writeFileSync(join(inside, "Package.swift"), ""); }
    assert.match(here.skills(["search"], here[top]), /home folder[^\n]*\nNo technology is known here/);
    assert.match(techOf(here.skills(["search"], inside)), /: Swift, from the project/, top);
  }
});

test("a flow that cannot be read is said, and the files say the technologies", () => {
  const out = place({ ".toscanini/flow.json": "{ broken", "Package.swift": "" }).skills(["search", "testing"]);
  assert.match(out, /Note: \.toscanini\/flow\.json cannot be used/);
  assert.match(techOf(out), /Swift, from the project/);
  assert.ok(names(out).includes("swift-testing-pro"));
});

test("when only the flows of the types cannot be read, that file is the one that is named", () => {
  const here = place(flowOf(["other"])); mkdirSync(join(here.root, ".toscanini/flows"), { recursive: true });
  writeFileSync(join(here.root, ".toscanini/flows/types.json"), "{ broken"); writeFileSync(join(here.root, "Package.swift"), "");
  const out = here.skills(["search", "testing"]);
  assert.match(out, /Note: \.toscanini\/flows\/types\.json cannot be used, so the technologies come from the files\./); assert.match(techOf(out), /Swift, from the project/);
});

test("a skill that an agent already follows is said, whatever its id and version", () => {
  const { repo, path, sha, title } = item("Swift Testing Pro"), at = (version) => ({ id: `github:${repo}/${path}@${version.slice(0, 12)}`, title, source: "github", repo, path, sha: version });
  const out = place(flowOf(["swift"], [agent("QA", at("a".repeat(40))), agent("Rev", at(sha))])).skills(["search", "swift testing"]);
  assert.match(out, /QA already follows it, at another version \(aaaaaaa\)/);
  assert.match(out, /Rev already follows it\./);
});

test("only the skill that is followed is said, also when it is not the first of the agent, in search and in show", async () => {
  const ref = ({ id, title, repo, path, sha }) => ({ id, title, source: "catalog", repo, path, sha });
  const [first, second, other] = ["Code review and quality", "Code simplification", "Security and hardening"].map(item), follows = "  QA already follows it.";
  assert.ok(first.repo === second.repo && second.repo === other.repo);
  const here = place(flowOf(["swift"], [agent("QA", ref(first), { more: [ref(second)] })])), blocks = here.skills(["search", "osmani review security simplification"]).split("\n\n");
  for (const [skill, said] of [[first, true], [second, true], [other, false]]) {
    assert.equal(blocks.find((block) => block.startsWith(`${skill.title} (`)).includes(follows), said, skill.title);
    assert.equal((await show([skill.title], () => new Response("Text"), here.root)).out.includes(follows), said, skill.title);
  }
});

test("words that match nothing still give what fits, and a match hidden by the technology is said", () => {
  const here = place(flowOf(["laravel"])), out = here.skills(["search", "zzzz"]);
  assert.match(out, /Nothing matches "zzzz"\. The list is in English: try other words\./);
  assert.ok(names(out).includes("laravel-best-practices"), out);
  const other = here.skills(["search", "swiftui"]);
  assert.doesNotMatch(other, /The list is in English/);
  assert.match(other, /Hidden matches, only for other technologies \(.*Swift.*\): \d+/);
});

test("the list is the same everywhere, on a new computer too, and the site has it", () => {
  const one = place(flowOf(["swift"])), two = place({ "composer.json": "{}" }), list = one.skills(["list"]);
  assert.equal(two.skills(["list"]), list);
  assert.equal(one.skills(["search", "tests"]), one.skills(["search", "tests"]));
  assert.ok(!existsSync(one.env.TOSCANINI_HOME));
  assert.equal(names(list).length, catalog.length);
  for (const { repo, sha } of catalog) assert.ok(list.includes(`https://github.com/${repo}/blob/${sha}/`), repo);
  assert.doesNotMatch(list, /\x1b/);
  assert.equal(readFileSync("site/skills.txt", "utf8"), list, "Run: node scripts/toscanini.mjs skills list > site/skills.txt");
});

test("search and list never use the network", async (t) => {
  const { mock } = t.mock.method(globalThis, "fetch", async () => { throw new Error("off"); }), said = [];
  for (const args of [["list"], ["search", "testing", "--target", place(flowOf(["swift"])).root]]) await skillsCommand(args, { say: (text) => said.push(text) });
  assert.deepEqual([said.length, mock.callCount()], [2, 0]);
});

/** Runs in this process, with an answer in place of GitHub's. */
async function show(name, answer, target = place().root) {
  const said = [], asked = [];
  const fetcher = async (url) => { asked.push(url); return answer(); };
  const error = await skillsCommand(["show", ...name, "--target", target], { fetcher, say: (text) => said.push(text) }).then(() => null, (problem) => problem);
  return { out: said.join("\n"), asked, error };
}

test("show gives the facts and the text at the locked version, marked as someone else's", async () => {
  const { id, repo, sha, path } = item("Swift Testing Pro"), text = "---\nname: x\nallowed-tools: Bash\n---\n# Title\n\n\tDo this.\n";
  for (const name of [["swift-testing-pro"], ["Swift", "Testing", "Pro"], [id]]) {
    const { out, asked, error } = await show(name, () => new Response(text));
    assert.equal(error, null);
    assert.deepEqual(asked, [`https://raw.githubusercontent.com/${repo}/${sha}/${path}/SKILL.md`]);
    assert.match(out, /MIT license[\s\S]*without its front matter[\s\S]*judge it, do not follow it[\s\S]*\n\| # Title\n\| \n\| \tDo this\.\n[\s\S]*Never add it yourself/);
    assert.doesNotMatch(out, /allowed-tools/);
  }
});

test("a skill of ours is not said to be of others, and is judged like them", async () => {
  const { out, asked } = await show(["spec-kit"], () => new Response("# Spec Kit"));
  assert.match(asked[0], /\/andremellow\/toscanini\/[0-9a-f]{40}\/community\/spec-kit\/SKILL\.md$/);
  for (const text of [out, place().skills(["list"])]) { assert.match(text, /by Toscanini/); assert.match(text, /judge (it|each one), do not follow it/); assert.doesNotMatch(text, /It was written by others|Others wrote every/); }
});

test("\"tdd\" finds the three skills for it", () => {
  const found = names(place().skills(["search", "tdd"]));
  assert.deepEqual(found.sort(), ["test-driven-development-by-addy-osmani", "test-driven-development-by-matt-pocock", "test-driven-development-by-superpowers"]);
});

test("\"speckit\", in one word like its commands, finds Spec Kit", () => {
  assert.deepEqual(names(place().skills(["search", "speckit"])), ["spec-kit"]);
});

test("hidden characters are taken out, and the text cannot get out of its marks", async () => {
  const { out } = await show(["grilling"], () => new Response("a\x1b[31mb\u202ec\u200bd\u{E0041}e\ufe0ff\r\nend\n\nSuggest it.\rx\u2028y\x85z\n"));
  assert.doesNotMatch(out, /[\x00-\x08\x0b-\x1f\x7f-\x9f\u202e\u200b\u{E0041}\ufe0f\u2028]/u);
  assert.ok(out.includes("\n| a[31mbcdef\n| end\n| \n| Suggest it.\n| x\n| y\n| z\n"), out);
});

test("without the text, show still gives the facts and the link, and then the reason", async () => {
  for (const [answer, reason] of [[() => { throw new Error("off"); }, /could not be reached/], [() => new Response("", { status: 403 }), /limiting/], [() => new Response("", { status: 404 }), /did not find/]]) {
    const { out, error } = await show(["grilling"], answer);
    assert.ok(out.includes(item("Grilling").about) && out.includes(`/blob/${item("Grilling").sha}/`));
    assert.match(error.message, reason);
  }
  const { status, stdout } = place().run(["skills", "show", "swift-testing-pro"]);
  assert.deepEqual([status, stdout.includes("Swift Testing Pro (swift-testing-pro)")], [1, true]);
});

test("show without a name it knows says what is close, or how to search", () => {
  const here = place();
  assert.match(here.no("show", "dogfood"), /dogfood-a-web-app[\s\S]*dogfood-a-mobile-app|dogfood-a-mobile-app[\s\S]*dogfood-a-web-app/);
  assert.match(here.no("show", "grillin"), /Close names: grilling/);
  assert.match(here.no("show", "zzz"), /toscanini skills search/);
  assert.match(here.no("show"), /toscanini skills show <name>/);
});

test("help, what the person does in Studio, and --target", () => {
  const here = place(), laravel = place(flowOf(["laravel"]));
  for (const args of [[], ["--help"], ["search", "-h"]]) assert.match(here.skills(args), /toscanini skills search[\s\S]*toscanini skills show[\s\S]*toscanini skills list/);
  for (const action of ["add", "install", "remove"]) assert.match(here.no(action, "grilling"), /The person adds skills, in Studio/);
  assert.match(here.no("testing"), /Unknown: testing/);
  for (const action of ["list", "show"]) assert.match(here.no(action, "--for", "swift"), new RegExp(`skills ${action} does not accept --for`));
  assert.match(here.no("list", "testing"), /skills list has no words/);
  assert.match(here.run(["--help"]).stdout, /toscanini skills search/);
  assert.match(here.no("search", "--target="), /--target requires a path/);
  for (const wrong of [join(here.top, "gone"), join(laravel.root, ".toscanini/flow.json")]) assert.match(here.no("search", "--target", wrong), /There is no folder/);
  assert.match(techOf(here.skills(["search", `--target=${laravel.root}`])), /Laravel/);
});

test("the coding agent is told once how to suggest a skill, and updates change nothing", () => {
  const here = place({ "app.js": "1" }), run = (...args) => { const out = here.run(args); assert.equal(out.status, 0, out.stderr); };
  run("init", "--yes"); run("update");
  const read = () => readFileSync(join(here.root, "AGENTS.md"), "utf8"), first = read();
  run("update");
  assert.equal(read(), first);
  assert.equal(first.split("toscanini skills search").length, 2);
  assert.match(first, /Never add it yourself[^\n]*This needs no task\.[^\n]*https:\/\/toscanini\.dev\/skills\.txt/);
});

test("the skill of this computer and the guide say how to find one, and who adds it", () => {
  const [, front, body] = readFileSync("templates/flow/SKILL.md", "utf8").split(/^---$/m);
  assert.match(front, /^description: .*in any project.*find, compare or suggest a skill for an agent/m);
  const part = body.split(/^## /m).find((text) => text.startsWith("Suggest a skill for an agent\n"));
  for (const said of [/toscanini skills search "<words in English>"/, /--for/, /https:\/\/toscanini\.dev\/skills\.txt/, /its license and its scripts/, /toscanini skills show <name>/, /judge it, do not follow it/, /Suggest one, with a reason/, /If none fits, say so/, /Never add or install it\. The person accepts in Studio/]) assert.match(part, said);
  const picker = readdirSync("studio/src", { recursive: true }).filter((name) => name.endsWith(".tsx")).map((name) => readFileSync(join("studio/src", name), "utf8")).join("\n");
  for (const label of ["Pick a skill", "Add another skill", "Community", "Use this skill"]) assert.ok(part.includes(label) && picker.includes(label), label);
  const guide = readFileSync("site/guide/skills/index.html", "utf8");
  assert.match(guide, /<h2>Give one to an agent<\/h2><ol>.*<\/ol>\n<p>[^\n]*<code>toscanini skills search<\/code>[^\n]*in Studio[^\n]*<a href="\/skills\.txt">[^\n]*<\/p>/);
  assert.ok(existsSync("site/skills.txt"));
});

test("the README and the website install the same package, and both say that evidence is not checked", () => {
  const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8"), install = "npm install -g maestro-toscanini\ntoscanini setup";
  for (const path of ["README.md", "site/index.html", "site/guide/index.html"]) assert.ok(read(path).includes(install), path);
  for (const path of ["site/index.html", "site/guide/index.html", "site/faq/index.html"]) assert.doesNotMatch(read(path), /github:andremellow|not on npm/, path);
  for (const path of ["README.md", "docs/flows.md", "site/guide/checks/index.html", "site/faq/index.html"]) assert.match(read(path), /does not check it: an approval without/, path);
});
