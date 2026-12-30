// Lessons a coding agent suggested from what a flow rejected or let through. They wait here until the person decides.
//
//   suggestion   one lesson for one agent of a task, or that there was nothing to learn from it
//
// They stay on this computer: this kind is not one of the shared ones in sync.mjs, and it leaves and comes back with its project.
// Only what the person accepts becomes a lesson, and it travels as every lesson does.

import { createHash } from "node:crypto";
import { applyChanges, mapAgents, personOf, placeFor, placesOf, withPlace } from "./changes.mjs";
import { cleanLesson, cleanMember, cleanProject, isId } from "./flow.mjs";
import { bare, keyOf, plain, RECORDS, refOf, TAKEN_OUT } from "./runs.mjs";
import { Conflict } from "./sync.mjs";

const KIND = "suggestion", MOST = 200;
const oneLine = (text) => text.replace(/\s+/g, " ").trim();
const inSteps = (flow) => flow.steps.flatMap((step) => step.agents), agentsOf = (flow) => [...inSteps(flow), ...flow.bench];
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The same words for the same agent in the same task, with or without its title in the id, are the same suggestion, always, so one that was decided does not come back.
    It goes by the text as it was given: how Studio cleans a text may change. */
const idOf = ({ project, task, agent, text, nothing }) => `s-${createHash("sha256").update(JSON.stringify(nothing ? [project, task] : [project, refOf(task), agent, oneLine(text)])).digest("hex").slice(0, 40)}`;

/** One can come from a repository, so it is checked before it is kept. */
function cleaned(value) {
  const { project, task, type, agent, name, face, color, text, why, at, nothing, problem } = value;
  if (!isId(task) || !(nothing || (isId(agent) && typeof text === "string"))) throw new Error("This suggestion is not right");
  const body = {
    project, task, ...(isId(type) ? { type } : {}), agent: nothing ? "" : agent, name: nothing ? "" : plain(name, 200) || agent, face: isId(face) ? face : "plain", color: typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : "#5B6472",
    text: nothing ? "" : oneLine(plain(text, 1000)), why: plain(why, 1000), at: Date.parse(at) > 0 && Date.parse(at) < 4e12 ? new Date(at).toISOString() : new Date().toISOString(), state: nothing ? "nothing" : "waiting", lesson: "", used: "",
    // Where the words are: in the record of the task, in problems that got through, each by its key, or in both.
    own: !problem, problems: problem ? [problem] : [],
  };
  if (!nothing && !body.text.replace(TAKEN_OUT, "").trim()) throw new Error("Nothing is left of this suggestion without its code and secrets");
  return body;
}

