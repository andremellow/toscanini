// What Studio's screen and the command line both need to know about a flow: the changes of a project and the people of the
// team in it. The types are in changes.d.mts.
//
// A project keeps only what it changes in the flow it follows. Studio's screen and the command line both use
// applyChanges to get the flow a project really runs.

const agentsOf = (flow) => [...flow.steps.flatMap((step) => step.agents), ...flow.bench];

export function applyChanges(base, changes) {
  const all = new Map([...agentsOf(base).map((agent) => ({ ...agent, ...changes.agents[agent.id] })), ...changes.added].map((agent) => [agent.id, agent]));
  const pick = (ids) => ids.flatMap((id) => all.get(id) ?? []);
  const { layout } = changes;
  if (!layout) return { ...base, steps: base.steps.map((step) => ({ ...step, agents: pick(step.agents.map((agent) => agent.id)) })), bench: pick(base.bench.map((agent) => agent.id)) };
  const steps = layout.steps.map((step) => ({ ...step, agents: pick(step.agents) }));
  const bench = pick(layout.bench);
  const seen = new Set(layout.seen), arrived = (agent) => !seen.has(agent.id);
  base.steps.forEach((step, at) => {
    const fresh = pick(step.agents.filter(arrived).map((agent) => agent.id));
    if (!fresh.length) return;
    const here = steps.find((other) => other.id === step.id);
    if (here) { here.agents = [...here.agents, ...fresh]; return; }
    const before = new Set(base.steps.slice(0, at).map((other) => other.id));
    steps.splice(steps.findLastIndex((mine, place) => before.has(mine.id) && steps.findIndex((other) => other.id === mine.id) === place) + 1, 0, { ...step, agents: fresh });
  });
  bench.push(...pick(base.bench.filter(arrived).map((agent) => agent.id)));
  // A step left empty because the global flow dropped it and its agents goes too. One the project emptied stays.
  const wanted = (step) => step.agents.length || base.steps.some((other) => other.id === step.id) || !layout.steps.find((other) => other.id === step.id)?.agents.length;
  return { ...base, steps: steps.filter(wanted), bench };
}

export const mapAgents = (flow, change) => ({ ...flow, steps: flow.steps.map((step) => ({ ...step, agents: step.agents.map(change) })), bench: flow.bench.map(change) });

// Someone of the team is the same everywhere. An agent with a `member` takes these from that person, and keeps for itself
// when it joins, what it may do, and the instructions and rules that only count in that place.
const PERSON = ["name", "color", "face", "about", "skill", "skills"];
export const personOf = (member) => Object.fromEntries(PERSON.map((key) => [key, member[key]]));
const latest = (agent, members) => { const member = agent.member && members.find(({ id }) => id === agent.member); return member ? { ...agent, ...personOf(member) } : agent; };
/** Gives every agent that is someone of the team the latest name, face and skills of that person. */
export function dress(flow, members) {
  return mapAgents(flow, (agent) => latest(agent, members));
}
export function dressProject(project, members) {
  const { base, changes } = project;
  return { ...project, base: dress(base, members), changes: { ...changes, agents: Object.fromEntries(Object.entries(changes.agents).map(([id, change]) => [id, latest(change, members)])), added: changes.added.map((agent) => latest(agent, members)) } };
}
/** All an agent follows: what the person brings, then what only counts here. */
export function whole(agent, members) {
  const member = agent.member && members.find(({ id }) => id === agent.member);
  if (!member) return agent;
  return { ...agent, ...personOf(member), instructions: [member.instructions, agent.instructions].filter((text) => text.trim()).join("\n\n"), rules: [...member.rules, ...agent.rules] };
}
/** The same agent without the team: it keeps all it follows, but from now on it is on its own and has no memory. */
export const apart = (agent, members) => ({ ...whole(agent, members), member: "" });
