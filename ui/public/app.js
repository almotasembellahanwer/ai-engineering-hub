import { runners } from '../../agents/chains/settings.mjs';
import { openTerminal } from './terminal.js';
import { deskState, desksFor, doorQueue, draftSchedule, hourLabel, lastRun, officeNote, officeSwitches, props, resultKind, roomProps, safeLink, schedulePayload, shownSystem, spriteRects, spriteSize, systemState, tabAfterKey , deskWaving, askTitle, askPanelItems, featureRef, runName } from './office.js';

const view = {
  data: { systems: [], repos: [], categories: [], dependencies: {}, cycles: [], agents: [] },
  activePlans: {},
  schedule: null,
  planEditor: null,
  activeSystem: null,
  selectedSystem: null,
  tab: 'runs',
  tickedSkills: new Set(),
  expanded: new Set(),
  categoryNodes: [],
  dirty: false,
  editor: null,
  runner: null,
  runnerKey: '',
  terminal: null,
};

const elements = Object.fromEntries([
  'repo-chips', 'make-active', 'edit-system', 'new-system', 'categories', 'plan-summary', 'status', 'apply',
  'cycle-list', 'ask-me', 'rooms', 'floor-view', 'cards', 'tabs', 'panel-title', 'panel-runs', 'panel-schedule',
  'office-fields', 'hours-fields', 'office-enabled', 'office-window', 'runner', 'schedule-prs', 'runner-notice', 'schedule-note',
  'plan-dialog', 'plan-form', 'plan-dialog-title', 'plan-name', 'plan-roles', 'delete-plan', 'cancel-plan',
  'terminal-dialog', 'terminal-title', 'terminal-state', 'terminal-stop', 'terminal-close', 'terminal-hint', 'terminal-screen', 'limits',
  'system-dialog', 'system-form', 'dialog-title', 'system-name', 'main-repo', 'related-repos', 'add-related', 'delete-system', 'cancel-edit',
].map((id) => [id.replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), document.getElementById(id)]));

function create(tag, properties = {}, children = []) {
  const element = Object.assign(document.createElement(tag), properties);
  element.append(...children);
  return element;
}

function button(text, className, onClick, ariaLabel) {
  const element = create('button', { type: 'button', className, textContent: text });
  if (ariaLabel) element.setAttribute('aria-label', ariaLabel);
  element.addEventListener('click', onClick);
  return element;
}

async function api(method, url, body) {
  const options = { method, headers: {} };
  if (body !== undefined) {
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  }
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? `Request failed: ${response.status}`);
  return payload;
}

function setStatus(text, kind = '') {
  elements.status.textContent = text;
  elements.status.className = `status ${kind}`;
}

function setDirty(dirty) {
  view.dirty = dirty;
  elements.apply.classList.toggle('dirty', dirty);
}

function markDirty() {
  setDirty(true);
  setStatus('Unsaved changes. Apply setup to use them.', 'dirty');
}

function repoPath(name) {
  return view.data.repos.find((repo) => repo.name === name)?.path ?? '';
}

function normalizePath(folder) {
  return folder.replace(/[\\/]+$/, '').toLowerCase();
}

function currentSystem() {
  return view.data.systems.find((system) => system.name === view.selectedSystem) ?? null;
}

function keepSelection() {
  view.selectedSystem = shownSystem(view.data.systems, view.selectedSystem, view.activeSystem);
}

function systemNames(state) {
  return state.systems.map((system) => system.name);
}

function serverActiveSystem(state) {
  return state.systems.find((system) => system.active)?.name ?? null;
}

function adoptState(state) {
  view.data = state;
  view.activeSystem = serverActiveSystem(state);
  view.schedule = draftSchedule(state.schedule, systemNames(state));
  view.activePlans = Object.fromEntries(state.cycles.map((cycle) => [cycle.name, cycle.active]));
  view.tickedSkills = new Set(state.categories.flatMap((category) => category.skills).filter((skill) => skill.active).map((skill) => skill.name));
  setDirty(false);
  keepSelection();
  render();
}

function refreshSystems(state) {
  view.data = state;
  view.schedule = draftSchedule(state.schedule, systemNames(state), view.schedule);
  for (const cycle of state.cycles) {
    if (!cycle.plans.some((plan) => plan.name === view.activePlans[cycle.name])) view.activePlans[cycle.name] = cycle.active;
  }
  if (!state.systems.some((system) => system.name === view.activeSystem)) view.activeSystem = serverActiveSystem(state);
  keepSelection();
  render();
}

function isTicked(skill) {
  return skill.locked || view.tickedSkills.has(skill.name);
}

function requiredBy(name) {
  return Object.entries(view.data.dependencies).find(([owner, skills]) => view.tickedSkills.has(owner) && skills.includes(name))?.[0] ?? null;
}

function repoChip(role, name) {
  const chip = create('li', { className: `repo-chip${role === 'Main' ? ' main' : ''}`, title: repoPath(name) }, [
    create('span', { className: 'role', textContent: role }),
    create('span', { textContent: name }),
  ]);
  return chip;
}

function renderRepos() {
  const system = currentSystem();
  const active = Boolean(system) && system.name === view.activeSystem;
  elements.editSystem.disabled = !system;
  elements.makeActive.disabled = !system;
  elements.makeActive.textContent = active ? '★ Active system' : 'Make active system';
  elements.makeActive.setAttribute('aria-disabled', String(active));
  const chips = system ? [repoChip('Main', system.mainRepo), ...system.relatedRepos.map((name) => repoChip('Related', name))] : [];
  elements.repoChips.replaceChildren(...(chips.length ? chips : [create('li', { className: 'empty', textContent: 'No systems yet. Create one and pick its repo folders.' })]));
}

