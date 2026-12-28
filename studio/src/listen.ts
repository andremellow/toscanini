import { deleteApp, initializeApp } from "firebase/app";
import { connectAuthEmulator, initializeAuth, inMemoryPersistence, signInWithCustomToken } from "firebase/auth";
import { doc, initializeFirestore, onSnapshot } from "firebase/firestore";
import type { Pass } from "./api";

/** Firestore calls `heard` with the number of the account now and each time it grows. `lost` means it will not call anymore. */
export async function listen(pass: Pass, heard: (seq: number) => void, lost: () => void) {
  const app = initializeApp({ apiKey: pass.apiKey, projectId: pass.project }, `studio-${Date.now()}`);
  try {
    // Kept only while the page is open: the next one asks for its own.
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    if (pass.signInEmulator) connectAuthEmulator(auth, pass.signInEmulator, { disableWarnings: true });
    await signInWithCustomToken(auth, pass.token);
    const store = initializeFirestore(app, pass.emulator ? { host: pass.emulator, ssl: false } : {});
    const stop = onSnapshot(doc(store, pass.path), (found) => { if (found.exists()) heard(found.get("seq")); }, () => { lost(); deleteApp(app); });
    return () => { stop(); deleteApp(app); };
  } catch (error) { deleteApp(app); throw error; }
}
