// Run by .github/workflows/publish.yml on main, after the tests. Publishes the version of package.json when npm does not have it.

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SETUP = "First limit the environment npm to the branch main, in this repository's Settings on GitHub. Then, on npmjs.com, in the package's Settings, Trusted publishing, add GitHub Actions with user andremellow, repository toscanini, workflow publish.yml, environment npm, and allow npm publish. Run the Publish workflow again within 2 days. See docs/releasing.md.";
const plain = (version) => /^\d+\.\d+\.\d+$/.test(version);
const compare = (a, b) => a.localeCompare(b, "en", { numeric: true });

/** What npm has: its versions, or null when the package does not exist. Any other answer is an error, never "not there". */
async function onNpm(name, get) {
  let why;
  try {
    const answer = await get(`https://registry.npmjs.org/${name}`, { headers: { accept: "application/vnd.npm.install-v1+json" }, signal: AbortSignal.timeout(30_000) });
    if (answer.status === 404) return null;
    const versions = answer.ok && (await answer.json()).versions;
    if (versions && typeof versions === "object") return versions;
    why = `it answered ${answer.status}`;
  } catch (error) { why = error.message; }
  throw new Error(`npm did not say which versions it has (${why}). Nothing was published. Run this workflow again.`);
}

/** The login of this workflow failed, and not because npm refused it (4xx). npm says it only in its verbose lines, and ends in ENEEDAUTH both ways. */
const loginUnanswered = (output) => /oidc Fail(ed token exchange|ed to fetch id_token|ure with message)/.test(output) && !/POST 4(?!29)\d\d \S*\/oidc\/token\/exchange/.test(output);

/** Returns what happened, as [level, message]. Throws when the version should be on npm and is not. */
export async function publishRelease({ name, version }, get, publish) {
  if (!plain(version)) throw new Error(`${version} is not a version like 1.2.3. Publish it by hand.`);
  const versions = await onNpm(name, get);
  if (!versions) return ["warning", `${name} is not on npm yet, so ${version} was not published. The first version is published by hand: see docs/releasing.md.`];
  if (versions[version]) return ["notice", `${name} ${version} is already on npm. Nothing to publish.`];
  const newest = Object.keys(versions).filter(plain).sort(compare).at(-1);
  if (newest && compare(version, newest) < 0) return ["warning", `${name} ${version} was not published: npm already has ${newest}, which is newer.`];

  const { status, output } = publish();
  if (status === 0) return ["notice", `${name} ${version} is on npm.`];
  // npm's list can be some minutes old.
  if (/cannot publish over the previously published/i.test(output)) return ["notice", `${name} ${version} is already on npm. Nothing to publish.`];
  const [, higher] = /Cannot implicitly apply the "latest" tag because previously published version (\S+) is higher/i.exec(output) ?? [];
  if (higher) return ["warning", `${name} ${version} was not published: npm already has ${higher}, which is newer.`];
  if (loginUnanswered(output)) throw new Error(`${name} ${version} was not published: npm or GitHub did not answer when this workflow logged in. Run this workflow again.`);
  if (!/\b(ENEEDAUTH|E401|E404)\b/.test(output)) throw new Error(`${name} ${version} was not published. See above what npm says.`);
  const message = `${name} ${version} was not published: npm does not accept this workflow. ${SETUP}`;
  // Only what this workflow published is signed. Once it worked, a refusal is a failure and not a setting still to be made.
  if (Object.values(versions).some(({ dist }) => dist?.attestations)) throw new Error(message);
  return ["warning", message];
}

// Without the scripts of package.json: the release check already ran with the tests, and it installs other people's code.
function npmPublish() {
  if (!process.env.GITHUB_ACTIONS) throw new Error("This is only for GitHub Actions. On a computer, use npm publish.");
  const result = spawnSync("npm", ["publish", "--ignore-scripts", "--loglevel=verbose"], { encoding: "utf8", stdio: ["ignore", "inherit", "pipe"] });
  if (result.error) throw result.error;
  process.stderr.write(result.stderr);
  return { status: result.status, output: result.stderr };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const [level, message] = await publishRelease(JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")), fetch, npmPublish);
    console.log(`::${level}::${message}`);
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
