import { defaultSchedule, hasTracker, inWindow, parsePick } from '../../agents/chains/settings.mjs';

export const engine = 'Claude';

const skins = ['#f2c9a0', '#dca47a', '#b57b52', '#8a5a3b'];
const hairColors = ['#2b1d16', '#6b3f22', '#c98b2e', '#d9d4c7', '#a33b2a', '#3b4a8c'];
const shirts = ['#2f9e8f', '#d9822b', '#5b6ee1', '#b8456b', '#6a9a3a', '#8a63c9', '#c2493d', '#3d87b8', '#b59a2c', '#5f7480', '#d06aa8'];
export const hairStyles = ['short', 'long', 'bun', 'spiky', 'bald', 'cap'];
export const accessories = ['none', 'glasses', 'headset', 'tie', 'badge'];

function look(skin, hair, style, shirt, accessory) {
  return { skin: skins[skin], hair: hairColors[hair], style: hairStyles[style], shirt: shirts[shirt], accessory: accessories[accessory] };
}

const roleLooks = {
  'Bug/bug fixer': look(1, 0, 5, 6, 2),
  'Feature/explorer': look(0, 1, 5, 4, 1),
  'Feature/implementer': look(2, 0, 3, 0, 2),
  'Feature/merger': look(3, 0, 4, 2, 4),
  'Feature/reviewer': look(0, 3, 0, 9, 1),
  'Feature/qa': look(1, 4, 2, 5, 4),
  'Feature/business': look(2, 1, 1, 7, 3),
  'Feature/scope': look(0, 2, 0, 8, 3),
  'Feature/simplifier': look(3, 5, 2, 1, 0),
  'Feature/performance': look(1, 2, 3, 10, 0),
  'Investigation/investigator': look(0, 0, 1, 3, 1),
};

function hash(text) {
  let value = 2166136261;
  for (const character of text) value = Math.imul(value ^ character.codePointAt(0), 16777619) >>> 0;
  return value;
}

export function lookFor(cycle, role) {
  const key = `${cycle}/${role}`;
  if (roleLooks[key]) return roleLooks[key];
  const seed = hash(key);
  const pick = (list, shift) => (seed >>> shift) % list.length;
  return look(pick(skins, 0), pick(hairColors, 4), pick(hairStyles, 9), pick(shirts, 14), pick(accessories, 20));
}

export function desksFor(cycles, activePlans) {
  return cycles.flatMap((cycle) => {
    const plan = cycle.plans.find((entry) => entry.name === activePlans[cycle.name]);
    return cycle.roles.map((role) => ({ cycle: cycle.name, role, agent: plan?.agents[role] ?? '', engine, look: lookFor(cycle.name, role) }));
  });
}

export function safeLink(link) {
  return /^https?:\/\//i.test(link ?? '') ? link : null;
}

export function resultKind(result) {
  const status = result.replace(/^(?:main session|\S+) /, '');
  return ['done', 'failed', 'waiting'].find((kind) => status.startsWith(kind)) ?? 'other';
}

export const spriteSize = { width: 20, height: 21 };

const outline = '#2b1f24';
const light = '#fbf6ea';
const lens = '#7fb8d8';

function paint(fill, ...boxes) {
  return boxes.map(([x, y, width, height]) => ({ x, y, width, height, fill }));
}

function furniture(part, ...boxes) {
  return boxes.map(([x, y, width, height]) => ({ x, y, width, height, part }));
}

const hairShapes = {
  short: [[6, 2, 6, 2], [6, 4, 1, 1], [11, 4, 1, 1]],
  long: [[5, 2, 8, 2], [5, 4, 1, 6], [12, 4, 1, 6]],
  bun: [[8, 0, 2, 2], [6, 2, 6, 2]],
  spiky: [[6, 2, 6, 2], [6, 1, 1, 1], [8, 0, 1, 2], [10, 1, 1, 1], [12, 2, 1, 1]],
  bald: [[6, 4, 1, 2], [11, 4, 1, 2]],
  cap: [[6, 1, 6, 3], [12, 3, 2, 1]],
};

