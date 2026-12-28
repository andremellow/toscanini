# Releasing

For the owner of the npm package `maestro-toscanini`. Nobody else can publish it.

## Once

Make an account on [npmjs.com](https://www.npmjs.com), turn on two-factor authentication, and run `npm login`.

## Each version

1. Write the new version in the four files that have it. The first command changes `package.json` and `package-lock.json`; change `VERSION` and `.codex-plugin/plugin.json` by hand, and the version `tests/cli.test.mjs` expects.

   ```sh
   npm version 0.10.7 --no-git-tag-version
   ```

2. Give the version its own section in `CHANGELOG.md`, commit, and merge to `main`.
3. From an updated and clean `main`:

   ```sh
   npm publish --dry-run   # everything except sending
   npm publish
   ```

Before sending, npm runs `scripts/check-release.mjs`. It refuses when the versions disagree, when a file is not committed, or when `studio/dist` was not built from the current `studio/src`, and says what to do. It builds the page again, so it takes a while and needs internet.

A version can be published only once. To correct one, publish the next.

## See that it arrived

```sh
npm view maestro-toscanini version
toscanini upgrade
toscanini --version
```

A computer that chose GitHub or a file with `--from` stays there. So does one that ran any `toscanini upgrade` before 0.10.6: GitHub was remembered even without `--from`. Run `toscanini upgrade --from npm` there once, or install from npm by hand; after that a plain `toscanini upgrade` uses npm.
