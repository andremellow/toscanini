// Loaded before the command in the tests, in place of the network: every repository on GitHub has the skills of the ready-made
// flow, each with one short text.
import { readFileSync } from "node:fs";

const flow = JSON.parse(readFileSync(new URL("../studio/data/default-flow.json", import.meta.url), "utf8"));
const refs = [...flow.steps.flatMap((step) => step.agents), ...flow.bench].flatMap((agent) => [agent.skill, ...Object.values(agent.skills ?? {}), ...(agent.more ?? [])]).filter((skill) => skill?.repo);
globalThis.fetch = async (url) => {
  const [, repo] = String(url).match(/^https:\/\/(?:api\.github\.com\/repos|raw\.githubusercontent\.com)\/([^/]+\/[^/]+)/) ?? [];
  const tree = refs.filter((skill) => skill.repo === repo).map((skill) => ({ type: "blob", mode: "100644", size: 9, path: `${skill.path ? `${skill.path}/` : ""}SKILL.md` }));
  if (!tree.length) return new Response("Not found", { status: 404 });
  return new Response(String(url).startsWith("https://api.") ? JSON.stringify({ tree }) : "A skill.\n");
};