const accessoryShapes = {
  none: () => [],
  glasses: () => paint(lens, [6, 5, 1, 1], [8, 5, 2, 1], [11, 5, 1, 1]),
  headset: () => paint(outline, [5, 4, 1, 3], [12, 4, 1, 3], [11, 7, 1, 1], [10, 7, 1, 1]),
  tie: () => [...paint(light, [7, 9, 4, 1]), ...paint(outline, [8, 9, 2, 4])],
  badge: () => paint(light, [6, 10, 2, 2]),
};

function character({ skin, hair, style, shirt, accessory }) {
  return [
    ...paint(shirt, [5, 9, 8, 5], [4, 10, 1, 3], [13, 10, 1, 3]),
    ...paint(skin, [8, 8, 2, 1], [6, 3, 6, 5]),
    ...paint(outline, [7, 5, 1, 1], [10, 5, 1, 1], [8, 7, 2, 1]),
    ...paint(hair, ...hairShapes[style]),
    ...accessoryShapes[accessory](),
  ];
}

export function spriteRects(look) {
  return [
    ...furniture('chair', [4, 7, 10, 8], [5, 6, 8, 1]),
    ...character(look),
    ...furniture('desk-top', [0, 14, 20, 3]),
    ...paint(look.skin, [4, 13, 2, 2], [12, 13, 2, 2]),
    ...furniture('keyboard', [6, 15, 6, 1]),
    ...furniture('monitor', [13, 8, 7, 6], [16, 14, 1, 1], [15, 15, 3, 1]),
    ...furniture('screen', [14, 9, 5, 4]),
    ...furniture('mug', [2, 13, 2, 2], [1, 13, 1, 1]),
    ...furniture('desk-front', [0, 17, 20, 2]),
    ...furniture('desk-leg', [1, 19, 2, 2], [17, 19, 2, 2]),
  ];
}

const leaf = '#4f9a4a';
const leafLight = '#7cc25a';
const clay = '#c8693d';
const wood = '#a8703c';
const woodDark = '#6f4524';
const steel = '#c9d2d6';
const steelDark = '#7d8b93';
const water = '#7cc6e8';
const red = '#c9503f';
const blue = '#4a74c4';
const gold = '#e0a82e';

export const props = {
  plant: { width: 10, height: 14, rects: [
    ...paint(leaf, [4, 0, 2, 9], [2, 2, 2, 5], [6, 3, 2, 4], [0, 4, 2, 2], [8, 2, 2, 3]),
    ...paint(leafLight, [4, 1, 1, 3], [2, 3, 1, 2], [7, 4, 1, 2]),
    ...paint(clay, [2, 9, 6, 2], [3, 11, 4, 3]),
    ...paint(outline, [2, 11, 6, 1]),
  ] },
  shelf: { width: 16, height: 14, rects: [
    ...paint(wood, [0, 0, 16, 14]),
    ...paint(woodDark, [1, 1, 14, 5], [1, 7, 14, 6]),
    ...paint(red, [2, 2, 2, 4], [9, 8, 2, 5]),
    ...paint(blue, [4, 1, 2, 5], [11, 9, 2, 4]),
    ...paint(gold, [7, 3, 2, 3], [3, 8, 2, 5]),
    ...paint(light, [11, 2, 3, 4], [6, 10, 2, 3]),
  ] },
  cooler: { width: 8, height: 14, rects: [
    ...paint(water, [2, 0, 4, 5], [3, 5, 2, 1]),
    ...paint(light, [3, 1, 1, 3]),
    ...paint(steel, [1, 6, 6, 8]),
    ...paint(steelDark, [2, 8, 4, 2], [1, 13, 6, 1]),
    ...paint(red, [2, 7, 1, 1]),
    ...paint(blue, [5, 7, 1, 1]),
  ] },
  printer: { width: 14, height: 12, rects: [
    ...paint(light, [4, 0, 6, 3]),
    ...paint(steel, [1, 3, 12, 4]),
    ...paint(steelDark, [3, 5, 8, 1]),
    ...paint(leafLight, [11, 4, 1, 1]),
    ...paint(wood, [0, 7, 14, 2]),
    ...paint(woodDark, [1, 9, 2, 3], [11, 9, 2, 3]),
  ] },
};

