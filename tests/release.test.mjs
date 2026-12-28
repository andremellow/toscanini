import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { checkMac, releaseMac, releaseText } from "../scripts/mac-release.mjs";
import { publishRelease } from "../scripts/publish-release.mjs";

const skip = process.platform === "win32";
const read = (...path) => readFileSync(join(...path), "utf8");

test("the package has what a computer needs, and nothing of the server", { skip }, () => {
  const out = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const [{ files, size }] = JSON.parse(out.stdout), packed = new Set(files.map((file) => file.path));
  assert.ok(size < 1_000_000, `${size} bytes`);
  for (const path of ["scripts/web.mjs", "scripts/check-release.mjs", "scripts/publish-release.mjs", "scripts/mac-release.mjs", "scripts/studio/account.mjs", "scripts/studio/firestore.mjs", "scripts/studio/hub.mjs", "scripts/studio/site.mjs", "docs/web.md", "docs/releasing.md", "brand/toscanini-maestro.png", "firestore.rules"]) assert.ok(!packed.has(path), path);
  assert.deepEqual([...packed].filter((path) => /^(tests|dashboard|site|studio\/src|\.toscanini|\.claude|\.github)\/|__pycache__|\.pyc$/.test(path)), []);
  const kept = spawnSync("git", ["ls-files", "skills", "templates", "scripts/flow", "studio/dist", "studio/data"], { encoding: "utf8" }).stdout.trim().split("\n");
  assert.ok(kept.some((path) => /^studio\/dist\/assets\/listen-.*\.js$/.test(path)), "login's page needs it");
  for (const path of [...kept, "scripts/web.json", "scripts/workflow.py", "scripts/doctor", "scripts/inspect-project", "scripts/install-project", "scripts/update-project", "scripts/verify", "brand/toscanini-workflow.svg", ".codex-plugin/plugin.json", "VERSION"]) assert.ok(packed.has(path), path);
  for (const path of packed) if (path.startsWith("scripts/") && path.endsWith(".mjs")) {
    for (const [, to] of read(path).matchAll(/(?:from|import\(|import)\s*"(\.[^"]+)"/g)) assert.ok(packed.has(join(dirname(path), to)), `${path} needs ${to}`);
  }
  for (const [, file] of read("studio/dist/index.html").matchAll(/(?:src|href)="\.?\/?(assets\/[^"]+)"/g)) assert.ok(packed.has(`studio/dist/${file}`), file);
  for (const [, address] of read("README.md").matchAll(/<img[^>]* src="([^"]+)"/g)) assert.match(address, /^https:/, "npm's page does not have the pictures of the repository");
});

test("npm checks the release before publishing, and Python's leftovers stay out", () => {
  const { scripts, files } = JSON.parse(read("package.json"));
  assert.equal(scripts.prepublishOnly, "node scripts/check-release.mjs");
  assert.ok(files.includes("!**/__pycache__"));
});

test("a release is refused until the versions agree, everything is committed and the page is built", { skip }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "toscanini-release-"))), root = join(top, "repo"), bin = join(top, "bin");
  const git = (...args) => { const out = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root, encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); };
  const put = (path, text) => { mkdirSync(join(root, path, ".."), { recursive: true }); writeFileSync(join(root, path), text); };
  const check = () => spawnSync(process.execPath, ["scripts/check-release.mjs"], { cwd: root, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, npm_config_dry_run: "true" } });
  const refused = (why) => { const out = check(); assert.equal(out.status, 1, out.stdout); assert.match(out.stderr, why); };
  const back = () => { git("reset", "-q", "--hard"); git("clean", "-qfd"); };
  mkdirSync(bin);
  // Stands for the real build: the page is made from its source, and nothing happens in a dry run.
  writeFileSync(join(bin, "npm"), '#!/bin/sh\n[ "$*" = "run studio:build" ] || exit 2\n[ ! -e ../broken ] || exit 1\n[ -n "$npm_config_dry_run" ] || cp studio/src/page studio/dist/page\n', { mode: 0o755 });
  const versions = { "package.json": '{ "version": "1.0.0" }', "package-lock.json": '{ "version": "1.0.0", "packages": { "": { "version": "1.0.0" } } }', VERSION: "1.0.0\n", ".codex-plugin/plugin.json": '{ "version": "1.0.0" }' };
  for (const [path, text] of Object.entries({ ...versions, "studio/src/page": "one", "studio/dist/page": "one" })) put(path, text);
  assert.ok(existsSync("scripts/check-release.mjs"));
  cpSync("scripts/check-release.mjs", join(root, "scripts/check-release.mjs"));
  git("init", "-q"); git("add", "."); git("commit", "-qm", "first");
  for (const _ of [1, 2]) { const out = check(); assert.equal(out.status, 0, out.stderr); }
  for (const [path, text] of Object.entries(versions)) { put(path, text.replace("1.0.0", "1.0.1")); refused(new RegExp(`versions.*${path.replaceAll(".", "\\.")} 1\\.0\\.1`, "s")); back(); }
  put("package-lock.json", versions["package-lock.json"].replace('"": { "version": "1.0.0"', '"": { "version": "1.0.1"')); refused(/versions.*\(packages\) 1\.0\.1/s); back();
  writeFileSync(join(top, "broken"), ""); refused(/could not be built/); rmSync(join(top, "broken"));
  put("studio/src/page", "two"); refused(/not committed.*studio\/src\/page/s);
  git("commit", "-qam", "page"); refused(/studio\/dist.*studio\/dist\/page/s); back();
  put("new.txt", ""); refused(/not committed.*new\.txt/s); back();
  rmSync(join(root, ".git"), { recursive: true }); refused(/Git could not say/);
});

