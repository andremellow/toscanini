// Run by .github/workflows/publish.yml, after npm has the version. Says if a Mac app has to be made, and puts it in the version's release on GitHub.

import { appendFileSync, openAsBlob, readFileSync } from "node:fs";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const REPOSITORY = "https://github.com/andremellow/toscanini";
const LOOK_EVERY = 20_000, LOOKS = 31; // 10 minutes
const AGAIN = "Use Re-run failed jobs in this run. The package on npm is not affected.";
const plain = (version) => /^\d+\.\d+\.\d+$/.test(version);
const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });

/** What npm has: its versions, none when the package does not exist, or null when it did not say. The short document has no gitHead. */
async function onNpm(name, get) {
  try {
    const answer = await get(`https://registry.npmjs.org/${name}`, { signal: AbortSignal.timeout(10_000) });
    if (answer.status === 404) return {};
    const versions = answer.ok && (await answer.json()).versions;
    return versions && typeof versions === "object" ? versions : null;
  } catch { return null; }
}

/** Only the commit that npm has as this version makes the app, so a merge without a new version makes none. */
export async function checkMac({ name, version, commit }, get, wait) {
  const no = (level, message) => ({ make: false, level, message });
  let versions;
  for (let look = 1; look <= LOOKS; look += 1) {
    if (look > 1) await wait(LOOK_EVERY); // npm can take some minutes to show what it just got
    versions = await onNpm(name, get);
    if (!versions) continue;
    if (versions[version]) {
      const { gitHead } = versions[version];
      if (gitHead === commit) return { make: true, level: "notice", message: `The Mac app of ${version} will be made.` };
      return no("notice", gitHead ? `No new version: ${version} is already on npm, from commit ${gitHead}. No Mac app to make.` : `npm does not say which commit ${version} came from. No Mac app was made.`);
    }
    const newest = Object.keys(versions).filter(plain).sort(compare).at(-1);
    if (newest && compare(version, newest) < 0) return no("notice", `npm does not have ${version}, and has ${newest}, which is newer. No Mac app to make.`);
  }
  if (!versions) throw new Error(`npm did not say which versions it has. No Mac app was made. ${AGAIN}`);
  return no("warning", `${version} is not on npm after 10 minutes, so no Mac app was made. If npm has it now, use Re-run all jobs in this run. If not, see what the job Publish on npm says.`);
}