const furnishings = [['plant', 'shelf'], ['cooler', 'plant'], ['printer', 'plant'], ['shelf', 'cooler']];

export function roomProps(index) {
  return furnishings[index % furnishings.length];
}

function windowFields({ enabled, days, from, to, timezone }) {
  return { enabled, days: [...days], from, to, timezone };
}

function roomOf(name, entry) {
  const schedule = { ...defaultSchedule(), ...entry };
  return { name, ...windowFields(schedule), pickText: schedule.pick.join(', '), setUp: hasTracker(entry) };
}

const unavailable = 'Schedule settings are unavailable.';

export function hourLabel(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function switchState(label, value, suffix = '') {
  const word = value === null ? 'unknown' : value ? 'on' : 'off';
  return { text: `${label} ${word}${suffix}`, pressed: value === null ? 'mixed' : String(value) };
}

export function officeSwitches(draft) {
  const known = draft && !draft.error ? draft : null;
  return {
    office: switchState('Office hours', known ? known.office.enabled : null),
    openPRs: switchState('Open PRs', known ? known.openPRs : null, ' · also for bug runs you start'),
  };
}

function officeRuns({ runner, office: { enabled, days, from, to, timezone } }) {
  if (runner === 'local') return 'Runner is local: no room runs on a schedule.';
  if (!enabled) return 'No room runs on a schedule.';
  if (!days.length) return 'No days selected: no room runs on a schedule.';
  return `Rooms may run ${hourLabel(from)} to ${hourLabel(to)} ${timezone} time. The cloud check is roughly hourly and can be hours late.`;
}

export function officeNote(draft, error) {
  if (!draft || draft.error) return draft?.error ?? error ?? unavailable;
  const prs = draft.openPRs ? 'opened' : 'not opened; fixes stay on their bug branch';
  return `${officeRuns(draft)} PRs ${prs}.${draft.published ? '' : ' Not published yet.'}`;
}

export function draftSchedule(fetched, names, edited = null) {
  const readable = Boolean(fetched) && !fetched.error;
  if (!readable && !edited) return null;
  const { runner, openPRs, office } = edited ?? fetched;
  const rooms = names.map((name) => {
    const entry = readable ? fetched.systems.find((system) => system.name === name) : null;
    if (!edited) return roomOf(name, entry);
    const kept = edited.rooms.find((room) => room.name === name) ?? { ...roomOf(name), setUp: hasTracker(entry) };
    return readable ? { ...kept, setUp: hasTracker(entry) } : kept;
  });
  const draft = { runner, openPRs, published: readable ? fetched.published : edited.published, office: windowFields(office), rooms };
  return readable ? draft : { ...draft, error: fetched?.error ?? unavailable };
}

export function schedulePayload(draft) {
  if (!draft || draft.error) return null;
  const { runner, openPRs, office, rooms } = draft;
  return { runner, openPRs, office, systems: rooms.map((room) => ({ name: room.name, ...windowFields(room), pick: parsePick(room.pickText) })) };
}

function isOpen(window, now) {
  try {
    return inWindow(window, now);
  } catch {
    return false;
  }
}

export function roomState({ runner, office, error }, room, now) {
  if (error) return 'unknown';
  if (runner === 'local') return 'Runner local';
  if (!office.enabled) return 'office off';
  if (!isOpen(office, now)) return 'outside office hours';
  if (!room.setUp) return 'not set up for scheduled runs';
  if (!room.enabled) return 'system off';
  if (!isOpen(room, now)) return 'outside system hours';
  return 'open';
}

export function shownSystem(systems, wanted, active) {
  const names = systems.map((system) => system.name);
  return [wanted, active, names[0]].find((name) => names.includes(name)) ?? null;
}

export function tabAfterKey(ids, current, key) {
  const index = ids.indexOf(current);
  const targets = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: ids.length - 1 };
  return key in targets ? ids[(targets[key] + ids.length) % ids.length] : null;
}