/** `store` has the parts of store.mjs that work inside one transaction. */
export function suggestionsIn({ records, together, freeId, NotFound, team, readProject, readFlow, writeFlow, writeProject, writeLesson, freeMoment, problems }) {
  /** A place for a new one: what was decided goes first, and then what waits for the longest time. */
  function makeRoom(project) {
    const all = records.list(KIND, project), old = (a, b) => Number(a.body.state === "waiting") - Number(b.body.state === "waiting") || a.body.at.localeCompare(b.body.at);
    for (const { id } of all.sort(old).slice(0, Math.max(0, all.length - MOST))) records.remove(KIND, id);
  }
  function keepOne(value) {
    const id = idOf(value), body = cleaned(value), known = records.get(KIND, id)?.body, last = records.last(KIND, id)?.body;
    if (!records.get("project", body.project)) throw new NotFound("Unknown project");
    // What waits only because of a problem follows how that is told now.
    const retitled = known?.state === "waiting" && !known.own ? { why: body.why } : {};
    if (known && known.state !== "nothing") records.put(KIND, id, { ...known, ...retitled, own: known.own || body.own, problems: [...new Set([...known.problems, ...body.problems])] }, body.project);
    else if (known ? known.why !== body.why : !last || last.state === "replaced") { records.put(KIND, id, body, body.project); makeRoom(body.project); }
    return id;
  }
  /** Whether it could be kept. One that is not right does not hold the others. */
  const tryOne = (value) => { try { return keepOne(value); } catch (error) { if (error.code) throw error; return ""; } };
  /** In the problems where it was proposed, the lesson is in use now. That counts as newer, so the other computers take it. The record gets
      only a mark, and never the words of another computer back: they are there with its yes alone. */
  function markLearned({ project, problems: keys, text }) {
    const inUse = (list) => {
      const mine = list.findIndex((lesson) => !lesson.done && oneLine(lesson.text) === text), at = mine < 0 ? list.findIndex((lesson) => !lesson.done && !lesson.text) : mine;
      return at < 0 ? [...list, { text: "", done: true }].slice(0, 40) : list.with(at, { ...list[at], done: true });
    };
    for (const { id, body } of problems()) if (body.project === project && keys.includes(keyOf(body))) {
      const key = keyOf(body), told = records.words("miss", project, key), newest = told && RECORDS.miss.ahead(told.body, body) ? { ...told.body, ...(body.taken ? { taken: body.taken } : {}) } : body.texts ? bare("miss", body) : body;
      const at = new Date(Date.parse(newest.at) + 1).toISOString();
      if (told) records.setWords("miss", project, key, told.own, { ...told.body, at, learned: inUse(told.body.learned) });
      records.put("miss", id, { ...newest, key, at, learned: inUse(newest.learned) }, project);
    }
  }

  /** A teammate equal to this agent, that the same agent already became in the shared flow or in another project that follows it. */
  function twinOf(agent, project, followed, members) {
    const places = [readFlow(followed), ...records.list("project").filter(({ id }) => id !== project.id).flatMap(({ id }) => { try { return placesOf(readProject(id)).filter(({ flow }) => flow === followed).map(({ base, changes }) => applyChanges(base, changes)); } catch { return []; } })];
    const known = places.flatMap((flow) => agentsOf(flow).filter((other) => other.id === agent.id && other.member)).map(({ member }) => members.find(({ id }) => id === member));
    return known.find((member) => member && equal(cleanMember(member), cleanMember(agent)));
  }
  /** Who learns it. Lessons belong to a teammate, so an ordinary agent joins the team here, as "Add to team" does in Studio, and
      follows the same as before. It goes by the flow the project runs now for the type of work of the task, which may be a version behind the shared one. */
  function memberFor({ project: id, type, agent: agentId, name }) {
    const project = readProject(id), place = placeFor(project, type), members = team(), agent = agentsOf(applyChanges(place.base, place.changes)).find((other) => other.id === agentId);
    if (!agent) throw new Error(`${name} is not in the flow of ${project.name} anymore, so it cannot learn this`);
    if (members.some((member) => member.id === agent.member)) return agent.member;
    const flow = readFlow(place.flow, []), own = flow.project === id;
    let member = own ? null : twinOf(agent, project, place.flow, members);
    if (!member) {
      const made = freeId("member", agent.name), body = cleanMember(agent);
      records.put("member", made, body);
      member = { id: made, ...body };
    }
    const joined = { ...personOf(member), member: member.id, instructions: "", rules: [] }, join = (other) => (other.id === agentId ? { ...other, ...joined } : other);
    if (own) writeFlow(flow.id, mapAgents(flow, join), flow.rev + 1, id);
    else {
      // As it was saved, so nothing else of the project changes.
      const saved = cleanProject(records.get("project", id).body), { base, changes } = placesOf(saved).find((one) => one.flow === place.flow), { agents, added } = changes, isAdded = added.some((other) => other.id === agentId);
      // Only what is different from the flow is a change of the project. The rest still arrives when the flow changes.
      const inFlow = { more: [], ...agentsOf(base).find((other) => other.id === agentId) }, own = Object.fromEntries(Object.entries({ ...agents[agentId], ...joined }).filter(([key, value]) => !equal(value, inFlow[key])));
      writeProject(id, withPlace(saved, place.flow, { base, changes: { ...changes, agents: isAdded ? agents : { ...agents, [agentId]: own }, added: added.map(join) } }));
    }
    return member.id;
  }

  /** The teammates in the steps that each project runs now, in the main flow only when some type uses it. Nobody on the bench runs. */
  const whoWorks = () => records.list("project").flatMap(({ id }) => { try { const project = readProject(id, []), used = placesOf(project).filter(({ types }) => types.length || !project.others?.length); return [{ id, members: new Set(used.flatMap(({ base, changes }) => inSteps(applyChanges(base, changes))).map(({ member }) => member)) }]; } catch { return []; } });

  return {
    /** Each with the lesson it became as it is now, or without it when that was forgotten. `works` is whether that reaches anybody: the agent
        may have stopped being that teammate since. */
    suggestions() {
      let places;
      const works = (member, project) => (places ??= whoWorks()).some(({ id, members }) => (!project || id === project) && members.has(member));
      return records.list(KIND).map(({ id, body: { problems, ...body } }) => { const lesson = body.lesson && records.get("lesson", body.lesson); return { id, ...body, problem: problems.length > 0, now: lesson ? { text: lesson.body.text, project: lesson.body.project, works: works(lesson.parent, lesson.body.project) } : null }; }).sort((a, b) => b.at.localeCompare(a.at));
    },
    /** One told apart from the records here. `problem` is the key of the one that got through, when it came with one. Telling that again brings
        the words back as only proposed, also when the suggestion already made room for others. Returns its id, or nothing when it could not be kept. */
    propose: (value) => together(() => { const id = tryOne(value), body = id && records.last(KIND, id)?.body; if (body?.state === "used" && value.problem) markLearned({ ...body, problems: [value.problem] }); return id; }),
    /** A problem was told, maybe again, and `kept` has the ids of its lessons now. What waits only because of how it was told before goes. */
    retold: ({ project, problem, kept }) => together(() => {
      for (const { id, body } of records.list(KIND, project)) if (body.problems.includes(problem) && !kept.includes(id)) {
        const others = body.problems.filter((key) => key !== problem), gone = body.state === "waiting" && !body.own && !others.length;
        records.put(KIND, id, { ...body, problems: others, ...(gone ? { state: "replaced" } : {}) }, project);
        // Whoever says the same words again later means them, so `keepOne` takes this one back.
        if (gone) records.remove(KIND, id);
      }
    }),
    /** `stamp` is when the record of the task last changed. It is apart from the one of `hasRun`, which earlier versions write too. */
    hasLearned: (project, task, stamp) => records.note(`learned:${project}:${task}`) === String(stamp),
    keepLearned: (project, task, values, stamp) => together(() => {
      for (const value of values) tryOne(value);
      records.setNote(`learned:${project}:${task}`, String(stamp));
    }),
    /** What the person chose: "use" with the text and where it counts, "discard", or "back" for one that was discarded. */
    decide: (id, { action, text, project }) => together(() => {
      const saved = records.get(KIND, id), body = saved?.body;
      if (!body || !records.get("project", body.project)) throw new NotFound("This suggestion is not here anymore");
      if (!["use", "discard", "back"].includes(action)) throw new Error("Choose to use it, to discard it or to put it back");
      if (body.state !== (action === "back" ? "discarded" : "waiting")) throw new Conflict("This was already decided, maybe in another window.");
      const put = (more) => { records.put(KIND, id, { ...body, ...more }, body.project); return { id, ...body, ...more }; };
      if (action !== "use") return put({ state: action === "back" ? "waiting" : "discarded" });
      if (typeof project !== "string") throw new Error("Say where the lesson counts");
      if (project && project !== body.project) throw new Error("A lesson counts in its own project or everywhere");
      const words = cleanLesson(text), lesson = writeLesson(freeId("lesson", "lesson"), { member: memberFor(body), text: words, project, addedAt: freeMoment() });
      const used = put({ state: "used", lesson: lesson.id, used: words });
      markLearned(body);
      return used;
    }),
  };
}