function makeActive() {
  if (view.selectedSystem === view.activeSystem) return;
  view.activeSystem = view.selectedSystem;
  renderRepos();
  renderOffice();
  markDirty();
}

function skillRow(skill) {
  const row = create('button', { type: 'button', className: `skill${skill.locked ? ' locked' : ''}`, title: skill.summary }, [
    create('span', { className: 'skill-name', textContent: skill.name }),
    skill.locked ? create('span', { className: 'skill-lock', textContent: 'Always visible' }) : create('span', { className: 'skill-mark', textContent: '✓' }),
    create('span', { className: 'skill-summary', textContent: skill.summary }),
  ]);
  if (skill.locked) row.setAttribute('aria-disabled', 'true');
  else row.addEventListener('click', () => toggleSkill(skill.name));
  const item = create('li', {}, [row]);
  return { item, row, skill };
}

function toggleSkill(name) {
  if (view.tickedSkills.has(name)) {
    const owner = requiredBy(name);
    if (owner) return setStatus(`${owner} calls ${name}. Hide ${owner} first.`, 'error');
    view.tickedSkills.delete(name);
  } else {
    view.tickedSkills.add(name);
    for (const skill of view.data.dependencies[name] ?? []) view.tickedSkills.add(skill);
  }
  syncSkills();
  markDirty();
}

function tickCategory(category, ticked) {
  for (const skill of category.skills) {
    if (skill.locked) continue;
    if (ticked) {
      view.tickedSkills.add(skill.name);
      for (const dependency of view.data.dependencies[skill.name] ?? []) view.tickedSkills.add(dependency);
    } else if (!requiredBy(skill.name)) view.tickedSkills.delete(skill.name);
  }
  syncSkills();
  markDirty();
}

function setExpanded(name, open) {
  if (open) view.expanded.add(name);
  else view.expanded.delete(name);
  syncExpanded();
}

function categoryBlock(category) {
  const panelId = `category-${category.name}`;
  const count = create('span', { className: 'category-count' });
  const toggle = create('button', { type: 'button', className: 'category-toggle' }, [
    create('span', { className: 'category-name', textContent: category.name }),
    count,
    create('span', { className: 'category-plus', textContent: '+' }),
  ]);
  toggle.setAttribute('aria-controls', panelId);
  toggle.addEventListener('click', () => setExpanded(category.name, !view.expanded.has(category.name)));
  const rows = category.skills.map(skillRow);
  const tools = create('div', { className: 'category-tools' }, [
    button('All', 'text-button', () => tickCategory(category, true), `Make all ${category.name} skills visible`),
    button('None', 'text-button', () => tickCategory(category, false), `Hide all ${category.name} skills`),
  ]);
  const inner = create('div', { className: 'category-inner' }, [tools, create('ul', { className: 'skill-list' }, rows.map((entry) => entry.item))]);
  const panel = create('div', { className: 'category-panel', id: panelId }, [inner]);
  const block = create('li', { className: 'category' }, [toggle, panel]);
  view.categoryNodes.push({ category, block, toggle, panel, count, rows });
  return block;
}

function syncExpanded() {
  for (const { category, block, toggle, panel } of view.categoryNodes) {
    const open = view.expanded.has(category.name);
    block.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', String(open));
    panel.inert = !open;
  }
}

function syncSkills() {
  for (const { category, block, count, rows } of view.categoryNodes) {
    count.textContent = `${category.skills.filter(isTicked).length}/${category.skills.length}`;
    block.classList.toggle('on', category.skills.some((skill) => !skill.locked && view.tickedSkills.has(skill.name)));
    for (const { row, skill } of rows) row.setAttribute('aria-pressed', String(isTicked(skill)));
  }
  renderPlanSummary();
}

function renderCategories() {
  view.categoryNodes = [];
  elements.categories.replaceChildren(...view.data.categories.map(categoryBlock));
  syncExpanded();
  syncSkills();
}

function renderPlanSummary() {
  const all = view.data.categories.flatMap((category) => category.skills);
  const visible = all.filter(isTicked).length;
  elements.planSummary.textContent = `${visible} of ${all.length} skills visible to Claude. The other ${all.length - visible} run only when you type /name.`;
}

function cyclePlan(cycle) {
  return cycle.plans.find((plan) => plan.name === view.activePlans[cycle.name]) ?? null;
}

function cycleRow(cycle) {
  const selectId = `cycle-${cycle.name}`;
  const select = create('select', { id: selectId }, cycle.plans.map((plan) => create('option', { value: plan.name, textContent: plan.name, selected: plan.name === view.activePlans[cycle.name] })));
  select.addEventListener('change', () => {
    view.activePlans[cycle.name] = select.value;
    renderCycles();
    renderOffice();
    markDirty();
  });
  const plan = cyclePlan(cycle);
  const roles = create('ul', { className: 'cycle-roles' }, cycle.roles.map((role) => create('li', {}, [
    create('span', { className: 'role', textContent: role }),
    create('span', { textContent: plan?.agents[role] ?? '' }),
  ])));
  const actions = create('div', { className: 'system-actions' }, [
    button('Edit', 'ghost', () => openPlanEditor(cycle, plan), `Edit the ${cycle.name} plan`),
    button('New plan', 'ghost', () => openPlanEditor(cycle, null), `New ${cycle.name} plan`),
  ]);
  return create('li', { className: 'cycle' }, [create('label', { className: 'cycle-name', htmlFor: selectId, textContent: cycle.name }), select, roles, actions]);
}