test("GitHub publishes only a version that npm does not have, and says what is missing", async () => {
  const signed = { dist: { attestations: {} } }, has = (...versions) => async () => Response.json({ versions: Object.fromEntries(versions.map((version) => [version, {}])) });
  let sent = 0;
  const run = (get, output = "", version = "0.10.9") => { sent = 0; return publishRelease({ name: "pack", version }, get, () => { sent += 1; return { status: output ? 1 : 0, output }; }); };
  const says = async (work, level, text, times) => { const [is, message] = await work; assert.equal(is, level); assert.match(message, text); assert.equal(sent, times); };
  const fails = async (work, text, times) => { await assert.rejects(work, text); assert.equal(sent, times); };

  await says(run(has("0.10.8")), "notice", /0\.10\.9 is on npm/, 1);
  await says(run(has("0.9.0", "0.10.9")), "notice", /already on npm/, 0);
  await says(run(has("0.9.0", "0.10.10", "0.2.0")), "warning", /npm already has 0\.10\.10/, 0);
  await says(run(has("0.9.0", "1.0.0-beta.1")), "notice", /is on npm/, 1);
  await says(run(async () => new Response("{}", { status: 404 })), "warning", /not on npm yet.*by hand/, 0);

  for (const get of [async () => new Response("", { status: 503 }), async () => new Response("<html>"), async () => Response.json({}), async () => { throw new TypeError("fetch failed"); }]) await fails(run(get), /did not say.*Nothing was published/, 0);
  await fails(run(has("0.10.8"), "", "0.11.0-beta.1"), /by hand/, 0);

  await says(run(has("0.10.8"), "npm error code ENEEDAUTH"), "warning", /was not published.*Trusted publishing.*publish\.yml/, 1);
  await fails(run(async () => Response.json({ versions: { "0.10.8": signed } }), "npm error code ENEEDAUTH"), /was not published.*Trusted publishing/, 1);
  await says(run(has("0.10.8"), "npm error You cannot publish over the previously published versions: 0.10.9."), "notice", /already on npm/, 1);
  await fails(run(has("0.10.8"), "npm error code E500"), /See above/, 1);
  await says(run(has("0.10.8"), 'npm error Cannot implicitly apply the "latest" tag because previously published version 0.10.10 is higher than the new version 0.10.9. You must specify a tag using --tag.'), "warning", /npm already has 0\.10\.10/, 1);

  // npm hides why the login failed: only the lines before ENEEDAUTH tell a refusal from no answer.
  const exchange = (status) => `npm http fetch POST ${status} https://registry.npmjs.org/-/npm/v1/oidc/token/exchange/package/pack 9ms\n`, failed = "npm verbose oidc Failed token exchange request with body message: Unknown error\n", refused = "npm error code ENEEDAUTH";
  for (const status of [400, 401, 404]) await says(run(has("0.10.8"), exchange(status) + failed + refused), "warning", /Trusted publishing.*environment npm/, 1);
  for (const lines of [exchange(503) + failed, exchange(429) + failed, failed, "npm verbose oidc Failed to fetch id_token from GitHub: received an invalid response\n", "npm verbose oidc Failure with message: request to https://github.example failed, reason: socket hang up\n"]) await fails(run(has("0.10.8"), lines + refused), /did not answer.*Run this workflow again/, 1);
});

