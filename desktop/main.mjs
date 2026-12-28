// Toscanini Studio as an app: the same local server and page as `toscanini studio`, in a window of its own.

import { join, resolve } from "node:path";
import { app, BrowserWindow, dialog, Menu, Notification, session, shell } from "electron";
import { readTask } from "maestro-toscanini/scripts/flow/task.mjs";
import { createStudio } from "maestro-toscanini/scripts/studio.mjs";
import { openStore } from "maestro-toscanini/scripts/studio/store.mjs";
import { createWatch, noticeFor } from "./waiting.mjs";

// Always the same address, because the page keeps its settings by address.
const PORT = Number(process.env.TOSCANINI_APP_PORT || 4411), ADDRESS = `http://127.0.0.1:${PORT}`;
const LOOK_EVERY = 10_000, TIME_TO_SAVE = 1000, CRASHED_AGAIN = 30_000;

let window, quitting = false, triedToSave = false, asking = false, leaveUnsaved = false, secondTry, crashedAt = -Infinity;
const notices = new Set(); // one that nobody holds is forgotten, and its click with it

if (process.env.TOSCANINI_HOME) app.setPath("userData", join(resolve(process.env.TOSCANINI_HOME), "app"));

function show() {
  if (!window) return;
  if (window.isMinimized()) window.restore();
  window.show();
  window.focus();
}

function hide() {
  if (!window.isFullScreen()) return window.hide();
  // Hidden while it fills the screen, it would leave a black one behind.
  window.once("leave-full-screen", () => window.hide());
  window.setFullScreen(false);
}

/** False when the port is taken and the person gave up. */
async function listen(server) {
  for (;;) {
    try {
      await new Promise((done, fail) => { server.once("error", fail); server.listen(PORT, "127.0.0.1", () => { server.off("error", fail); done(); }); });
      return true;
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
      const { response } = await dialog.showMessageBox({ type: "warning", message: "Toscanini Studio could not open", detail: `Another program is using port ${PORT} of this computer. Close it and try again.`, buttons: ["Try again", "Quit"], defaultId: 0, cancelId: 1 });
      if (response === 1) return false;
    }
  }
}

function openWindow() {
  const refuse = (_contents, _permission, answer) => answer(false);
  session.defaultSession.setPermissionRequestHandler(refuse);
  session.defaultSession.setPermissionCheckHandler(() => false);
  window = new BrowserWindow({ width: 1360, height: 860, minWidth: 380, minHeight: 480, title: "Toscanini Studio" });
  const page = window.webContents;
  const outside = (url) => { if (url.startsWith("https://")) shell.openExternal(url); };
  page.setWindowOpenHandler(({ url }) => { outside(url); return { action: "deny" }; });
  page.on("will-navigate", (event) => { if (new URL(event.url).origin !== ADDRESS) { event.preventDefault(); outside(event.url); } });
  window.on("close", (event) => { if (!quitting) { event.preventDefault(); hide(); } });
  window.on("closed", () => { window = null; });
  page.on("will-prevent-unload", holdUnsaved);
  page.on("render-process-gone", (_event, { reason }) => { if (reason !== "clean-exit") bringBack(reason); });
  return window.loadURL(ADDRESS);
}

/** The page stopped, and the window shows nothing. It opens again by itself once. If it soon stops again, the person decides. */
async function bringBack(reason) {
  console.error(`The page stopped: ${reason}`);
  const again = performance.now() - crashedAt < CRASHED_AGAIN;
  crashedAt = performance.now();
  if (again) {
    show();
    const { response } = await dialog.showMessageBox(window, { type: "warning", message: "Studio stopped working", detail: "It was opened again, and stopped again.", buttons: ["Try again", "Quit"], defaultId: 0, cancelId: 1 });
    if (response === 1) return app.quit();
  }
  window?.webContents.reload();
}

/** The page has changes that are not saved. With auto save on it is already saving them, so it gets a moment before anyone is asked. */
async function holdUnsaved(event) {
  if (leaveUnsaved) return event.preventDefault(); // here this means: close anyway
  if (!quitting) return; // a reload
  quitting = false;
  if (asking) return;
  if (!triedToSave) {
    triedToSave = true;
    secondTry = setTimeout(() => app.quit(), TIME_TO_SAVE);
    return;
  }
  asking = true;
  clearTimeout(secondTry); // the person may have asked to quit again before it
  show();
  const { response } = await dialog.showMessageBox(window, { type: "warning", message: "Some changes are not saved", detail: "If you quit now, they are lost.", buttons: ["Stay", "Quit without saving"], defaultId: 0, cancelId: 0 });
  asking = triedToSave = false;
  if (response === 1) { leaveUnsaved = true; app.quit(); }
}

function setMenu() {
  const atLogin = () => app.getLoginItemSettings().openAtLogin;
  // The mark is what macOS says, not what was asked: it can refuse, or be changed in System Settings.
  const mark = () => { Menu.getApplicationMenu().getMenuItemById("login").checked = atLogin(); };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: app.name, submenu: [
      { role: "about" }, { type: "separator" },
      { id: "login", label: "Open at Login", type: "checkbox", checked: atLogin(), click: ({ checked }) => { app.setLoginItemSettings({ openAtLogin: checked }); mark(); } },
      { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" },
    ] },
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }] },
    { label: "Window", submenu: [{ role: "close" }, { role: "minimize" }, { role: "zoom" }, { type: "separator" }, { role: "front" }] },
  ]));
  app.on("did-become-active", mark);
}

function announce(fresh) {
  const words = noticeFor(fresh);
  if (!words) return;
  const notice = new Notification(words);
  notices.add(notice);
  notice.on("click", show);
  notice.on("close", () => notices.delete(notice));
  notice.on("failed", (_event, error) => { notices.delete(notice); console.error(`The notice was not shown: ${error}`); });
  notice.show();
}

function watch(store) {
  const look = createWatch(readTask, console.error);
  const now = () => {
    try {
      const { count, fresh } = look(store.projects([]).items);
      app.setBadgeCount(count);
      announce(fresh);
    } catch (error) { console.error(error); } // the next look may work
  };
  now();
  setInterval(now, LOOK_EVERY);
}

async function open() {
  setMenu();
  const server = createStudio();
  if (!await listen(server)) return app.exit();
  const store = openStore();
  app.on("will-quit", (event) => {
    event.preventDefault();
    session.defaultSession.flushStorageData();
    server.close(() => { store.close(); app.exit(); });
    server.closeAllConnections();
  });
  await openWindow();
  watch(store);
}

app.on("before-quit", () => { quitting = true; });
app.on("second-instance", show);
app.on("activate", show);

// Not `await app.whenReady()`: Electron waits for this file to end before it is ready.
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(open).catch((error) => { dialog.showErrorBox("Toscanini Studio could not open", error.message); app.exit(1); });
