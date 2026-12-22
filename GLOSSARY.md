# AI Hub

One person's control room for running AI coding agents on their own systems' repos, in the office style.

## Language

**System**:
A product the hub works on, with its main and related repos, listed in the registry.
_Avoid_: Project, app

**Cycle**:
A fixed sequence of roles that turns one piece of work into a result, such as the Bug or Feature cycle.
_Avoid_: Workflow, pipeline

**Role**:
One step's responsibility inside a cycle, such as implementer, reviewer or qa.
_Avoid_: Job, stage

**Agent**:
One engine process filling one role for a single dispatch, shown as a character at that role's desk; the next round brings a fresh agent.
_Avoid_: Bot, worker, subagent

**Engine**:
The coding CLI an agent runs on, such as Claude Code or Codex.
_Avoid_: Provider, model

**Orchestrator**:
The agent started on demand for judgment calls the cycle order cannot settle, such as questions, conflicts and failed steps.
_Avoid_: God agent, Michael, manager

**Schedule**:
A system's own days, hours and picks during which its Bug cycle may start on its own.
_Avoid_: Cron, timer

**Office hours**:
The office-wide on/off and time window that every schedule sits inside; a system runs only when both are open.
_Avoid_: Global schedule, master schedule

**Runner**:
Where scheduled cycles execute: in the cloud, or locally on this PC when the cloud is off.
_Avoid_: Host, environment

**Agent limit**:
The most agents allowed to run at once, set for the whole office and, lower, for each system.
_Avoid_: Concurrency, slots

**Queue**:
A system's first-in, first-out line of work waiting for a free place under the agent limits.
_Avoid_: Backlog, waitlist

**Ask me**:
The single office inbox holding every agent question and approval waiting on the user.
_Avoid_: Approvals queue, notifications

**Handoff**:
The file a session writes about its own state just before it compacts, so the work survives the summary.
_Avoid_: Checkpoint, snapshot

## The office

**Office**:
The visual space showing every system and agent at once.
_Avoid_: Floor, dashboard

**Room**:
The part of the office belonging to one system.
_Avoid_: Zone, area

**Desk**:
The place in a room where the agent filling one role sits.
_Avoid_: Seat, station