const sha = "a".repeat(40), other = "b".repeat(40), ZIP = "Toscanini-Studio-0.10.9-mac-arm64.zip";

test("a Mac app is made only for the commit that npm has as this version", async () => {
  const no = async () => new Response("", { status: 503 }), missing = async () => new Response("{}", { status: 404 });
  const npm = (versions) => async () => Response.json({ versions: Object.fromEntries(Object.entries(versions).map(([version, gitHead]) => [version, { gitHead }])) });
  let waits;
  const run = (...answers) => { waits = 0; return checkMac({ name: "pack", version: "0.10.9", commit: sha }, (...args) => (answers.length > 1 ? answers.shift() : answers[0])(...args), async (ms) => { assert.equal(ms, 20_000); waits += 1; }); };
  const says = async (work, make, level, text, times) => { const out = await work; assert.deepEqual([out.make, out.level], [make, level]); assert.match(out.message, text); assert.equal(waits, times); };

  await says(run(npm({ "0.10.8": other, "0.10.9": sha })), true, "notice", /0\.10\.9/, 0);
  await says(run(npm({ "0.10.9": other })), false, "notice", new RegExp(`already.*${other}`), 0);
  await says(run(npm({ "0.10.9": undefined })), false, "notice", /does not say which commit/, 0);
  await says(run(npm({ "0.10.8": other, "0.10.10": other })), false, "notice", /0\.10\.10, which is newer/, 0);
  await says(run(npm({ "0.10.10": other, "0.9.0": other, "0.2.0": other })), false, "notice", /0\.10\.10, which is newer/, 0);
  await says(run(npm({ "0.10.8": other, "1.0.0-beta.1": other })), false, "warning", /not on npm after 10 minutes/, 30);
  await says(run(npm({ "0.10.8": other }), missing, no, npm({ "0.10.9": sha })), true, "notice", /0\.10\.9/, 3);
  await says(run(npm({ "0.10.8": other })), false, "warning", /not on npm after 10 minutes/, 30);
  await says(run(missing), false, "warning", /not on npm after 10 minutes.*Re-run all jobs/, 30);
  await assert.rejects(run(...Array(30).fill(missing), no), /did not say.*Re-run failed jobs/);
  for (const get of [no, async () => new Response("<html>"), async () => Response.json({}), async () => { throw new TypeError("fetch failed"); }]) {
    await assert.rejects(run(get), /did not say.*Re-run failed jobs/);
    assert.equal(waits, 30);
  }
});

