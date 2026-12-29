#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emitKeypressEvents } from "node:readline";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { inside } from "./flow/common.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const workflow = resolve(root, "scripts", "workflow.py");
const cliVersion = readFileSync(resolve(root, "VERSION"), "utf8").trim();
const builtInAdapters = ["laravel", "spec-kit", "terminal-ui"];
const assuranceLevels = ["fast", "standard", "critical"];
const builtInAgents = [
  "architect",
  "code-reviewer",
  "design-agent",
  "design-reviewer",
  "qa",
  "specification-reviewer",
  "test-analyst",
];

function usage() {
  console.log(`Toscanini

Usage:
  toscanini init [--flow NAME] [--project NAME] [--for claude,codex] [--replace] [--dry-run]
                                       use one of your flows in this project
  toscanini studio [--port PORT] [--lan] [--no-open]
                                       design flows and see your projects
  toscanini login | logout             keep Studio here equal to studio.toscanini.dev
  toscanini update [--from studio|project] [--dry-run]
                                       bring the project's files up to date
  toscanini tests ["FOLDER | TECHNOLOGIES | TEST COMMAND"...]
                                       how the tests of this project run; your coding agent answers
  toscanini doctor                     check the project's files
  toscanini remove [--dry-run] [--yes] take Toscanini out of this project
  toscanini task --help                what your coding agent runs during a task
  toscanini history [add FOLDER | missed TASK]
                                       what ran in this project, and what got through; --help shows how
  toscanini skills search [words] | show <name> | list
                                       find a skill to suggest for an agent; you add it in Studio
  toscanini setup                      prepare this computer
  toscanini upgrade [--from npm|github|FILE]
                                       install a new version of Toscanini
  toscanini report --manifest PATH [--target PATH] [--serve] [--port PORT]
  toscanini --version

With fixed agents, the earlier version:
  toscanini init --classic [--yes] [--target PATH]
  toscanini version [--target PATH]
  toscanini adapter add|remove <name> | list [--target PATH] [--dry-run]
  toscanini agent enable|disable <name> | list | select [--target PATH] [--dry-run]
  toscanini assurance [fast|standard|critical] [--target PATH] [--dry-run]
  toscanini laravel boost [optional|required] [--target PATH] [--dry-run]
  toscanini ui | analyze | inspect | doctor | update [--target PATH]
  toscanini verify [--target PATH] [--run-id ID]

Built-in adapters: ${builtInAdapters.join(", ")}
Built-in agents: ${builtInAgents.join(", ")}

The target defaults to the current directory.`);
}

function parse(argv) {
  const positional = [];
  const options = { target: ".", dryRun: false, yes: false, runId: null };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--target") options.target = argv[++index];
    else if (value.startsWith("--target=")) options.target = value.slice("--target=".length);
    else if (value === "--run-id") options.runId = argv[++index];
    else if (value === "--dry-run") options.dryRun = true;
    else if (value === "--classic") continue;
    else if (value === "--yes" || value === "-y") options.yes = true;
    else if (value === "--version" || value === "-v") options.version = true;
    else if (value === "--help" || value === "-h") options.help = true;
    else if (value.startsWith("-")) throw new Error(`Unknown option: ${value}`);
    else positional.push(value);
  }
  if (!options.target) throw new Error("--target requires a path");
  if (argv.includes("--run-id") && !options.runId) throw new Error("--run-id requires an ID");
  return { positional, options: { ...options, target: resolve(options.target) } };
}