function renderCycles() {
  const rows = view.data.cycles.map(cycleRow);
  elements.cycleList.replaceChildren(...(rows.length ? rows : [create('li', { className: 'empty', textContent: 'No cycles in agents/cycles.md.' })]));
}

function renderPlanEditor() {
  const { cycle, originalName, name, agents } = view.planEditor;
  elements.planDialogTitle.textContent = originalName ? `Edit ${cycle.name} plan ${originalName}` : `New ${cycle.name} plan`;
  elements.planName.value = name;
  elements.deletePlan.hidden = !originalName || cycle.plans.length === 1;
  elements.deletePlan.classList.remove('armed');
  elements.deletePlan.textContent = 'Delete plan';
  elements.planRoles.replaceChildren(...cycle.roles.map((role) => {
    const select = create('select', {}, view.data.agents.map((agent) => create('option', { value: agent, textContent: agent, selected: agent === agents[role] })));
    select.addEventListener('change', () => { agents[role] = select.value; });
    return create('label', { className: 'field' }, [create('span', { className: 'eyebrow', textContent: role }), select]);
  }));
}

function openPlanEditor(cycle, plan) {
  const fallback = Object.fromEntries(cycle.roles.map((role) => [role, view.data.agents[0]]));
  view.planEditor = { cycle, originalName: plan?.name ?? null, name: plan?.name ?? '', agents: { ...(plan?.agents ?? cyclePlan(cycle)?.agents ?? fallback) } };
  renderPlanEditor();
  elements.planDialog.showModal();
}

function closePlanEditor() {
  view.planEditor = null;
  elements.planDialog.close();
}

