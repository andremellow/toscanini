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

// An agent follows as many skills as the person wants. `for` says when each one counts: "" is always, a technology is only
// there, and REST is wherever none of the ones for a technology fits. On disk the first general one is `skill`, the first one
// for each technology is in `skills`, and all others are in `more`, because the first two are older than `more`.
export const REST = "rest";
const isFor = (technology) => technology !== "" && technology !== REST;
export function skillsOf(agent) {
  const more = (agent.more ?? []).map(({ for: technology = "", ...skill }) => ({ skill, for: technology }));
  const list = [...Object.entries(agent.skills).map(([technology, skill]) => ({ skill, for: technology })), ...(agent.skill ? [{ skill: agent.skill, for: REST }] : []), ...more];
  // Without a skill for a technology there is nothing to be the rest of.
  return list.some((item) => isFor(item.for)) ? list : list.map(({ skill }) => ({ skill, for: "" }));
}
/** The same list, in the shape that is saved. */
export function withSkills(list) {
  const kept = { skill: null, skills: {}, more: [] }, some = list.some((item) => isFor(item.for));
  for (const item of list) {
    const technology = some ? item.for : REST;
    if (technology === REST && !kept.skill) kept.skill = item.skill;
    else if (isFor(technology) && !kept.skills[technology]) kept.skills[technology] = item.skill;
    else kept.more.push({ ...item.skill, ...(some && technology ? { for: technology } : {}) });
  }
  return kept;
}
/** One version of a skill. Two agents can follow the same skill at different ones. Some ids already have it. */
export const skillKey = ({ id, sha }) => (!sha || id.includes(sha.slice(0, 12)) ? id : `${id}@${sha}`);
export const eachOnce = (skills) => skills.filter((skill, at) => skills.findIndex((other) => skillKey(other) === skillKey(skill)) === at);
/** What counts where these technologies are, and when. None means they are not known, and then an agent made for some of them
    is there for those. */
export function following(agent, technologies) {
  const known = technologies.length ? technologies : agent.when?.technologies ?? [];
  const list = skillsOf(agent), rest = !known.length || known.some((id) => !list.some((item) => item.for === id));
  return list.filter((item) => (item.for === REST ? rest : !item.for || known.includes(item.for)));
}
/** The skills of `following`, each once. */
export const skillsFor = (agent, technologies) => eachOnce(following(agent, technologies).map(({ skill }) => skill));

// Someone of the team is the same everywhere. An agent with a `member` takes these from that person, and keeps for itself
// when it joins, what it may do, and the instructions and rules that only count in that place.
const PERSON = ["name", "color", "face", "about", "skill", "skills"];
// `more` is always there, so that a project can say that someone has no more skills where the shared flow gives some.
export const personOf = (member) => ({ ...Object.fromEntries(PERSON.map((key) => [key, member[key]])), more: member.more ?? [] });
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