function python(operation, target, extra = [], capture = false) {
  const result = spawnSync("python3", [workflow, operation, "--target", target, ...extra], {
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) throw result.error;
  if (capture && result.status !== 0) throw new Error(result.stderr || result.stdout || `${operation} failed`);
  return result;
}

function inspect(target) {
  return JSON.parse(python("inspect", target, [], true).stdout);
}

function manifest(target) {
  if (!existsSync(resolve(target, ".toscanini", "manifest.json"))) return null;
  return JSON.parse(readFileSync(inside(target, ".toscanini/manifest.json"), "utf8"));
}

function showVersion(target, short = false) {
  if (short) {
    console.log(cliVersion);
    return;
  }
  const installedVersion = manifest(target)?.version;
  console.log(`Toscanini CLI: ${cliVersion}`);
  console.log(`Project: ${installedVersion ?? "not installed"}`);
  if (!installedVersion) console.log("Status: Toscanini is not installed in this project");
  else if (installedVersion === cliVersion) console.log("Status: current");
  else console.log("Status: project update required");
}

function configuration(target) {
  const installed = manifest(target);
  if (!installed) throw new Error(`Toscanini is not installed in ${target}. Run 'toscanini init --classic' first.`);
  const current = installed.configuration ?? {};
  const configuredAgents = (current.agents ?? builtInAgents).map((agent) => agent === "test-expert" ? "test-analyst" : agent === "architecture-reviewer" ? "architect" : agent);
  return {
    adapters: [...(current.adapters ?? [])],
    agents: [...new Set(configuredAgents)],
    extensions: [...(current.extensions ?? [])],
    assurance: current.assurance ?? "standard",
    laravelBoost: current.laravelBoost ?? "optional",
  };
}

function installationArgs(config, dryRun = false) {
  const args = [];
  for (const adapter of config.adapters) args.push("--with-adapter", adapter);
  for (const agent of builtInAgents) {
    if (!config.agents.includes(agent)) args.push("--without-agent", agent);
  }
  for (const extension of config.extensions) args.push("--extension", extension);
  args.push("--assurance", config.assurance ?? "standard");
  args.push("--laravel-boost-policy", config.laravelBoost ?? "optional");
  if (dryRun) args.push("--dry-run");
  return args;
}

const ansi = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  cyan: "\x1b[38;5;51m",
  teal: "\x1b[38;5;43m",
  blue: "\x1b[38;5;39m",
  green: "\x1b[38;5;84m",
  amber: "\x1b[38;5;220m",
  slate: "\x1b[38;5;67m",
};

function paint(value, color) {
  return process.env.NO_COLOR ? value : `${color}${value}${ansi.reset}`;
}

