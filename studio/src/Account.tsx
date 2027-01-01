import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type AccountPage } from "./api";
import { CloudKeys, dayOf, Entry, isUnclear, saidOf, type KeyMaker } from "./CloudKeys";
import { Problem } from "./ui";

const Part = ({ title, about, children }: { title: string; about: ReactNode; children: ReactNode }) => <section aria-label={title}><div><h2>{title}</h2>{about}</div><div>{children}</div></section>;

/** Who is signed in, and what is connected to the account. It needs nothing of Studio itself, so it also opens when Studio cannot. */
export function Account({ maker }: { maker: KeyMaker }) {
  const [account, setAccount] = useState<AccountPage | null>(null), [problem, setProblem] = useState<ReactNode>("");
  const changes = useRef(0), shown = useRef("");
  const look = useCallback(async () => {
    try {
      // An answer from before something was changed here would bring it back, so it is asked again.
      for (;;) {
        const start = changes.current, fresh = await api.account();
        if (start !== changes.current) continue;
        // Another account was signed in meanwhile, in another window. What is on screen stays, and is not mixed with it.
        if (shown.current && shown.current !== fresh.email) return null;
        shown.current = fresh.email; maker.claim(fresh.email); setAccount(fresh); setProblem(""); return fresh;
      }
    } catch (error) { setProblem(saidOf(error)); return null; }
  }, []);
  useEffect(() => { look(); }, [look]);
  const put = (change: (now: AccountPage) => AccountPage) => { changes.current += 1; setAccount((now) => now && change(now)); };
  const disconnect = async (id: string) => {
    try { await api.disconnect(shown.current, id); } catch (error) {
      const fresh = isUnclear(error) ? await look() : null;
      // It was done, and only the answer was lost.
      if (!fresh || [...fresh.computers, ...fresh.keys].some((one) => one.id === id)) throw error;
    }
    put((now) => ({ ...now, computers: now.computers.filter((one) => one.id !== id), keys: now.keys.filter((one) => one.id !== id) }));
    // There may be room for a new key now.
    maker.edit({ problem: "" });
  };
  const { email, computers, keys, projects } = account ?? { email: "", computers: [], keys: [], projects: null };
  return (
    <main className="page account">
      <div className="title"><h1>Account</h1><a className="outline" href="/auth/logout">Sign out</a></div>
      {account ? <p className="lead">You are signed in as {email}.</p> : problem ? <div className="lead"><Problem>{problem}</Problem><button type="button" className="solid" onClick={look}>Try again</button></div> : <p className="lead quiet">Opening…</p>}
      {account && <Part title="Your computers" about={<p className="quiet">They have the same flows, team and projects as this account.</p>}>
        {computers.length ? <><ul>{computers.map(({ id, name, at, code }) => <Entry key={id} name={name || "A computer"} about={`Connected ${dayOf(at)}`} code={code} onGone={() => disconnect(id)} />)}</ul><p className="quiet after">To connect another one, run <code>toscanini login</code> on it.</p></>
          : <p className="none">None yet. Run <code>toscanini login</code> on a computer to connect it.</p>}
      </Part>}
      {/* The line of a new key is shown only once, so it is there also when the rest could not be read. */}
      {(account || (problem && maker.made)) && <Part title="Tasks in the cloud" about={<><p className="quiet">When your coding agent works on a machine in the cloud, not on your computer, that machine is not signed in here. A key lets its tasks show in your History.</p><p><strong>Only work on your computers? You do not need this.</strong></p></>}>
        <CloudKeys email={email} keys={keys} projects={projects} maker={maker} look={look} onGone={disconnect} onKey={(key) => put((now) => ({ ...now, keys: now.keys.some(({ id }) => id === key.id) ? now.keys.map((one) => (one.id === key.id ? key : one)) : [...now.keys, key] }))} />
      </Part>}
      {(account || problem) && <Part title="Delete your account" about={<p className="quiet">Everything on the web is deleted for good. Your computers keep what they have.</p>}><a className="outline red" href="/auth/delete">Delete my account</a></Part>}
    </main>
  );
}
