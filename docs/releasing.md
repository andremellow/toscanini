# Releasing

For the owner of the npm package `maestro-toscanini`. Nobody else can publish it.

GitHub publishes each version when it reaches `main`, after the tests of that commit pass. No npm token is kept anywhere: npm trusts the file `.github/workflows/publish.yml` of this repository, in the GitHub environment `npm`, which only `main` may use.

## Once

1. Make an account on [npmjs.com](https://www.npmjs.com) and turn on two-factor authentication.
2. Publish the first version [by hand](#by-hand). npm only lets you set up the next step in a package that exists.
3. On GitHub, in the repository's Settings, Environments, open `npm`, or make it with New environment. Under Deployment branches choose Selected branches and tags, and add one rule: the branch `main`.

   Do this before the next step, and look at the rule even when `npm` is already there: GitHub makes the environment by itself the first time the workflow runs, open to every branch. Without the rule, anyone who can push a branch could publish from it.
4. On npmjs.com, open the package, then Settings, Trusted publishing, and choose GitHub Actions:

   | Field | Value |
   | --- | --- |
   | Organization or user | `andremellow` |
   | Repository | `toscanini` |
   | Workflow filename | `publish.yml` |
   | Environment | `npm` |
   | Allowed | `npm publish` |

5. Merge the next version within 2 days, so have it ready before step 4. npm drops a new setting that published nothing by then; if that happens, make it again.

Until this is done, the Publish workflow stays green. When `main` has a version npm does not have, its warning says what is missing.

To merge only what passed, require the check `Tests passed` in the rules of `main` on GitHub.

## Each version

1. Write the new version in the four files that have it. The first command changes `package.json` and `package-lock.json`; change `VERSION` and `.codex-plugin/plugin.json` by hand, and the version `tests/cli.test.mjs` expects.

   ```sh
   npm version <new version> --no-git-tag-version
   ```

2. Give the version its own section in `CHANGELOG.md`, commit, and merge to `main`. The Publish workflow does the rest. The section is also the text of the release on GitHub.

A merge that does not change the version publishes nothing, and neither does a version lower than the newest on npm. When the workflow fails, its error says why. When npm or GitHub did not answer, or after you change the setting on npmjs.com, run it again: Actions, Publish, Run workflow, on `main`.

A version can be published only once. To correct one, publish the next.

## The Mac app

After npm has a new version, the same workflow makes the Mac app, opens it to see that it works, and puts it in the release `v<version>` on GitHub, with its tag. It makes one only for the commit that npm has as that version, so a merge without a new version makes no release.

When a job whose name starts with Mac app fails, the whole run is red, but the package on npm is fine. To repair it, open that run and use Re-run failed jobs: it goes on from what is there, and never makes a second release. Run workflow works too, but only while `main` is still at the commit of that version.

Three cases need something else:

- **The app itself does not work.** Running again makes the same app. Correct it and publish a new version.
- **GitHub refuses to make the release, with 403 or 404.** The likely cause is that a file in `.github/workflows/` changed on `main` after that version, and then GitHub does not let a workflow make the tag. Make it yourself, on the commit the error names, and then use Re-run failed jobs:

  ```sh
  git fetch origin
  git tag v<version> <commit>
  git push origin v<version>
  ```

- **npm took more than 10 minutes to show the version.** The run is green, with a warning, and there is no Mac app. When `npm view maestro-toscanini version` shows the version, open that run and use Re-run all jobs: no job failed, so there is no failed one to run again.

A release you made by hand for the version gets the app and keeps its text. When the tag `v<version>` is on another commit, the job stops, names both commits and changes nothing: correct the tag and use Re-run failed jobs.

The app is not notarized by Apple. After the first release, download it on another Mac and follow the text of the release, to see that it is enough.

## By hand

For the first version, and for when GitHub cannot publish. From an updated and clean `main`:

```sh
npm login
npm publish --dry-run   # everything except sending
npm publish
```

Before sending, npm runs `scripts/check-release.mjs`. It refuses when the versions disagree, when a file is not committed, or when `studio/dist` was not built from the current `studio/src`, and says what to do. It builds the page again, so it takes a while and needs internet. On GitHub the same check runs with the tests.

Publishing by hand does not make the Mac app. When npm shows the version, and while `main` is still at that commit, use Actions, Publish, Run workflow, on `main`.

## See that it arrived

```sh
npm view maestro-toscanini version
toscanini upgrade
toscanini --version
```

The Mac app is in [Releases](https://github.com/andremellow/toscanini/releases), some minutes later.

A computer that chose GitHub or a file with `--from` stays there. So does one that ran any `toscanini upgrade` before 0.10.6: GitHub was remembered even without `--from`. Run `toscanini upgrade --from npm` there once, or install from npm by hand; after that a plain `toscanini upgrade` uses npm.