async function savePlanEditor(event) {
  event.preventDefault();
  const { cycle, originalName, agents } = view.planEditor;
  const name = elements.planName.value.trim();
  try {
    const state = await api('PUT', '/api/plans', { cycle: cycle.name, originalName, plan: { name, agents } });
    if (originalName && view.activePlans[cycle.name] === originalName) view.activePlans[cycle.name] = name;
    refreshSystems(state);
    closePlanEditor();
    setStatus(`Saved ${cycle.name} plan ${name}. Pick it and apply setup to use it.`, 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function deleteEditedPlan() {
  const deleteButton = elements.deletePlan;
  if (!deleteButton.classList.contains('armed')) {
    deleteButton.classList.add('armed');
    deleteButton.textContent = 'Click again to delete';
    return;
  }
  const { cycle, originalName } = view.planEditor;
  try {
    refreshSystems(await api('DELETE', '/api/plans', { cycle: cycle.name, name: originalName }));
    closePlanEditor();
    setStatus(`Deleted ${cycle.name} plan ${originalName}.`, 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function scheduleChanged() {
  refreshScheduleText();
  markDirty();
}

function switchButton(text, pressed, onClick, className = 'switch') {
  const element = button(text, className, onClick);
  element.setAttribute('aria-pressed', String(pressed));
  return element;
}

function selectOf(values, current, label, textFor, onChange) {
  const listed = values.includes(current) ? values : [current, ...values];
  const select = create('select', {}, listed.map((value) => create('option', { value, textContent: textFor(value), selected: value === current })));
  select.setAttribute('aria-label', label);
  select.addEventListener('change', () => {
    onChange(select.value);
    scheduleChanged();
  });
  return select;
}

const timezones = Intl.supportedValuesOf('timeZone');

function windowControls(hours, owner) {
  const days = create('div', { className: 'schedule-days' }, dayNames.map((name, day) => {
    const chip = switchButton(name, hours.days.includes(day), () => {
      hours.days = hours.days.includes(day) ? hours.days.filter((entry) => entry !== day) : [...hours.days, day].sort();
      chip.setAttribute('aria-pressed', String(hours.days.includes(day)));
      scheduleChanged();
    }, 'day');
    return chip;
  }));
  days.setAttribute('role', 'group');
  days.setAttribute('aria-label', `${owner} days`);
  const hourSelect = (field, first) => selectOf(Array.from({ length: 24 }, (_, index) => index + first), hours[field], `${owner} ${field}`, hourLabel, (value) => { hours[field] = Number(value); });
  const row = create('div', { className: 'schedule-hours' }, [
    create('span', { textContent: 'From' }),
    hourSelect('from', 0),
    create('span', { textContent: 'to' }),
    hourSelect('to', 1),
    selectOf(timezones, hours.timezone, `${owner} timezone`, String, (value) => { hours.timezone = value; }),
  ]);
  return [days, row];
}

function renderOfficeHours() {
  const schedule = view.schedule;
  const unreadable = !schedule || Boolean(schedule.error);
  elements.officeFields.disabled = unreadable;
  elements.hoursFields.disabled = unreadable;
  elements.officeWindow.replaceChildren(...(schedule ? windowControls(schedule.office, 'Office hours') : [create('p', { className: 'empty', textContent: 'Office hours unknown. Schedule settings are unavailable.' })]));
  const choices = unreadable ? ['unknown'] : [...new Set([...runners, schedule.runner])];
  elements.runner.replaceChildren(...choices.map((runner) => create('option', { value: runner, textContent: runner, selected: runner === schedule?.runner })));
}

function showSwitch(element, { text, pressed }) {
  element.textContent = text;
  element.setAttribute('aria-pressed', pressed);
}

function refreshScheduleText() {
  const schedule = view.schedule;
  const now = new Date();
  elements.runnerNotice.hidden = schedule?.runner !== 'local';
  elements.scheduleNote.className = `schedule-note${schedule && !schedule.error ? '' : ' error'}`;
  const switches = officeSwitches(schedule);
  showSwitch(elements.officeEnabled, switches.office);
  showSwitch(elements.schedulePrs, switches.openPRs);
  elements.scheduleNote.textContent = officeNote(schedule, view.data.schedule?.error);
  for (const element of document.querySelectorAll('[data-state-of]')) {
    const state = systemState(schedule, element.dataset.stateOf, now);
    element.textContent = state;
    element.classList.toggle('open', state === 'open');
  }
}

function stateLine(name) {
  const element = create('span', { className: 'room-state' });
  element.dataset.stateOf = name;
  return element;
}

function pickField(room) {
  const input = create('input', { type: 'text', autocomplete: 'off', value: room.pickText, placeholder: 'IDs, e.g. 123, 456 (empty: bugs assigned to me)' });
  input.addEventListener('input', () => {
    room.pickText = input.value;
    scheduleChanged();
  });
  return create('label', { className: 'schedule-pick' }, ['Pick bugs', input]);
}

function roomSchedule(name) {
  const heading = create('h3', { className: 'eyebrow', textContent: 'Schedule · Bug cycle only' });
  const room = view.schedule?.rooms.find((entry) => entry.name === name);
  const unreadable = !view.schedule || Boolean(view.schedule.error);
  const toggle = switchButton('', 'mixed', () => {
    room.enabled = !room.enabled;
    sync();
    scheduleChanged();
  });
  const sync = () => {
    toggle.textContent = unreadable ? 'Schedule unknown' : `Schedule ${room.enabled ? 'on' : 'off'}`;
    toggle.setAttribute('aria-pressed', unreadable ? 'mixed' : String(room.enabled));
    toggle.disabled = unreadable || (!room.setUp && !room.enabled);
  };
  sync();
  const top = create('div', { className: 'room-schedule-top' }, [toggle, stateLine(name)]);
  const fields = room ? [...windowControls(room, name), pickField(room)] : [create('p', { className: 'empty', textContent: 'Schedule settings are unavailable.' })];
  const section = create('section', { className: 'room-schedule' }, [heading, top, ...fields]);
  if (unreadable) for (const control of section.querySelectorAll('button, select, input')) control.disabled = true;
  return section;
}

function render() {
  renderRepos();
  renderCategories();
  renderCycles();
  renderOfficeHours();
  renderOffice();
  renderSystemPanel();
}

function svgElement(tag, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

function pixelArt(className, { width, height }, rects) {
  const picture = svgElement('svg', { class: className, viewBox: `0 0 ${width} ${height}`, 'shape-rendering': 'crispEdges', 'aria-hidden': 'true' });
  picture.append(...rects.map(({ part, fill, ...box }) => svgElement('rect', part ? { ...box, class: part } : { ...box, fill })));
  return picture;
}

function deskItem(desk, system) {
  const seat = deskState({ runner: view.schedule?.runner ?? 'cloud', system, snapshot: view.runner, desk, now: new Date() });
  const waving = deskWaving(view.runner, system.name, desk);
  const item = create('li', { className: `desk desk-${seat.state}${waving ? ' desk-waving' : ''}`, title: `${desk.role}: ${desk.agent} on ${desk.engine}` }, [
    pixelArt('sprite', spriteSize, spriteRects(desk.look)),
    create('span', { className: 'name-tag' }, [
      create('span', { className: 'desk-role', textContent: desk.role }),
      create('span', { className: 'desk-agent', textContent: desk.agent }),
    ]),
    create('span', { className: 'engine-badge', textContent: desk.engine }),
    create('span', { className: `desk-state state-${seat.state}`, textContent: seat.bug ? `${seat.state} #${seat.bug}` : seat.state }),
  ]);
  if (!seat.agentId) return item;
  const open = create('button', { type: 'button', className: 'desk-terminal', textContent: 'Terminal', ariaLabel: `Open the terminal of ${desk.role} in ${system.name}` });
  open.addEventListener('click', (event) => {
    event.stopPropagation();
    openAgentTerminal(seat.agentId, `${system.name}: ${desk.role}`);
  });
  item.append(open);
  return item;
}

function deskGroups(desks, system) {
  return view.data.cycles.map((cycle) => create('section', { className: 'desk-group' }, [
    create('h3', { className: 'eyebrow', textContent: cycle.name }),
    create('ul', { className: 'desks' }, desks.filter((desk) => desk.cycle === cycle.name).map((desk) => deskItem(desk, system))),
  ]));
}

function pullRequestCell(link) {
  const href = safeLink(link);
  return create('td', {}, [href ? create('a', { href, textContent: 'Open PR', target: '_blank', rel: 'noopener noreferrer' }) : '—']);
}

function runRow(run) {
  return create('tr', {}, [
    create('td', { textContent: run.bug }),
    create('td', { className: `run-result ${resultKind(run.result)}`, textContent: run.result }),
    create('td', { className: 'run-time', textContent: run.at }),
    pullRequestCell(run.pr),
    create('td', { textContent: run.cost ?? '—' }),
  ]);
}

function runHistory(system) {
  if (!system) return create('p', { className: 'empty', textContent: 'No system selected.' });
  const heading = create('h3', { className: 'eyebrow', textContent: 'Last 20 runs' });
  if (!system.runs.length) return create('section', { className: 'runs' }, [heading, create('p', { className: 'empty', textContent: 'No runs recorded.' })]);
  const head = create('thead', {}, [create('tr', {}, ['Bug', 'Result', 'Time', 'PR', 'Cost'].map((label) => create('th', { scope: 'col', textContent: label })))]);
  const scroller = create('div', { className: 'runs-scroll', tabIndex: 0 }, [create('table', {}, [head, create('tbody', {}, system.runs.map(runRow))])]);
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', `Runs of ${system.name}`);
  return create('section', { className: 'runs' }, [heading, scroller]);
}

function localRunRow(run) {
  const failed = run.state === 'failed' && run.failure;
  const active = ['queued', 'running', 'approval'].includes(run.state);
  const label = runName(run);
  const row = create('li', { className: `local-run local-run-${run.state}` }, [
    create('span', { className: 'local-run-name', textContent: label }),
    create('span', { className: `run-result ${run.state === 'done' ? 'done' : run.state === 'failed' || run.state === 'interrupted' ? 'failed' : 'other'}`, textContent: run.state }),
    create('span', { className: 'local-run-steps', textContent: run.steps.map((step) => `${step.role}: ${step.state}`).join(' · ') }),
  ]);
  if (active) row.append(button('Stop', 'ghost danger', () => stopRun(run.id)));
  if (failed) row.append(create('span', { className: 'local-run-ask', textContent: 'In Ask me' }));
  if (failed) row.append(create('details', { className: 'local-run-failure' }, [create('summary', { textContent: `${run.failure.role} failed twice; open the output` }), create('pre', { textContent: run.failure.output })]));
  return row;
}

const startForms = new Map();

function startForm(system) {
  if (startForms.has(system.name)) return startForms.get(system.name);
  const input = create('input', { type: 'text', placeholder: 'Spec path or issue / work item number' });
  input.setAttribute('aria-label', `Spec path or number for a Feature run in ${system.name}`);
  const start = button('Start', 'primary', async () => {
    const ref = featureRef(input.value);
    if (!ref) return setStatus('Enter a spec path or an issue or work item number', 'error');
    try {
      await api('POST', '/api/features/start', { system: system.name, ref });
      input.value = '';
      setStatus('Feature run queued: approve it in Ask me to start', 'ok');
      await refreshRunner();
    } catch (error) {
      setStatus(error.message, 'error');
    }
  });
  const form = create('section', { className: 'runs' }, [create('h3', { className: 'eyebrow', textContent: 'Start a Feature run' }), create('label', { className: 'inline-field' }, ['Spec', input]), start]);
  startForms.set(system.name, form);
  return form;
}

function localRuns(system) {
  const runs = (view.runner?.runs ?? []).filter((run) => run.system === system.name).slice(0, 10);
  const gate = view.runner?.gate;
  const note = view.schedule?.runner === 'local' && gate ? [create('p', { className: 'schedule-note', textContent: `Local gate: ${gate.reason}${gate.at ? ` (${gate.at.slice(0, 16).replace('T', ' ')} UTC)` : ''}` })] : [];
  if (!runs.length && !note.length) return [startForm(system)];
  return [startForm(system), create('section', { className: 'runs' }, [create('h3', { className: 'eyebrow', textContent: 'Runs on this PC' }), ...note, create('ul', { className: 'local-runs' }, runs.map(localRunRow))])];
}

function renderRuns(system) {
  elements.panelRuns.replaceChildren(...(system ? localRuns(system) : []), runHistory(system));
}

async function stopRun(runId) {
  try {
    await api('POST', '/api/runs/stop', { runId });
    await refreshRunner();
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

function renderLimits() {
  const limits = view.runner?.limits;
  if (!limits) return elements.limits.replaceChildren(create('p', { className: 'empty', textContent: 'Agent limits are unavailable.' }));
  const field = (label, value) => {
    const input = create('input', { type: 'number', min: '1', step: '1', value: String(value) });
    return { input, label: create('label', { className: 'inline-field' }, [label, input]) };
  };
  const office = field('Office limit', limits.office);
  const system = field('Limit per system', limits.system);
  const save = button('Save limits', 'ghost', async () => {
    try {
      await api('PUT', '/api/limits', { office: Number(office.input.value), system: Number(system.input.value) });
      await refreshRunner();
      setStatus('Agent limits saved', 'ok');
    } catch (error) {
      setStatus(error.message, 'error');
    }
  });
  elements.limits.replaceChildren(
    create('h3', { id: 'limits-title', className: 'eyebrow', textContent: 'Agent limits' }),
    create('p', { className: 'shared', textContent: 'How many agents may run at once. Extra work waits in the system queue at the room door.' }),
    office.label, system.label, save,
  );
}

let runnerRequest = null;

function refreshRunner() {
  if (document.hidden) return Promise.resolve();
  runnerRequest ??= loadRunner().finally(() => {
    runnerRequest = null;
  });
  return runnerRequest;
}

async function loadRunner() {
  const snapshot = await api('GET', '/api/runner');
  const key = JSON.stringify(snapshot);
  if (key === view.runnerKey) return;
  const limitsChanged = JSON.stringify(snapshot.limits) !== JSON.stringify(view.runner?.limits);
  view.runnerKey = key;
  view.runner = snapshot;
  if (view.data.systems.length) renderOffice();
  renderRuns(currentSystem());
  renderAskMe();
  if (limitsChanged) renderLimits();
  syncTerminalTyping();
}

function askItem(ask) {
  if (ask.kind === 'warning') return create('li', { className: 'ask ask-warning' }, [create('strong', { className: 'ask-title', textContent: askTitle(ask) }), create('p', { className: 'ask-text', textContent: ask.text })]);
  const answer = create('textarea', { className: 'ask-answer', rows: 2, placeholder: ask.kind === 'failure' ? 'Retry restarts the step with a fresh agent' : ask.recommended ? `Recommended: ${ask.recommended}` : 'Your answer' });
  answer.setAttribute('aria-label', `Answer for ${askTitle(ask)}`);
  const send = async (text) => {
    try {
      await api('POST', '/api/ask/answer', { id: ask.id, answer: text });
      await refreshRunner();
    } catch (error) {
      setStatus(error.message, 'error');
    }
  };
  const decide = async (approve) => {
    try {
      await api('POST', '/api/ask/decide', { id: ask.id, approve });
      await refreshRunner();
    } catch (error) {
      setStatus(error.message, 'error');
      await refreshRunner();
    }
  };
  if (ask.gate) return create('li', { className: 'ask ask-approval' }, [create('strong', { className: 'ask-title', textContent: askTitle(ask) }), create('p', { className: 'ask-text', textContent: ask.text }), create('div', { className: 'ask-actions' }, [button('Approve', 'primary', () => decide(true)), button('Reject', 'ghost danger', () => decide(false))])]);
  const actions = ask.kind === 'failure'
    ? [button('Retry', 'primary', () => send('retry')), button('Dismiss', 'ghost', async () => { await api('POST', '/api/ask/dismiss', { id: ask.id }); await refreshRunner(); })]
    : [button('Send answer', 'primary', () => send(answer.value)), ...(ask.recommended ? [button('Use recommended', 'ghost', () => send(ask.recommended))] : [])];
  const details = [ask.evidence ? create('pre', { className: 'ask-evidence', textContent: ask.evidence }) : null, ask.output ? create('details', {}, [create('summary', { textContent: 'Output' }), create('pre', { textContent: ask.output })]) : null].filter(Boolean);
  return create('li', { className: `ask ask-${ask.kind}` }, [
    create('strong', { className: 'ask-title', textContent: askTitle(ask) }),
    create('p', { className: 'ask-text', textContent: ask.text }),
    ...details,
    ...(ask.kind === 'failure' ? [] : [answer]),
    create('div', { className: 'ask-actions' }, actions),
  ]);
}

function renderAskMe() {
  const asks = askPanelItems(view.runner);
  elements.askMe.hidden = !asks.length;
  elements.askMe.replaceChildren(...(asks.length ? [create('h2', { className: 'ask-heading', textContent: `Ask me (${asks.length})` }), create('ul', { className: 'ask-list' }, asks.map(askItem))] : []));
}

let terminalSession = null;

function syncTerminalTyping() {
  if (!terminalSession) return;
  const agent = view.runner?.agents.find((entry) => entry.id === terminalSession.id);
  const waiting = agent?.state === 'waiting';
  terminalSession.view.setTyping(waiting);
  elements.terminalState.textContent = agent ? agent.state : 'finished';
  elements.terminalHint.textContent = waiting ? 'The agent is waiting: you can type.' : agent ? 'The agent is working: typing is off until it waits.' : 'The agent has finished.';
  elements.terminalStop.disabled = !agent;
}

function openAgentTerminal(id, title) {
  closeAgentTerminal();
  elements.terminalTitle.textContent = title;
  elements.terminalDialog.showModal();
  terminalSession = { id, view: openTerminal(elements.terminalScreen, id, { onState: () => refreshRunner().catch(() => {}), onExit: () => refreshRunner().catch(() => {}) }) };
  syncTerminalTyping();
}

function closeAgentTerminal() {
  if (!terminalSession) return;
  terminalSession.view.close();
  terminalSession = null;
  elements.terminalScreen.replaceChildren();
}

function activeStar(name) {
  if (name !== view.activeSystem) return [];
  const star = create('span', { className: 'star', title: 'Active system', textContent: '★' });
  star.setAttribute('aria-hidden', 'true');
  return [star, create('span', { className: 'visually-hidden', textContent: 'Active system' })];
}

function doorOf(name) {
  const waiting = doorQueue(view.runner, name);
  const items = waiting.map((entry, position) => create('li', { textContent: `${position + 1}. ${entry.bug ? `#${entry.bug} ` : ''}${entry.role}` }));
  return create('div', { className: `room-door${waiting.length ? ' queued' : ''}`, title: 'Work waiting for a free place under the agent limits' }, [
    create('span', { className: 'door-label', textContent: waiting.length ? `Queue: ${waiting.length}` : 'Queue empty' }),
    create('ol', { className: 'door-queue' }, items),
  ]);
}

function room(system, desks, index) {
  const sign = create('button', { type: 'button', className: 'room-sign' }, [
    create('span', { className: 'room-name', textContent: system.name }),
    ...activeStar(system.name),
    stateLine(system.name),
  ]);
  const decor = create('div', { className: 'room-props' }, roomProps(index).map((name) => pixelArt(`prop prop-${name}`, props[name], props[name].rects)));
  decor.setAttribute('aria-hidden', 'true');
  const element = create('article', { className: 'room' }, [sign, create('div', { className: 'room-desks' }, deskGroups(desks, system)), doorOf(system.name), decor]);
  element.dataset.system = system.name;
  element.setAttribute('aria-label', `Room ${system.name}`);
  element.addEventListener('click', () => selectSystem(system.name));
  return element;
}

function card(system) {
  const run = lastRun(system);
  const element = create('button', { type: 'button', className: 'card' }, [
    create('span', { className: 'card-name' }, [create('span', { textContent: system.name }), ...activeStar(system.name)]),
    stateLine(system.name),
    create('span', { className: `card-run run-result ${run.kind}`, textContent: run.text, title: run.at ? `${run.text} · ${run.at}` : run.text }),
  ]);
  element.addEventListener('click', () => {
    selectSystem(system.name);
    showRoom(system.name);
  });
  const item = create('li', {}, [element]);
  item.dataset.system = system.name;
  return item;
}

function emptyFloor() {
  return create('div', { className: 'empty-floor' }, [
    create('p', { textContent: 'No systems yet. Create one to open its room.' }),
    button('New system', 'primary', () => openEditor(null)),
  ]);
}

function renderOffice() {
  const desks = desksFor(view.data.cycles, view.activePlans);
  const rooms = view.data.systems.map((system, index) => room(system, desks, index));
  elements.rooms.replaceChildren(...(rooms.length ? rooms : [emptyFloor()]));
  elements.cards.replaceChildren(...view.data.systems.map(card));
  syncSelection();
  refreshScheduleText();
}

function syncSelection() {
  for (const element of [...elements.rooms.children, ...elements.cards.children]) {
    if (!element.dataset.system) continue;
    const selected = element.dataset.system === view.selectedSystem;
    element.classList.toggle('selected', selected);
    element.querySelector('button').setAttribute('aria-pressed', String(selected));
  }
}

function showRoom(name) {
  const target = [...elements.rooms.children].find((element) => element.dataset.system === name);
  const from = elements.floorView.getBoundingClientRect();
  const to = target.getBoundingClientRect();
  elements.floorView.scrollBy({ top: to.top - from.top - 16, left: to.left - from.left - 16 });
}

function renderSystemPanel() {
  const system = currentSystem();
  elements.panelTitle.textContent = system?.name ?? 'No system selected';
  renderRuns(system);
  elements.panelSchedule.replaceChildren(system ? roomSchedule(system.name) : create('p', { className: 'empty', textContent: 'No system selected.' }));
  refreshScheduleText();
}

function selectSystem(name) {
  if (name === view.selectedSystem) return;
  view.selectedSystem = name;
  syncSelection();
  renderRepos();
  renderSystemPanel();
}

function tabButtons() {
  return [...elements.tabs.querySelectorAll('[role="tab"]')];
}

function showTab(id) {
  view.tab = id;
  for (const tab of tabButtons()) {
    const selected = tab.dataset.tab === id;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
  }
}

function moveTab(event) {
  const next = tabAfterKey(tabButtons().map((tab) => tab.dataset.tab), view.tab, event.key);
  if (!next) return;
  event.preventDefault();
  showTab(next);
  document.getElementById(`tab-${next}`).focus();
}

function repoRow(entry, onPick, onRemove) {
  const nameInput = create('input', { value: entry.name, autocomplete: 'off' });
  nameInput.setAttribute('aria-label', `Name for ${entry.path}`);
  nameInput.addEventListener('input', () => { entry.name = nameInput.value; });
  const actions = [button('Change', 'ghost', onPick, `Change folder for ${entry.name}`)];
  if (onRemove) actions.push(button('Remove', 'danger', onRemove, `Remove ${entry.name}`));
  return create('div', { className: 'repo-row' }, [nameInput, ...actions, create('span', { className: 'repo-path', textContent: entry.path })]);
}

function renderMainRepo(editor) {
  const pickMain = () => chooseFolder((entry) => { editor.mainRepo = entry; });
  elements.mainRepo.replaceChildren(editor.mainRepo ? repoRow(editor.mainRepo, pickMain) : button('Choose folder…', 'ghost', pickMain));
}

function renderRelatedRepos(editor) {
  const rows = editor.relatedRepos.map((entry, index) => repoRow(
    entry,
    () => chooseFolder((picked) => { editor.relatedRepos[index] = picked; }),
    () => {
      editor.relatedRepos.splice(index, 1);
      renderRelatedRepos(editor);
    },
  ));
  elements.relatedRepos.replaceChildren(...(rows.length ? rows : [create('p', { className: 'empty', textContent: 'None yet.' })]));
}

function renderEditor() {
  const { editor } = view;
  elements.dialogTitle.textContent = editor.originalName ? `Edit ${editor.originalName}` : 'New system';
  elements.systemName.value = editor.name;
  elements.systemName.readOnly = Boolean(editor.originalName);
  elements.deleteSystem.hidden = !editor.originalName;
  elements.deleteSystem.classList.remove('armed');
  elements.deleteSystem.textContent = 'Delete system';
  renderMainRepo(editor);
  renderRelatedRepos(editor);
}

function openEditor(system) {
  view.editor = system
    ? {
        originalName: system.name,
        name: system.name,
        mainRepo: { name: system.mainRepo, path: repoPath(system.mainRepo) },
        relatedRepos: system.relatedRepos.map((name) => ({ name, path: repoPath(name) })),
      }
    : { originalName: null, name: '', mainRepo: null, relatedRepos: [] };
  renderEditor();
  elements.systemDialog.showModal();
}

function closeEditor() {
  view.editor = null;
  elements.systemDialog.close();
}

async function chooseFolder(assign) {
  setStatus('Choose a folder in the dialog. It may open behind this window.');
  try {
    const result = await api('POST', '/api/pick-folder', {});
    if (result.cancelled) return setStatus('No folder chosen.');
    const known = view.data.repos.find((repo) => normalizePath(repo.path) === normalizePath(result.path));
    assign({ name: known?.name ?? result.path.split(/[\\/]/).filter(Boolean).at(-1), path: result.path });
    setStatus(known ? `${known.name} is already in the registry and will be reused.` : `Picked ${result.path}`);
    renderEditor();
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function saveEditor(event) {
  event.preventDefault();
  const { editor } = view;
  editor.name = elements.systemName.value.trim();
  if (!editor.mainRepo) return setStatus('Choose the main repo folder first.', 'error');
  try {
    const state = await api('PUT', '/api/systems', { name: editor.name, mainRepo: editor.mainRepo, relatedRepos: editor.relatedRepos });
    refreshSystems(state);
    closeEditor();
    if (state.scheduleError) setStatus(`Saved ${editor.name}, but bug-runs could not be cleared of an old schedule with that name. Apply setup to try again: ${state.scheduleError}`, 'error');
    else setStatus(`Saved ${editor.name} to the registry.`, 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

async function deleteEditedSystem() {
  const deleteButton = elements.deleteSystem;
  if (!deleteButton.classList.contains('armed')) {
    deleteButton.classList.add('armed');
    deleteButton.textContent = 'Click again to delete';
    return;
  }
  const name = view.editor.originalName;
  try {
    const state = await api('DELETE', '/api/systems', { name });
    refreshSystems(state);
    closeEditor();
    if (state.scheduleError) setStatus(`Deleted ${name}, but its schedule was not removed from bug-runs and may still run until Apply setup succeeds: ${state.scheduleError}`, 'error');
    else setStatus(`Deleted ${name}. Its repos stay in the registry.`, 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  }
}

function applyReport(result) {
  const parts = [`Applied${view.activeSystem ? ` for ${view.activeSystem}` : ''}.`];
  if (result.linked.length) parts.push(`Linked: ${result.linked.join(', ')}.`);
  if (result.schedule?.pushed) parts.push('Schedule published.');
  if (result.problems.length) parts.push(`Left alone: ${result.problems.map((problem) => `${problem.skill} (${problem.reason})`).join('; ')}.`);
  return parts.join(' ');
}

function keepUnsavedSchedule(result, edited, problem) {
  view.schedule = draftSchedule(result.state.schedule, systemNames(result.state), edited);
  render();
  setDirty(true);
  setStatus(`${applyReport(result)} The schedule was not saved: ${problem}. Your schedule edits are still here; Open PRs on this PC may differ from bug-runs until a save succeeds.`, 'error');
}

async function applySetup() {
  elements.apply.disabled = true;
  setStatus('Applying…');
  try {
    const edited = view.schedule;
    const payload = schedulePayload(edited);
    const result = await api('PUT', '/api/active', { system: view.activeSystem, skills: [...view.tickedSkills], cycles: view.activePlans, schedule: payload });
    adoptState(result.state);
    const problem = result.scheduleError ?? (payload ? null : edited?.error);
    if (problem) keepUnsavedSchedule(result, edited, problem);
    else setStatus(applyReport(result), result.problems.length ? 'error' : 'ok');
  } catch (error) {
    setStatus(error.message, 'error');
  } finally {
    elements.apply.disabled = false;
  }
}

elements.makeActive.addEventListener('click', makeActive);
for (const tab of tabButtons()) tab.addEventListener('click', () => showTab(tab.dataset.tab));
elements.tabs.addEventListener('keydown', moveTab);
showTab(view.tab);
elements.editSystem.addEventListener('click', () => openEditor(currentSystem()));
elements.newSystem.addEventListener('click', () => openEditor(null));
elements.addRelated.addEventListener('click', () => chooseFolder((entry) => { view.editor.relatedRepos.push(entry); }));
elements.systemName.addEventListener('input', () => { if (view.editor) view.editor.name = elements.systemName.value; });
elements.cancelEdit.addEventListener('click', closeEditor);
elements.deleteSystem.addEventListener('click', deleteEditedSystem);
elements.systemForm.addEventListener('submit', saveEditor);
elements.systemDialog.addEventListener('close', () => { view.editor = null; });
elements.apply.addEventListener('click', applySetup);
elements.terminalClose.addEventListener('click', () => elements.terminalDialog.close());
elements.terminalDialog.addEventListener('close', closeAgentTerminal);
elements.terminalStop.addEventListener('click', async () => {
  if (!terminalSession) return;
  try {
    await api('POST', '/api/agents/stop', { id: terminalSession.id });
  } catch (error) {
    setStatus(error.message, 'error');
  }
});
elements.officeEnabled.addEventListener('click', () => { view.schedule.office.enabled = !view.schedule.office.enabled; scheduleChanged(); });
elements.runner.addEventListener('change', () => { view.schedule.runner = elements.runner.value; scheduleChanged(); });
elements.schedulePrs.addEventListener('click', () => { view.schedule.openPRs = !view.schedule.openPRs; scheduleChanged(); });
setInterval(refreshScheduleText, 60000);
elements.planName.addEventListener('input', () => { if (view.planEditor) view.planEditor.name = elements.planName.value; });
elements.cancelPlan.addEventListener('click', closePlanEditor);
elements.deletePlan.addEventListener('click', deleteEditedPlan);
elements.planForm.addEventListener('submit', savePlanEditor);
elements.planDialog.addEventListener('close', () => { view.planEditor = null; });
window.addEventListener('beforeunload', (event) => { if (view.dirty) event.preventDefault(); });

api('GET', '/api/state').then(adoptState).catch((error) => setStatus(error.message, 'error'));
refreshRunner().catch(() => renderLimits());
setInterval(() => refreshRunner().catch(() => {}), 3000);