export function systemState(schedule, name, now) {
  const room = schedule?.rooms.find((entry) => entry.name === name);
  return room ? roomState(schedule, room, now) : 'unknown';
}

export function lastRun({ runs }) {
  const [run] = runs;
  if (!run) return { text: 'No runs recorded', at: '', kind: 'other' };
  return { text: `#${run.bug} ${run.result}`, at: run.at, kind: resultKind(run.result) };
}

const staleMinutes = 90;

const runStepStates = { done: 'done', failed: 'failed', interrupted: 'failed', waiting: 'waiting', working: 'working' };

function cloudDesk(system, desk, now) {
  const [run] = system.runs;
  if (desk.cycle !== 'Bug' || !run) return { state: 'idle', bug: null, agentId: null };
  const kind = resultKind(run.result);
  const ageMinutes = (now.getTime() - new Date(`${run.at.replace(' ', 'T')}:00Z`).getTime()) / 60000;
  const state = kind === 'other' ? (ageMinutes < staleMinutes ? 'working' : 'idle') : kind;
  return { state, bug: run.bug, agentId: null };
}

function localDesk(system, desk, snapshot) {
  const same = (entry) => entry.system === system.name && entry.cycle === desk.cycle && entry.role === desk.role;
  const agent = snapshot.agents.find(same);
  if (agent) return { state: agent.state, bug: agent.bug, agentId: agent.id };
  const waiting = snapshot.queue.find(same);
  if (waiting) return { state: 'queued', bug: waiting.bug, agentId: null };
  const run = snapshot.runs.find((entry) => entry.system === system.name && entry.cycle === desk.cycle && entry.steps.some((step) => step.role === desk.role));
  const step = run?.steps.find((entry) => entry.role === desk.role);
  return { state: runStepStates[step?.state] ?? 'idle', bug: run?.subject.bug ?? null, agentId: null };
}

export function deskState({ runner, system, snapshot, desk, now }) {
  return runner === 'local' ? localDesk(system, desk, snapshot ?? { runs: [], queue: [], agents: [] }) : cloudDesk(system, desk, now);
}

export function doorQueue(snapshot, systemName) {
  return (snapshot?.queue ?? []).filter((entry) => entry.system === systemName);
}

export function deskWaving(snapshot, systemName, desk) {
  return (snapshot?.asks ?? []).some((ask) => ask.system === systemName && ask.cycle === desk.cycle && ask.role === desk.role && ask.kind !== 'failure');
}

export function askPanelItems(snapshot) {
  const warnings = (snapshot?.warnings ?? []).map((warning) => ({ id: `warning-${warning.id}`, kind: 'warning', text: warning.text }));
  return [...warnings, ...(snapshot?.asks ?? [])];
}

export function featureRef(text) {
  const ref = String(text ?? '').trim();
  return ref || null;
}

export function runName(run) {
  if (run.subject.kind === 'feature') return `${run.cycle} ${run.subject.ref}`;
  return `${run.cycle}${run.subject.bug ? ` #${run.subject.bug}` : ''}`;
}

export function askTitle(ask) {
  if (ask.kind === 'warning') return 'Setup warning';
  if (ask.gate) return `Start approval: ${ask.system}`;
  const label = { question: 'Question', approval: 'Approval', failure: 'Failed twice', conflict: 'Conflict' }[ask.kind];
  return `${label}: ${ask.system} · ${ask.role}${ask.bug ? ` #${ask.bug}` : ''}`;
}
