# Toscanini Studio for Mac

The same Studio as `toscanini studio`, in an app: its own window, a number on the Dock icon, and a notice when a task starts to wait for you. It is a first version, for Macs with Apple silicon, and each person builds their own.

## Build it

On a Mac, with Node 22.12 or newer:

```sh
cd desktop
npm ci
npm run app
```

The app is in `desktop/out/`. Move it to Applications and open it from there. It is signed only for this computer, so macOS may refuse a copy that was downloaded or sent by someone else.

To update it, get the new code, run `npm ci` and `npm run app` again, quit the app and replace it. `toscanini upgrade` does not change it: the app has its own copy of Studio. Its version is in About.

`npm start` opens the same thing without making the app. While the installed app is open, it only brings that one forward, unless `TOSCANINI_HOME` and `TOSCANINI_APP_PORT` are set (see below).

## How it works

- It uses the same data as the command line, `~/.toscanini`. Both can be open at the same time.
- Studio is only open to this computer, at `http://127.0.0.1:4411`. When another program uses that port, the app says so.
- Closing the window leaves the app running, so notices still come. Quit with Command Q.
- Notices need a permission: macOS asks the first time one is sent. If you missed it, turn them on in System Settings > Notifications > Toscanini Studio. The number on the Dock icon comes without it.
- Every 10 seconds it looks at the tasks of the projects that Studio knows. It never writes in a project. Tasks in a Git worktree are not seen.
- "Open at Login" is in the app's menu, and is off until you turn it on.

## Working on it

`main.mjs` is the app, `waiting.mjs` decides what to announce, and `build.mjs` packs what `npm pack` gives with those two files. `npm test` needs no Electron.

To try it without touching your own data, set `TOSCANINI_HOME` to an empty folder and `TOSCANINI_APP_PORT` to another port. The app's own settings then stay in that folder too.