/** GitHub's releases, as far as this needs them. `stop` breaks at a request, before it does anything, with its own error if it gives one. */
function fakeGitHub({ releases = [], tags = {}, objects = {}, stop } = {}) {
  const writes = [];
  let id = 100;
  const gh = async (method, path, body) => {
    const stopped = stop?.(method, path);
    if (stopped) throw stopped instanceof Error ? stopped : new Error("GitHub did not answer");
    if (method !== "GET") writes.push(`${method} ${path.replace(/^https:\/\/uploads\.example/, "")}`);
    const [, page] = /^\/releases\?per_page=100&page=(\d+)$/.exec(path) ?? [];
    if (page) return releases.slice((page - 1) * 100, page * 100);
    if (path.startsWith("/git/ref/tags/")) { const object = tags[path.slice(14)]; return object ? { object: typeof object === "string" ? { type: "commit", sha: object } : object } : null; }
    if (path.startsWith("/git/tags/")) return { object: objects[path.slice(10)] };
    if (method === "POST" && path === "/releases") { id += 1; const made = { id, assets: [], upload_url: `https://uploads.example/releases/${id}/assets{?name,label}`, ...body }; releases.unshift(made); return made; }
    const [, to, name] = /^https:\/\/uploads\.example\/releases\/(\d+)\/assets\?name=(.+)$/.exec(path) ?? [];
    if (to) {
      const { assets } = releases.find((release) => release.id === Number(to));
      assert.ok(!assets.some((asset) => asset.name === name), "GitHub refuses a second file with the same name");
      const asset = { id: id += 1, name, state: "uploaded", body };
      assets.push(asset);
      return asset;
    }
    const [, kind, which] = /^\/releases\/(assets\/)?(\d+)$/.exec(path);
    if (method === "DELETE" && kind) { for (const release of releases) release.assets = release.assets.filter((asset) => asset.id !== Number(which)); return null; }
    assert.equal(method, "PATCH");
    const release = releases.find((one) => one.id === Number(which));
    Object.assign(release, body);
    if (!release.draft) tags[release.tag_name] ??= release.target_commitish;
    return release;
  };
  return { gh, releases, tags, objects, writes };
}
const old = (id, more) => ({ id, tag_name: "v0.10.9", draft: false, body: "By hand", target_commitish: "main", assets: [], upload_url: `https://uploads.example/releases/${id}/assets{?name,label}`, ...more });
const toRelease = (github) => releaseMac({ version: "0.10.9", commit: sha, file: ZIP, zip: "the app", text: "The text" }, github.gh);

test("a new version gets a tag and a public release with the Mac app, once", async () => {
  const github = fakeGitHub();
  assert.match(await toRelease(github), /v0\.10\.9 has/);
  const [release] = github.releases;
  assert.deepEqual([github.releases.length, release.draft, release.body, release.make_latest, github.tags["v0.10.9"]], [1, false, "The text", "legacy", sha]);
  assert.deepEqual(release.assets.map(({ name, body }) => [name, body]), [[ZIP, "the app"]]);
  assert.deepEqual(github.writes, ["POST /releases", `POST /releases/101/assets?name=${ZIP}`, "PATCH /releases/101"]);
  assert.match(await toRelease(github), /already has/);
  assert.equal(github.writes.length, 3);
});

test("a release that stopped half way is completed, and never made twice", async () => {
  for (const stop of [(_, path) => path.startsWith("https:"), (method) => method === "PATCH"]) {
    let broken = true;
    const github = fakeGitHub({ stop: (...request) => broken && stop(...request) });
    await assert.rejects(toRelease(github), /did not answer/);
    assert.deepEqual([github.releases[0].draft, github.tags], [true, {}]);
    const [{ name, target_commitish }] = github.releases;
    assert.deepEqual([name, target_commitish], ["v0.10.9", sha]);
    broken = false;
    await toRelease(github);
    assert.deepEqual([github.releases.length, github.releases[0].draft, github.releases[0].assets.length, github.tags["v0.10.9"]], [1, false, 1, sha]);
  }
  const half = fakeGitHub({ releases: [...Array.from({ length: 100 }, (_, id) => old(id, { tag_name: `v0.0.${id}` })), old(200, { draft: true, assets: [{ id: 7, name: ZIP, state: "starter" }, { id: 8, name: "notes.txt", state: "uploaded" }] })] });
  await toRelease(half);
  const { assets, draft, body } = half.releases.at(-1);
  assert.deepEqual([half.releases.length, draft, body, assets.map(({ name, state }) => `${name} ${state}`)], [101, false, "By hand", ["notes.txt uploaded", `${ZIP} uploaded`]]);
  assert.equal(half.tags["v0.10.9"], sha, "and not where main is now");
});

test("a public release with half of the app gets all of it, and is chosen over a draft", async () => {
  const github = fakeGitHub({ tags: { "v0.10.9": sha }, releases: [old(1, { draft: true }), old(2, { assets: [{ id: 8, name: "notes.txt", state: "uploaded" }, { id: 7, name: ZIP, state: "starter" }] })] });
  await toRelease(github);
  assert.deepEqual(github.writes, ["DELETE /releases/assets/7", `POST /releases/2/assets?name=${ZIP}`]);
  assert.deepEqual(github.releases[1].assets.map(({ name, state }) => `${name} ${state}`), ["notes.txt uploaded", `${ZIP} uploaded`]);
  assert.match(await toRelease(github), /already has/);
  assert.equal(github.writes.length, 2);
});

