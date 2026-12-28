import { afterEach, expect, it, vi } from "vitest";
import { api } from "./api";
import type { Flow, Project } from "./model";

afterEach(() => vi.unstubAllGlobals());

it("says in each save that this page knows what comes before and after", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_: string, { body }: RequestInit) => { sent.push(JSON.parse(String(body))); return new Response("{}", { headers: { "content-type": "application/json" } }); });
  await api.saveFlow("one", 1, {} as Flow);
  await api.saveProject({ id: "shop", rev: 1 } as Project);
  expect(sent).toMatchObject([{ sides: true }, { sides: true }]);
});