function fit(value, width) {
  const plain = value.replace(/\x1b\[[0-9;]*m/g, "");
  if (plain.length <= width) return value + " ".repeat(width - plain.length);
  return plain.slice(0, Math.max(0, width - 1)) + "…";
}

function panel(title, lines, width) {
  const inner = Math.max(20, width - 2);
  const top = `╭─ ${title} ${"─".repeat(Math.max(0, inner - title.length - 2))}╮`;
  return [paint(top, ansi.slate), ...lines.map((line) => `${paint("│", ansi.slate)}${fit(` ${line}`, inner)}${paint("│", ansi.slate)}`), paint(`╰${"─".repeat(inner)}╯`, ansi.slate)];
}

function roleKey(value = "") {
  return value.replaceAll("_", "-").toLowerCase();
}

function localTelemetry(target) {
  const [stateFile, eventsFile] = ["state.json", "events.jsonl"].map((name) => inside(target, `.toscanini/runtime/${name}`));
  let state = { agents: {} };
  let events = [];
  try {
    state = JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {}
  try {
    events = readFileSync(eventsFile, "utf8")
      .trim().split("\n").filter(Boolean).slice(-6).map((line) => JSON.parse(line));
  } catch {}
  return { agents: state.agents ?? {}, events };
}

function telemetryState(event) {
  const value = event?.state?.toUpperCase() || "READY";
  return value === "COMPLETED" ? "DONE" : value;
}

function terminalSnapshot(target, frame = 0) {
  const installed = manifest(target);
  if (!installed) throw new Error(`Toscanini is not installed in ${target}. Run 'toscanini init --classic' first.`);
  const config = installed.configuration ?? { adapters: [], agents: builtInAgents, extensions: [] };
  if (!config.adapters?.includes("terminal-ui")) throw new Error("The terminal-ui adapter is disabled. Run 'toscanini adapter add terminal-ui'.");
  const detected = inspect(target);
  const width = Math.max(58, Math.min(process.stdout.columns || 92, 112));
  const orbit = ["◐", "◓", "◑", "◒"][frame % 4];
  const adapters = config.adapters.filter((item) => item !== "terminal-ui");
  const telemetry = localTelemetry(target);
  const telemetryByRole = new Map(Object.values(telemetry.agents).map((event) => [roleKey(event.role), event]));
  const activeMain = telemetryByRole.get("orchestrator");
  const agentLines = config.agents.map((agent, index) => {
    const connector = index === config.agents.length - 1 ? "└─" : "├─";
    const event = telemetryByRole.get(roleKey(agent));
    const state = event ? telemetryState(event) : "READY";
    const active = state === "ACTIVE";
    const color = active ? ansi.cyan : ["READY", "DONE"].includes(state) ? ansi.green : ansi.amber;
    return `${paint(connector, ansi.slate)} ${paint(active ? "◆" : "◇", active ? ansi.cyan : ansi.teal)} ${agent.padEnd(24)} ${paint(state, color)}`;
  });
  const extraTelemetry = Object.values(telemetry.agents).filter((event) => {
    const role = roleKey(event.role);
    return role !== "orchestrator" && !config.agents.some((agent) => roleKey(agent) === role);
  });
  for (const event of extraTelemetry) {
    const state = telemetryState(event);
    const active = state === "ACTIVE";
    agentLines.push(`${paint("└─", ansi.slate)} ${paint(active ? "◆" : "◇", active ? ansi.cyan : ansi.teal)} ${roleKey(event.role).padEnd(24)} ${paint(state, active ? ansi.cyan : ansi.green)}`);
  }
  const verify = detected.verification.canonical ?? "not configured";
  const stack = detected.packageManagers.join(" · ") || "generic";
  const output = [];
  output.push(paint(`  T O S C A N I N I   ${orbit}   COMMAND MATRIX`, ansi.cyan));
  output.push(paint(`  ${"━".repeat(Math.max(10, width - 4))}`, ansi.blue));
  output.push(...panel("SYSTEM", [
    `${paint("PROJECT", ansi.dim)}  ${basename(target)}`,
    `${paint("ROOT", ansi.dim)}     ${target}`,
    `${paint("STACK", ansi.dim)}    ${stack}`,
    `${paint("VERIFY", ansi.dim)}   ${verify === "not configured" ? paint(verify, ansi.amber) : paint(verify, ansi.green)}`,
  ], width));
  output.push(...panel("ORCHESTRATION NETWORK", [
    `${" ".repeat(8)}${paint("╭──────────────╮", ansi.cyan)}`,
    `${" ".repeat(8)}${paint("│ ORCHESTRATOR │", ansi.cyan)}  ${paint(activeMain ? telemetryState(activeMain) : "CONFIGURED", activeMain ? ansi.cyan : ansi.green)}`,
    `${" ".repeat(8)}${paint("╰──────┬───────╯", ansi.cyan)}`,
    `${" ".repeat(15)}${paint("│", ansi.slate)}`,
    ...agentLines,
  ], width));
  output.push(...panel("MODULES", [
    `${paint("CORE", ansi.cyan)}          ${paint("ENABLED", ansi.green)}`,
    `${paint("ASSURANCE", ansi.dim)}     ${paint((config.assurance ?? "standard").toUpperCase(), ansi.cyan)}`,
    `${paint("INTERFACE", ansi.dim)}     terminal-ui`,
    `${paint("ADAPTERS", ansi.dim)}      ${adapters.length ? adapters.join(" · ") : "none"}`,
    `${paint("EXTENSIONS", ansi.dim)}    ${config.extensions?.length ? config.extensions.map((item) => basename(item)).join(" · ") : "none"}`,
  ], width));
  const activity = telemetry.events.length
    ? [
        `${paint("●", ansi.green)} Local workflow telemetry`,
        ...telemetry.events.map((event) => {
          const time = event.timestamp?.slice(11, 19) || "--:--:--";
          const phase = event.phase ? ` · ${event.phase}${Number.isInteger(event.round) ? ` r${event.round}` : ""}` : "";
          const findings = Number.isInteger(event.findingCount) ? ` · ${event.findingCount} finding${event.findingCount === 1 ? "" : "s"}` : "";
          return `${paint(time, ansi.dim)} ${paint(roleKey(event.role), ansi.cyan)}${phase}${findings} · ${event.summary}`;
        }),
      ]
    : [
        `${paint("○", ansi.amber)} Configuration view`,
        `${paint("INFO", ansi.dim)} Waiting for an instrumented Toscanini task…`,
      ];
  output.push(...panel("ACTIVITY LINK", activity, width));
  output.push(paint("  [q] exit   [r] refresh   Toscanini", ansi.dim));
  return output.join("\n");
}

async function ui(target) {
  if (!process.stdout.isTTY) {
    console.log(terminalSnapshot(target));
    return;
  }
  let frame = 0;
  const draw = () => {
    process.stdout.write(`\x1b[2J\x1b[H${terminalSnapshot(target, frame++)}\n`);
  };
  draw();
  process.stdin.setRawMode?.(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  const timer = setInterval(draw, 700);
  await new Promise((done) => {
    process.stdin.on("data", (key) => {
      if (key === "q" || key === "Q" || key === "\u0003") done();
      if (key === "r" || key === "R") draw();
    });
  });
  clearInterval(timer);
  process.stdin.setRawMode?.(false);
  process.stdin.pause();
  process.stdout.write("\x1b[2J\x1b[H");
}

async function confirm(rl, question, defaultValue) {
  const suffix = defaultValue ? " [Y/n] " : " [y/N] ";
  const answer = (await rl.question(question + suffix)).trim().toLowerCase();
  if (!answer) return defaultValue;
  return answer === "y" || answer === "yes";
}

async function checklist(title, choices, enabled) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) {
    throw new Error("Interactive selection requires a terminal. Use 'agent enable' or 'agent disable' in non-interactive environments.");
  }
  const selected = new Set(enabled);
  let cursor = 0;
  const render = () => {
    const rows = choices.map((choice, index) => {
      const pointer = index === cursor ? paint("›", ansi.cyan) : " ";
      const mark = selected.has(choice) ? paint("[✓]", ansi.green) : paint("[ ]", ansi.dim);
      return `  ${pointer} ${mark} ${choice}`;
    });
    process.stdout.write(`\x1b[2J\x1b[H${paint(title, ansi.bold)}\n\n${rows.join("\n")}\n\n${paint("↑/↓ move   space toggle   a all   enter confirm   q cancel", ansi.dim)}\n`);
  };
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  render();
  return new Promise((resolveSelection, rejectSelection) => {
    const finish = (value, error) => {
      process.stdin.off("keypress", onKey);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\x1b[2J\x1b[H");
      if (error) rejectSelection(error);
      else resolveSelection(value);
    };
    const onKey = (_input, key) => {
      if (key.ctrl && key.name === "c") return finish(null, new Error("Selection cancelled."));
      if (key.name === "up") cursor = (cursor - 1 + choices.length) % choices.length;
      else if (key.name === "down") cursor = (cursor + 1) % choices.length;
      else if (key.name === "space") selected.has(choices[cursor]) ? selected.delete(choices[cursor]) : selected.add(choices[cursor]);
      else if (key.name === "a") selected.size === choices.length ? selected.clear() : choices.forEach((choice) => selected.add(choice));
      else if (key.name === "return") return finish(choices.filter((choice) => selected.has(choice)));
      else if (key.name === "q" || key.name === "escape") return finish([...enabled]);
      render();
    };
    process.stdin.on("keypress", onKey);
  });
}

async function init(target, options) {
  const detected = inspect(target);
  const installed = manifest(target)?.configuration;
  const adapters = [...(installed?.adapters ?? [])];
  const agents = [...new Set((installed?.agents ?? builtInAgents).map((agent) => agent === "test-expert" ? "test-analyst" : agent === "architecture-reviewer" ? "architect" : agent))];
  const extensions = [...(installed?.extensions ?? [])];
  const assurance = installed?.assurance ?? "standard";
  let laravelBoost = installed?.laravelBoost ?? "optional";
  console.log(`\nToscanini setup\nTarget: ${target}`);
  console.log(`Detected: ${[
    detected.laravel.detected ? `Laravel ${detected.laravel.framework ?? ""}`.trim() : null,
    detected.specKit ? "Spec Kit" : null,
    ...detected.packageManagers,
  ].filter(Boolean).join(", ") || "generic repository"}\n`);

  if (options.yes || !process.stdin.isTTY) {
    if (detected.laravel.detected && !adapters.includes("laravel")) adapters.push("laravel");
    if (detected.specKit && !adapters.includes("spec-kit")) adapters.push("spec-kit");
  } else {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      const laravel = await confirm(rl, "Enable the Laravel adapter?", adapters.includes("laravel") || detected.laravel.detected);
      const specKit = await confirm(rl, "Enable the Spec Kit adapter?", adapters.includes("spec-kit") || detected.specKit);
      const terminalUi = await confirm(rl, "Enable the terminal command center?", adapters.includes("terminal-ui"));
      adapters.splice(0, adapters.length, ...[...(laravel ? ["laravel"] : []), ...(specKit ? ["spec-kit"] : []), ...(terminalUi ? ["terminal-ui"] : [])]);
      if (laravel && detected.laravel.detected && !detected.laravel.boost) {
        laravelBoost = await confirm(rl, "Require Laravel Boost before delivery?", false) ? "required" : "optional";
      }
    } finally {
      rl.close();
    }
    const selectedAgents = await checklist("Choose specialist agents", builtInAgents, agents);
    agents.splice(0, agents.length, ...selectedAgents);
  }

  const config = { adapters: [...new Set(adapters)].sort(), agents, extensions, assurance, laravelBoost };
  if (!options.yes && process.stdin.isTTY) {
    console.log("\nPlanned changes:");
    const preview = python("install", target, installationArgs(config, true), true);
    console.log(preview.stdout.trim());
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      if (!(await confirm(rl, "Apply this configuration?", true))) return;
    } finally {
      rl.close();
    }
  }
  const extra = installationArgs(config, options.dryRun);
  const result = python("install", target, extra);
  if (result.status !== 0) process.exitCode = result.status;
}

function reconfigure(target, type, action, name, dryRun) {
  const config = configuration(target);
  if (type === "adapter") {
    if (!builtInAdapters.includes(name)) throw new Error(`Unknown adapter: ${name}`);
    const selected = new Set(config.adapters);
    action === "add" ? selected.add(name) : selected.delete(name);
    config.adapters = [...selected].sort();
  } else {
    if (!builtInAgents.includes(name)) throw new Error(`Unknown agent: ${name}`);
    const selected = new Set(config.agents);
    action === "enable" ? selected.add(name) : selected.delete(name);
    config.agents = builtInAgents.filter((agent) => selected.has(agent));
  }
  const result = python("install", target, installationArgs(config, dryRun));
  if (result.status !== 0) process.exitCode = result.status;
}

async function selectAgents(target, dryRun) {
  const config = configuration(target);
  config.agents = await checklist("Choose specialist agents", builtInAgents, config.agents);
  const result = python("install", target, installationArgs(config, dryRun));
  if (result.status !== 0) process.exitCode = result.status;
}

function assurance(target, level, dryRun) {
  const config = configuration(target);
  if (!level) {
    console.log(config.assurance);
    return;
  }
  if (!assuranceLevels.includes(level)) {
    throw new Error(`Unknown assurance level: ${level}. Choose ${assuranceLevels.join(", ")}.`);
  }
  config.assurance = level;
  const result = python("install", target, installationArgs(config, dryRun));
  if (result.status !== 0) process.exitCode = result.status;
}

function laravelBoost(target, policy, dryRun) {
  const config = configuration(target);
  if (!policy) {
    console.log(config.laravelBoost);
    return;
  }
  if (!["optional", "required"].includes(policy)) {
    throw new Error("Laravel Boost policy must be optional or required.");
  }
  config.laravelBoost = policy;
  const result = python("install", target, installationArgs(config, dryRun));
  if (result.status !== 0) process.exitCode = result.status;
}

/** Commands of a project that uses a flow. The ones after them belong to the earlier version, with fixed agents. */
async function flowCommands([command, ...args]) {
  const flow = () => import("./flow/cli.mjs");
  if (command === "hook") return (await flow()).hookCommand(args[0]);
  if (command === "task") return (await flow()).taskCommand(args);
  if (command === "tests") {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: { target: { type: "string", default: "." }, help: { type: "boolean", short: "h", default: false } } });
    const { projectRoot } = await import("./flow/common.mjs"), folder = projectRoot(values.target);
    if (!folder) throw new Error("This folder has no Toscanini flow. Run 'toscanini init' in the project.");
    return (await flow()).testsCommand(folder, values.help ? [] : positionals);
  }
  if (command === "history") return (await flow()).historyCommand(args);
  if (command === "skills") return (await import("./flow/find.mjs")).skillsCommand(args);
  if (command === "setup") return (await flow()).setupCommand();
  if (command === "upgrade") return (await flow()).upgradeCommand(args);
  if (command === "init" && !args.includes("--classic") && !args.includes("--help") && !args.includes("-h")) return (await flow()).initCommand(args);
  if (["update", "doctor", "remove"].includes(command) && !args.includes("--help") && !args.includes("-h")) {
    const { projectRoot } = await import("./flow/common.mjs");
    const config = { args, options: { target: { type: "string", default: "." }, "dry-run": { type: "boolean", default: false }, from: { type: "string" }, force: { type: "boolean", default: false }, ...(command === "remove" ? { yes: { type: "boolean", short: "y", default: false } } : {}) } };
    // Not strict yet: without a flow there, the options may be the earlier version's.
    const { target } = parseArgs({ ...config, strict: false }).values, root = projectRoot(target);
    // The earlier version's update would install itself where there is nothing to update.
    if (!root && (command === "remove" || (command === "update" && !manifest(resolve(target))))) throw new Error("There is no Toscanini flow in this project.");
    if (!root) return false;
    const { values } = parseArgs({ ...config, strict: true });
    const options = { dryRun: values["dry-run"], from: values.from, force: values.force, yes: values.yes };
    const commands = await flow();
    if (command === "update") await commands.updateCommand(root, options);
    else if (command === "doctor") commands.doctorCommand(root);
    else await commands.removeCommand(root, options);
    return true;
  }
  return false;
}