test("when GitHub refuses to make the tag, the error says how a person makes it, and then it completes", async () => {
  for (const refused of ["POST /releases", "PATCH /releases/101"]) for (const status of [403, 404]) {
    const tags = {};
    const github = fakeGitHub({ tags, stop: (method, path) => !tags["v0.10.9"] && `${method} ${path}` === refused && Object.assign(new Error("no"), { status, what: `GitHub: ${status}` }) });
    await assert.rejects(toRelease(github), ({ message }) => {
      for (const words of [`GitHub: ${status}`, ".github/workflows", `git tag v0.10.9 ${sha}`, "git push origin v0.10.9", "Re-run failed jobs"]) assert.ok(message.includes(words), `${words}: ${message}`);
      return true;
    });
    tags["v0.10.9"] = sha;
    await toRelease(github);
    assert.deepEqual([github.releases.length, github.releases[0].draft, github.releases[0].assets.length], [1, false, 1]);
  }
  // With the tag there, or with another answer, the cause is something else.
  for (const [tags, status] of [[{ "v0.10.9": sha }, 403], [{}, 500]]) await assert.rejects(toRelease(fakeGitHub({ tags, stop: (method) => method === "POST" && Object.assign(new Error("as it was"), { status }) })), /^Error: as it was$/);
});

test("the workflow's script asks npm and GitHub the right things, and fails when they refuse", (t) => {
  const top = mkdtempSync(join(tmpdir(), "toscanini-mac-release-"));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const { name, version } = JSON.parse(read("package.json")), file = `Toscanini-Studio-${version}-mac-arm64.zip`, tag = `v${version}`;
  const zip = join(top, file), fake = join(top, "fetch.mjs"), log = join(top, "log"), output = join(top, "output");
  writeFileSync(zip, "the app");
  // Stands for the network: gives the answers in their order, and writes down what was asked.
  writeFileSync(fake, `import { appendFileSync } from "node:fs";
const answers = JSON.parse(process.env.ANSWERS);
globalThis.fetch = async (url, { method = "GET", headers = {}, body } = {}) => {
  appendFileSync(process.env.LOG, JSON.stringify({ method, url, headers, body: body instanceof Blob ? { blob: await body.text() } : body }) + "\\n");
  if (!answers.length) { console.log("one request too many"); process.exit(9); }
  const [status, answer] = answers.shift();
  return new Response(status === 204 ? null : JSON.stringify(answer), { status });
};
`);
  const run = (args, ...answers) => {
    for (const path of [log, output]) writeFileSync(path, "");
    const out = spawnSync(process.execPath, ["--import", pathToFileURL(fake).href, "scripts/mac-release.mjs", ...args], { encoding: "utf8", env: { ...process.env, ANSWERS: JSON.stringify(answers), LOG: log, GITHUB_ACTIONS: "true", GITHUB_OUTPUT: output, GITHUB_REPOSITORY: "someone/project", GITHUB_SHA: sha, GITHUB_TOKEN: "secret" } });
    return { ...out, asked: read(log).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) };
  };
  const api = "https://api.github.com/repos/someone/project", upload = "https://uploads.example/releases/5/assets";
  const list = `GET ${api}/releases?per_page=100&page=1`, ref = `GET ${api}/git/ref/tags/${tag}`, sent = `POST ${upload}?name=${file}`;
  const release = { id: 5, tag_name: tag, draft: true, assets: [], upload_url: `${upload}{?name,label}` }, gone = [404, { message: "Not Found" }], no = [403, { message: "Resource not accessible by integration" }];
  const lines = (asked) => asked.map(({ method, url }) => `${method} ${url}`);

  let out = run(["check"], [200, { versions: { [version]: { gitHead: sha } } }]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.equal(read(output), `zip=${file}\n`);
  assert.deepEqual(lines(out.asked), [`GET https://registry.npmjs.org/${name}`]);
  assert.doesNotMatch(JSON.stringify(out.asked[0].headers), /install-v1/, "the short document has no gitHead");
  out = run(["check"], [200, { versions: { [version]: { gitHead: other } } }]);
  assert.deepEqual([out.status, read(output)], [0, ""]);

  out = run(["release", zip], gone, [200, []], [201, release], [201, {}], [200, {}]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(lines(out.asked), [ref, list, `POST ${api}/releases`, sent, `PATCH ${api}/releases/5`]);
  for (const { headers } of out.asked) assert.equal(headers.authorization, "Bearer secret");
  const [, , made, app, published] = out.asked;
  assert.deepEqual([made.headers["content-type"], JSON.parse(made.body).tag_name], ["application/json", tag]);
  assert.deepEqual([app.headers["content-type"], app.body], ["application/zip", { blob: "the app" }]);
  assert.deepEqual(JSON.parse(published.body), { draft: false, target_commitish: sha, make_latest: "legacy" });

  out = run(["release", zip], [200, { object: { type: "commit", sha } }], [200, [{ ...release, draft: false, assets: [{ id: 7, name: file, state: "starter" }] }]], [204], [201, {}]);
  assert.equal(out.status, 0, out.stdout + out.stderr);
  assert.deepEqual(lines(out.asked), [ref, list, `DELETE ${api}/releases/assets/7`, sent]);

  for (const refusal of [no, gone]) for (const before of [[gone, [200, []]], [gone, [200, []], [201, release], [201, {}]]]) {
    out = run(["release", zip], ...before, refusal);
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, new RegExp(`^::error::GitHub did not accept (POST|PATCH) /releases.*${refusal[0]}.*git tag ${tag} ${sha}.*git push origin ${tag}.*Re-run failed jobs`));
    assert.equal(out.asked.length, before.length + 1);
  }
  for (const answers of [[no], [gone, [200, []], [201, release], gone]]) {
    out = run(["release", zip], ...answers);
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stdout, /^::error::GitHub did not accept .*40[34].*Re-run failed jobs/);
    assert.doesNotMatch(out.stdout, /git tag/);
  }
});

