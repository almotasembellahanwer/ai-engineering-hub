export const runners = ['cloud', 'local'];

const workDays = [0, 1, 2, 3, 4];
const everyDay = [0, 1, 2, 3, 4, 5, 6];
const defaultTimezone = 'Africa/Cairo';
const store = { name: 'Store', org: 'example-org', project: 'Retail', repo: 'store-api' };
const oldFields = ['enabled', 'timezone', 'days', 'from', 'to', 'pick', 'repos'];

export function defaultOffice() {
  return { enabled: false, days: [...everyDay], from: 0, to: 24, timezone: defaultTimezone };
}

export function defaultSchedule() {
  return { enabled: false, days: [...workDays], from: 7, to: 19, timezone: defaultTimezone, pick: [] };
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertShape(holds, what) {
  if (!holds) throw new Error(`settings.json: ${what}`);
}

function areEntries(entries) {
  return Array.isArray(entries) && entries.every((entry) => isRecord(entry) && typeof entry.name === 'string' && entry.name);
}

function systemOf({ name, ...tracker }, schedule) {
  return { name, ...schedule, tracker };
}

function migrate(old) {
  const merged = { ...defaultSchedule(), openPRs: true, ...old };
  const { enabled, days, from, to, timezone, pick } = merged;
  const repos = old.repos?.length ? old.repos : [store];
  assertShape(areEntries(repos), 'repos must list named entries');
  const kept = Object.fromEntries(Object.entries(merged).filter(([key]) => !oldFields.includes(key)));
  return {
    runner: 'cloud',
    ...kept,
    office: { ...defaultOffice(), enabled: true },
    systems: repos.map((entry) => systemOf(entry, { enabled, days, from, to, timezone, pick })),
  };
}

export function withDefaults(raw) {
  if (raw === null || raw === undefined) {
    return { runner: 'cloud', openPRs: true, office: defaultOffice(), systems: [systemOf(store, defaultSchedule())] };
  }
  assertShape(isRecord(raw), 'the file must hold an object');
  if (!('office' in raw) && !('systems' in raw)) return migrate(raw);
  const { office = {}, systems = [] } = raw;
  assertShape(isRecord(office), 'office must be an object');
  assertShape(areEntries(systems), 'systems must list named entries');
  return {
    runner: 'cloud',
    openPRs: true,
    ...raw,
    office: { ...defaultOffice(), ...office },
    systems: systems.map((entry) => ({ ...defaultSchedule(), ...entry })),
  };
}

export function localTime(now, timezone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(now).map((part) => [part.type, part.value]));
  return { day: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday), hour: Number(parts.hour) };
}

export function inWindow(window, now) {
  const { day, hour } = localTime(now, window.timezone);
  return window.days.includes(day) && hour >= window.from && hour < window.to;
}

function isTimezone(timezone) {
  if (typeof timezone !== 'string' || !timezone) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function windowProblem({ days, from, to, timezone }) {
  if (!Array.isArray(days) || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) return 'Days must be numbers from 0 (Sunday) to 6 (Saturday)';
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to > 24 || from >= to) return 'Hours must be whole numbers with 0 <= from < to <= 24';
  if (!isTimezone(timezone)) return `Timezone is not known: ${timezone}`;
  return null;
}

export function officeProblem({ runner, openPRs, office }) {
  if (!runners.includes(runner)) return `Runner must be ${runners.join(' or ')}`;
  if (typeof openPRs !== 'boolean') return 'Open PRs must be true or false';
  if (typeof office?.enabled !== 'boolean') return 'Office hours: on/off must be true or false';
  const problem = windowProblem(office);
  return problem ? `Office hours: ${problem}` : null;
}

export function scheduleProblem(schedule) {
  if (typeof schedule.enabled !== 'boolean') return 'on/off must be true or false';
  const problem = windowProblem(schedule);
  if (problem) return problem;
  const { pick } = schedule;
  if (!Array.isArray(pick) || pick.some((id) => !Number.isInteger(id) || id <= 0)) return 'Picked bugs must be positive whole numbers';
  return null;
}

export function hasTracker(system) {
  return ['org', 'project', 'repo'].every((key) => typeof system?.tracker?.[key] === 'string' && system.tracker[key]);
}

export function parsePick(text) {
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  return [...new Set(tokens.map((token) => (/^\d+$/.test(token) ? Number(token) : token)))];
}