async function main() {
  if ((await flowCommands(process.argv.slice(2))) !== false) return;
  if (process.argv[2] === "report") {
    const { reportCommand } = await import("./report.mjs");
    return reportCommand(process.argv.slice(3));
  }
  if (process.argv[2] === "studio") {
    const { studioCommand } = await import("./studio.mjs");
    return studioCommand(process.argv.slice(3));
  }
  if (["login", "logout"].includes(process.argv[2])) {
    const { loginCommand, logoutCommand } = await import("./studio/link.mjs");
    return process.argv[2] === "login" ? loginCommand((await import("./flow/studio.mjs")).withStudio) : logoutCommand();
  }
  const { positional, options } = parse(process.argv.slice(2));
  if (options.version) return showVersion(options.target, true);
  if (options.help || positional.length === 0) return usage();
  const [command, action, name] = positional;
  if (command === "version" && !action) return showVersion(options.target);
  if (command === "init") return init(options.target, options);
  if (command === "ui") return ui(options.target);
  if (command === "analyze" || command === "inspect" || command === "doctor" || command === "update" || command === "verify") {
    const extra = options.dryRun ? ["--dry-run"] : [];
    if (command === "verify" && options.runId) extra.push("--run-id", options.runId);
    const result = python(command, options.target, extra);
    if (result.status !== 0) process.exitCode = result.status;
    return;
  }
  if (command === "adapter" && action === "list") {
    const current = manifest(options.target)?.configuration?.adapters ?? [];
    for (const adapter of builtInAdapters) console.log(`${current.includes(adapter) ? "enabled " : "disabled"}  ${adapter}`);
    return;
  }
  if (command === "agent" && action === "list") {
    const current = new Set(configuration(options.target).agents);
    for (const agent of builtInAgents) console.log(`${current.has(agent) ? "enabled " : "disabled"}  ${agent}`);
    return;
  }
  if (command === "agent" && action === "select") return selectAgents(options.target, options.dryRun);
  if (command === "assurance" && !name) return assurance(options.target, action, options.dryRun);
  if (command === "laravel" && action === "boost") return laravelBoost(options.target, name, options.dryRun);
  if (command === "adapter" && ["add", "remove"].includes(action) && name) return reconfigure(options.target, command, action, name, options.dryRun);
  if (command === "agent" && ["enable", "disable"].includes(action) && name) return reconfigure(options.target, command, action, name, options.dryRun);
  throw new Error(`Invalid command: ${positional.join(" ")}`);
}

main().catch((error) => {
  console.error(`toscanini: ${error.message}`);
  process.exitCode = 1;
});