/** The text of the release: what changed, and how to open the app. */
export function releaseText(version, changelog, commit) {
  const section = changelog.split(/^## /m).slice(1).find((part) => part.split("\n", 1)[0].trim() === version);
  const changes = section?.slice(section.indexOf("\n")).trim() || `What changed is in [CHANGELOG.md](${REPOSITORY}/blob/${commit}/CHANGELOG.md).`;
  return `${changes}

## Toscanini Studio for Mac

Only for Macs with Apple silicon. The app is signed ad hoc and not notarized by Apple, so macOS blocks a downloaded copy until you allow it:

1. Unzip the file below and move Toscanini Studio to Applications.
2. Try to open it once. macOS says that it cannot check it.
3. Open System Settings > Privacy & Security, scroll down and press Open Anyway. The button stays for about an hour after you tried.
4. Confirm. macOS may ask for the password of your Mac.

Apple explains it in https://support.apple.com/102445. To hear when a task waits for you, allow notifications when macOS asks.
`;
}

/** The commit of a tag, or null when there is no such tag. */
async function commitOf(tag, gh) {
  let object = (await gh("GET", `/git/ref/tags/${tag}`))?.object;
  while (object?.type === "tag") ({ object } = await gh("GET", `/git/tags/${object.sha}`));
  return object?.sha ?? null;
}

/** Asking for the tag of a draft finds nothing, so this looks at all the releases. */
async function findRelease(tag, gh) {
  const found = [];
  for (let page = 1; ; page += 1) {
    const releases = await gh("GET", `/releases?per_page=100&page=${page}`);
    found.push(...releases.filter((release) => release.tag_name === tag));
    if (releases.length < 100) return found.find((release) => !release.draft) ?? found[0];
  }
}

/** Does only what is missing, so it can run again after it stopped anywhere. The release is seen, and the tag made, only when the file is there. */
export async function releaseMac({ version, commit, file, zip, text }, gh) {
  const tag = `v${version}`, tagged = await commitOf(tag, gh);
  if (tagged && tagged !== commit) throw new Error(`The tag ${tag} is commit ${tagged}, and npm has ${version} from ${commit}. Nothing was changed on GitHub. Correct the tag first. ${AGAIN}`);
  // Making the tag is refused to a workflow when a file in .github/workflows is not the same in that commit and in main, and no permission of this job changes that.
  const making = (...request) => gh(...request).catch((error) => {
    if (tagged || ![403, 404].includes(error.status)) throw error;
    throw new Error(`${error.what}. The likely cause: main changed a file in .github/workflows after this version, and then GitHub does not let a workflow make the tag ${tag}. Running again does not repair it. A person has to make the tag: git fetch origin && git tag ${tag} ${commit} && git push origin ${tag}. Then: ${AGAIN}`);
  });
  const release = await findRelease(tag, gh) ?? await making("POST", "/releases", { tag_name: tag, target_commitish: commit, name: tag, body: text, draft: true });
  const there = release.assets.find((asset) => asset.name === file);
  if (there?.state === "uploaded" && !release.draft) return `The release ${tag} already has ${file}. Nothing to do.`;
  if (there?.state !== "uploaded") {
    if (there) await gh("DELETE", `/releases/assets/${there.id}`); // an upload that stopped half way keeps the name
    await gh("POST", `${release.upload_url.replace(/\{.*$/, "")}?name=${encodeURIComponent(file)}`, zip);
  }
  // With legacy GitHub compares the versions, so an older one that ends later is not Latest.
  if (release.draft) await making("PATCH", `/releases/${release.id}`, { draft: false, target_commitish: commit, make_latest: "legacy" });
  return `The release ${tag} has ${file}: ${REPOSITORY}/releases/tag/${tag}`;
}

/** Null when a GET finds nothing. Any other refusal is an error. */
function github(repository, token) {
  return async (method, path, body) => {
    const file = body instanceof Blob;
    const why = (reason, status) => {
      const what = `GitHub did not accept ${method} ${path.replace(/\?.*/, "")}: ${reason}`;
      return Object.assign(new Error(`${what}. ${AGAIN}`), { status, what });
    };
    let answer;
    try {
      answer = await fetch(path.startsWith("/") ? `https://api.github.com/repos/${repository}${path}` : path, {
        method,
        headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", authorization: `Bearer ${token}`, ...(body && { "content-type": file ? "application/zip" : "application/json" }) },
        body: file || !body ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(file ? 600_000 : 30_000),
      });
      if (method === "GET" && answer.status === 404) return null;
      if (answer.ok) return answer.status === 204 ? null : await answer.json();
    } catch (error) { throw why(error.message); }
    throw why(`${answer.status} ${(await answer.text().catch(() => "")).replace(/\s+/g, " ").slice(0, 300)}`, answer.status);
  };
}

async function main([command, path]) {
  const { GITHUB_ACTIONS, GITHUB_OUTPUT, GITHUB_REPOSITORY, GITHUB_SHA: commit, GITHUB_TOKEN } = process.env;
  if (!GITHUB_ACTIONS) throw new Error("This is only for GitHub Actions. On a computer, see desktop/README.md.");
  const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const { name, version } = JSON.parse(read("package.json"));
  if (command === "check") {
    const { make, level, message } = await checkMac({ name, version, commit }, fetch, sleep);
    if (make) appendFileSync(GITHUB_OUTPUT, `zip=Toscanini-Studio-${version}-mac-arm64.zip\n`);
    return [level, message];
  }
  if (command !== "release" || !path) throw new Error("Use: mac-release.mjs check, or mac-release.mjs release <zip>");
  return ["notice", await releaseMac({ version, commit, file: basename(path), zip: await openAsBlob(path), text: releaseText(version, read("CHANGELOG.md"), commit) }, github(GITHUB_REPOSITORY, GITHUB_TOKEN))];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [level, message] = await main(process.argv.slice(2));
    console.log(`::${level}::${message}`);
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