test("a Mac app that could not be made says what to do, and nothing about the release that may be there", () => {
  const [message] = read(".github/workflows/publish.yml").match(/::error::The Mac app was not made.*/);
  assert.match(message, /nothing was changed in Releases.*Re-run failed jobs.*new version/);
});

test("a release made by hand gets the app and keeps its text, unless its tag is another commit", async () => {
  const byHand = fakeGitHub({ releases: [old(1)], tags: { "v0.10.9": { type: "tag", sha: "note" } }, objects: { note: { type: "commit", sha } } });
  await toRelease(byHand);
  assert.deepEqual([byHand.releases[0].body, byHand.releases[0].assets.length], ["By hand", 1]);
  assert.deepEqual(byHand.writes, [`POST /releases/1/assets?name=${ZIP}`]);
  for (const releases of [[old(1)], [old(1, { draft: true })], []]) {
    const wrong = fakeGitHub({ releases, tags: { "v0.10.9": other } });
    await assert.rejects(toRelease(wrong), (error) => error.message.includes(sha) && error.message.includes(other));
    assert.deepEqual(wrong.writes, []);
  }
});

test("the release says what changed and how to open the app", () => {
  const changelog = "# Changelog\n\n## Unreleased\n\n- Later\n\n## 0.10.90\n\n- No\n\n## 0.10.9\n\n- This\n- That\n\n## 0.10.8\n\n- Before\n";
  const text = releaseText("0.10.9", changelog, sha);
  assert.match(text, /^- This\n- That\n\n## /);
  assert.doesNotMatch(text, /Later|Before|- No/);
  for (const words of [/Apple silicon/, /not notarized/, /Unzip the file below and move/, /^4\. Confirm\./m, /Privacy & Security/, /Open Anyway/, /https:\/\/support\.apple\.com\/102445/]) assert.match(text, words);
  assert.match(releaseText("0.10.7", changelog, sha), new RegExp(`^.*blob/${sha}/CHANGELOG\\.md`));
  const version = read("VERSION").trim();
  assert.doesNotMatch(releaseText(version, read("CHANGELOG.md"), sha), /^What changed/, `CHANGELOG.md needs a section "## ${version}"`);
});
