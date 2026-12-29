// Loaded before the command in the tests, in place of the network: every repository on GitHub has the skills of the ready-made
// flows and those that init suggests, each with one short text. A server of the test, on this computer, answers for itself.
import { readFileSync } from "node:fs";

const data = (name) => JSON.parse(readFileSync(new URL(`../studio/data/${name}.json`, import.meta.url), "utf8"));
const agents = [data("default-flow"), data("small-team-flow")].flatMap((flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench]);
const suggested = Object.values(data("recommended"));
const refs = [...new Map([...data("catalog").skills.filter(({ id }) => suggested.includes(id)), ...agents.flatMap((agent) => [agent.skill, ...Object.values(agent.skills ?? {}), ...(agent.more ?? [])])].filter((skill) => skill?.repo).map((skill) => [skill.id, skill])).values()];
const { fetch } = globalThis;
globalThis.fetch = async (url, options) => {
  if (String(url).startsWith("http://127.0.0.1:")) return fetch(url, options);
  const [, repo] = String(url).match(/^https:\/\/(?:api\.github\.com\/repos|raw\.githubusercontent\.com)\/([^/]+\/[^/]+)/) ?? [];
  const tree = refs.filter((skill) => skill.repo === repo).map((skill) => ({ type: "blob", mode: "100644", size: 9, path: `${skill.path ? `${skill.path}/` : ""}SKILL.md` }));
  if (!tree.length) return new Response("Not found", { status: 404 });
  return new Response(String(url).startsWith("https://api.") ? JSON.stringify({ tree }) : "A skill.\n");
};
