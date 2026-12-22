#!/usr/bin/env python3
import argparse
import collections
import datetime as dt
import json
import os
import pathlib
import re
import sys
import tempfile

HOME = pathlib.Path.home()
PROJECTS = HOME / ".claude" / "projects"
REPORT = HOME / ".ai-hub" / "reports" / "token-usage.md"
REPORT_TITLE = "# Token usage"

INPUT_WEIGHT = 1.0
CACHE_WRITE_5M_WEIGHT = 1.25
CACHE_WRITE_1H_WEIGHT = 2.0
CACHE_READ_WEIGHT = 0.1
OUTPUT_WEIGHT = 5.0
CHARS_PER_TOKEN = 4
MEDIA_BLOCK_TOKENS = 1500

BASE = "System prompt and tool schemas"
INSTRUCTIONS = "Instruction files (CLAUDE.md, AGENTS.md, rules)"
SKILL_LIST = "Skill list"
TOOL_LISTS = "Tool, MCP and agent lists"
SKILL_BODIES = "Skill bodies"
FILE_READS = "File reads"
SHELL = "Shell output"
SEARCH = "Search output"
WRITES = "File writes and edits"
EXTERNAL = "MCP and web tools"
OTHER_TOOLS = "Other tools"
SUBAGENTS = "Subagents"
USER = "User messages"
REPLIES = "Agent replies"
THINKING = "Agent thinking"
COMPACTION = "Compaction summaries"
INJECTED = "Reminders and injected context"

FIXES = {
    BASE: "Disable MCP servers and plugins you do not use in this repo.",
    INSTRUCTIONS: "Trim always-loaded files; move rarely needed rules into skills.",
    SKILL_LIST: "Deactivate unused skills and shorten long descriptions.",
    TOOL_LISTS: "Disconnect unused MCP connectors so their tool names stop loading.",
    SKILL_BODIES: "Shorten the largest SKILL.md; move detail into references loaded on demand.",
    FILE_READS: "Read line ranges and avoid re-reading the files listed.",
    SHELL: "Filter command output (quiet flags, tail, grep) before it enters context.",
    SEARCH: "Narrow searches with path, glob and head_limit.",
    WRITES: "Prefer small Edits over full-file Writes.",
    EXTERNAL: "Request narrower results from MCP and web tools.",
    OTHER_TOOLS: "Check whether these tool calls are needed.",
    SUBAGENTS: "Use fewer subagents, a cheaper model, and shorter reports.",
    USER: "Avoid pasting large logs; point to the file instead.",
    REPLIES: "Keep the concise output style; ask for detail only when needed.",
    THINKING: "Lower effort for routine tasks.",
    COMPACTION: "Start a fresh session between unrelated tasks.",
    INJECTED: "Review hooks that add context on every turn.",
}

ATTACHMENT_FIELDS = {
    "skill_listing": (SKILL_LIST, "content"),
    "deferred_tools_delta": (TOOL_LISTS, "addedLines"),
    "mcp_instructions_delta": (TOOL_LISTS, "addedBlocks"),
    "agent_listing_delta": (TOOL_LISTS, "addedLines"),
    "invoked_skills": (SKILL_BODIES, "skills"),
    "instructions": (INSTRUCTIONS, "files"),
}
READ_TOOLS = {"Read"}
WRITE_TOOLS = {"Write", "Edit", "NotebookEdit"}
SHELL_TOOLS = {"Bash", "PowerShell"}
SEARCH_TOOLS = {"Grep", "Glob"}
AGENT_TOOLS = {"Agent", "Task"}
WEB_TOOLS = {"WebFetch", "WebSearch"}
PHASES = ("Planning", "Build", "Verify")


def estimate_tokens(value):
    if value is None:
        return 0
    if isinstance(value, str):
        return len(value) / CHARS_PER_TOKEN
    if isinstance(value, list):
        return sum(estimate_block(item) for item in value)
    if isinstance(value, dict):
        return estimate_block(value)
    return len(str(value)) / CHARS_PER_TOKEN


def estimate_block(block):
    if isinstance(block, str):
        return len(block) / CHARS_PER_TOKEN
    if not isinstance(block, dict):
        return len(str(block)) / CHARS_PER_TOKEN
    if block.get("type") in ("image", "document"):
        return MEDIA_BLOCK_TOKENS
    if "text" in block:
        return estimate_tokens(block["text"])
    if "content" in block:
        return estimate_tokens(block["content"])
    return len(json.dumps(block, ensure_ascii=False)) / CHARS_PER_TOKEN


def tool_category(name):
    if name in READ_TOOLS:
        return FILE_READS
    if name in WRITE_TOOLS:
        return WRITES
    if name in SHELL_TOOLS:
        return SHELL
    if name in SEARCH_TOOLS:
        return SEARCH
    if name in AGENT_TOOLS:
        return SUBAGENTS
    if name == "Skill":
        return SKILL_BODIES
    if name == "ToolSearch":
        return TOOL_LISTS
    if name.startswith("mcp__") or name in WEB_TOOLS:
        return EXTERNAL
    return OTHER_TOOLS


def tool_detail(name, tool_input):
    tool_input = tool_input if isinstance(tool_input, dict) else {}
    if name in READ_TOOLS or name in WRITE_TOOLS:
        return str(tool_input.get("file_path") or tool_input.get("notebook_path") or name)
    if name in SHELL_TOOLS:
        for segment in re.split(r"&&|\|\||;|\n", str(tool_input.get("command", ""))):
            words = segment.split()
            if not words or words[0].lower() in ("cd", "set-location") or words[0].startswith("$") or "=" in words[0]:
                continue
            return words[0].strip("&\"'()") or name
        return name
    if name == "Skill":
        return str(tool_input.get("skill", name))
    if name in AGENT_TOOLS:
        return str(tool_input.get("subagent_type", "general-purpose"))
    return name


def parse_time(value):
    if not value:
        return None
    try:
        return dt.datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone()
    except ValueError:
        return None


def read_records(path):
    records = []
    with path.open(encoding="utf-8", errors="replace") as handle:
        for line in handle:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if isinstance(record, dict):
                records.append(record)
    return records


def session_id_of(path):
    parts = path.parts
    if "subagents" in parts:
        return parts[parts.index("subagents") - 1]
    return path.stem


def agent_type_of(path):
    meta = path.with_name(path.name[: -len(".jsonl")] + ".meta.json")
    try:
        return json.loads(meta.read_text(encoding="utf-8")).get("agentType") or "agent"
    except (OSError, ValueError):
        return "agent"


def is_real_user_message(record, content):
    if record.get("isMeta") or record.get("isCompactSummary") or record.get("isSidechain"):
        return False
    if record.get("isVisibleInTranscriptOnly") or record.get("toolUseResult") is not None:
        return False
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
            return False
        text = " ".join(b.get("text", "") for b in content if isinstance(b, dict))
    else:
        return False
    stripped = text.lstrip()
    if not stripped:
        return False
    return not stripped.startswith(("<local-command", "<task-notification", "<system-reminder"))


class Tally:
    def __init__(self):
        self.raw = 0
        self.weighted = 0.0
        self.categories = collections.Counter()
        self.details = collections.defaultdict(collections.Counter)
        self.read_counts = collections.Counter()
        self.tool_counts = collections.Counter()


class Session:
    def __init__(self, session_id):
        self.id = session_id
        self.title = ""
        self.repo = ""
        self.edit_times = []
        self.events = []
        self.first_context = None
        self.calls = 0


def charge(tally, category, detail, amount):
    tally.categories[category] += amount
    if detail:
        tally.details[category][detail] += amount


def analyze_thread(path, session, tally, start, end):
    is_subagent = "subagents" in path.parts
    agent_type = agent_type_of(path) if is_subagent else None
    records = read_records(path)
    message_groups = collections.defaultdict(list)
    for record in records:
        if record.get("type") == "assistant":
            message = record.get("message") or {}
            if message.get("id"):
                message_groups[message["id"]].append(record)

    live = collections.Counter()
    tools = {}
    seen = set()
    started = False

    def in_range(when):
        return when is not None and (start is None or start <= when) and (end is None or when < end)

    def add_live(category, detail, size):
        if size > 0:
            live[(category, detail)] += size

    for record in records:
        kind = record.get("type")
        when = parse_time(record.get("timestamp"))
        if kind == "ai-title" and not is_subagent:
            session.title = record.get("aiTitle") or session.title
        if record.get("cwd") and not session.repo and not is_subagent:
            session.repo = pathlib.PurePath(record["cwd"]).name
        if kind == "system" and record.get("subtype") == "compact_boundary":
            live.clear()
        elif kind == "attachment" and record.get("rendered"):
            attachment = record.get("attachment") or {}
            mapped = ATTACHMENT_FIELDS.get(attachment.get("type"))
            if mapped:
                category, field = mapped
                if category == INSTRUCTIONS and isinstance(attachment.get(field), list):
                    for item in attachment[field]:
                        if isinstance(item, dict):
                            name = item.get("path") or item.get("filePath") or item.get("displayPath") or "instructions"
                            add_live(category, str(name), estimate_tokens(item.get("content")))
                else:
                    add_live(category, attachment.get("type"), estimate_tokens(attachment.get(field)))
            else:
                add_live(INJECTED, attachment.get("type"), estimate_tokens(record.get("rendered") if isinstance(record.get("rendered"), str) else attachment))
        elif kind == "user":
            message = record.get("message") or {}
            content = message.get("content")
            if is_real_user_message(record, content) and in_range(when):
                session.events.append((when, "user", 1, 0))
            if record.get("isCompactSummary"):
                add_live(COMPACTION, "summary", estimate_tokens(content))
            elif record.get("isMeta"):
                source = tools.get(record.get("sourceToolUseID"))
                if source and source[0] == "Skill":
                    add_live(SKILL_BODIES, source[1], estimate_tokens(content))
                else:
                    add_live(INJECTED, "meta", estimate_tokens(content))
            elif isinstance(content, list):
                for block in content:
                    if isinstance(block, dict) and block.get("type") == "tool_result":
                        name, detail = tools.get(block.get("tool_use_id"), ("Other", "unknown"))
                        add_live(tool_category(name), detail, estimate_tokens(block.get("content")))
                    else:
                        add_live(USER, "messages", estimate_block(block))
            else:
                add_live(USER, "messages", estimate_tokens(content))
        elif kind == "assistant":
            message = record.get("message") or {}
            message_id = message.get("id")
            if not message_id or message_id in seen:
                continue
            seen.add(message_id)
            group = message_groups[message_id]
            usage = max(
                ((r.get("message") or {}).get("usage") or {} for r in group),
                key=lambda u: u.get("output_tokens") or 0,
            )
            blocks = []
            for item in group:
                content = (item.get("message") or {}).get("content")
                if isinstance(content, list):
                    blocks.extend(b for b in content if isinstance(b, dict))
            counted = in_range(when) and message.get("model") != "<synthetic>" and bool(usage)
            if counted:
                charge_call(tally, session, live, usage, blocks, when, is_subagent, agent_type)
                if is_subagent and not started:
                    started = True
                    session.events.append((when, "subagent", 1, 0))
            for block in blocks:
                block_type = block.get("type")
                if block_type == "text":
                    add_live(REPLIES, "replies", estimate_tokens(block.get("text")))
                elif block_type == "tool_use":
                    name = block.get("name", "Other")
                    detail = tool_detail(name, block.get("input"))
                    tools[block.get("id")] = (name, detail)
                    add_live(tool_category(name), detail, estimate_tokens(json.dumps(block.get("input"), ensure_ascii=False)))
                    if name in WRITE_TOOLS and when:
                        session.edit_times.append(when)
                    if counted:
                        bucket = "read" if name in READ_TOOLS else "write" if name in WRITE_TOOLS else "other"
                        session.events.append((when, bucket, 1, 0))
                        tally.tool_counts[name] += 1
                        if name in READ_TOOLS and not is_subagent:
                            tally.read_counts[detail] += 1


def charge_call(tally, session, live, usage, blocks, when, is_subagent, agent_type):
    input_tokens = usage.get("input_tokens") or 0
    cache_read = usage.get("cache_read_input_tokens") or 0
    cache_write = usage.get("cache_creation_input_tokens") or 0
    output_tokens = usage.get("output_tokens") or 0
    split = usage.get("cache_creation") if isinstance(usage.get("cache_creation"), dict) else {}
    write_1h = split.get("ephemeral_1h_input_tokens") or 0
    write_5m = split.get("ephemeral_5m_input_tokens") or max(cache_write - write_1h, 0)
    context = input_tokens + cache_read + cache_write
    weighted_input = (
        input_tokens * INPUT_WEIGHT
        + write_5m * CACHE_WRITE_5M_WEIGHT
        + write_1h * CACHE_WRITE_1H_WEIGHT
        + cache_read * CACHE_READ_WEIGHT
    )
    weighted_output = output_tokens * OUTPUT_WEIGHT
    weighted = weighted_input + weighted_output
    raw = context + output_tokens
    tally.raw += raw
    tally.weighted += weighted
    session.calls += 1
    session.events.append((when, "tokens", raw, weighted))
    if is_subagent:
        charge(tally, SUBAGENTS, agent_type, weighted)
        return
    if session.first_context is None:
        session.first_context = context
    live_total = sum(live.values())
    denominator = max(context, live_total) or 1
    for (category, detail), size in live.items():
        charge(tally, category, detail, weighted_input * size / denominator)
    charge(tally, BASE, None, weighted_input * max(denominator - live_total, 0) / denominator)
    output_sizes = collections.Counter()
    for block in blocks:
        block_type = block.get("type")
        if block_type == "text":
            output_sizes[(REPLIES, "replies")] += estimate_tokens(block.get("text"))
        elif block_type == "thinking":
            output_sizes[(THINKING, "thinking")] += max(estimate_tokens(block.get("thinking")), 1)
        elif block_type == "tool_use":
            name = block.get("name", "Other")
            output_sizes[(tool_category(name), tool_detail(name, block.get("input")))] += estimate_tokens(json.dumps(block.get("input"), ensure_ascii=False))
    total_size = sum(output_sizes.values())
    if total_size:
        for (category, detail), size in output_sizes.items():
            charge(tally, category, detail, weighted_output * size / total_size)
    else:
        charge(tally, REPLIES, "replies", weighted_output)


def phase_of(when, first_edit, last_edit):
    if first_edit is None or when < first_edit:
        return "Planning"
    if when <= last_edit:
        return "Build"
    return "Verify"


def phase_rows(session):
    first_edit = min(session.edit_times) if session.edit_times else None
    last_edit = max(session.edit_times) if session.edit_times else None
    rows = {phase: collections.Counter() for phase in PHASES}
    for when, kind, amount, weighted in session.events:
        row = rows[phase_of(when, first_edit, last_edit)]
        row[kind] += amount
        if kind == "tokens":
            row["weighted"] += weighted
    return rows


def fmt(value):
    value = float(value)
    if value >= 1_000_000:
        return f"{value / 1_000_000:.1f}M"
    if value >= 1_000:
        return f"{value / 1_000:.0f}k"
    return f"{value:.0f}"


def cell(text):
    return re.sub(r"\s+", " ", str(text)).replace("|", "/").strip()


def short_path(detail):
    parts = re.split(r"[\\/]", detail)
    return "/".join(parts[-2:]) if len(parts) > 2 else detail


def evidence_for(category, tally):
    if category == FILE_READS:
        repeated = [(f, n) for f, n in tally.read_counts.most_common(3) if n > 1]
        if repeated:
            return "re-read: " + ", ".join(f"{short_path(f)} x{n}" for f, n in repeated)
    details = tally.details.get(category)
    if not details:
        return "context not matched to a logged item, mostly system prompt and tool schemas"
    top = details.most_common(3)
    return ", ".join(f"{short_path(str(name))} ~{fmt(amount)}" for name, amount in top)


def ranked_findings(tally, limit):
    total = sum(tally.categories.values()) or 1
    findings = []
    for category, amount in tally.categories.most_common(limit):
        findings.append(
            {
                "category": category,
                "tokens": amount,
                "share": amount / total * 100,
                "evidence": evidence_for(category, tally),
                "fix": FIXES.get(category, ""),
            }
        )
    return findings


def select_files(args):
    files = [p for p in PROJECTS.rglob("*.jsonl") if p.parent.name == "subagents" or p.parent.parent == PROJECTS]
    now = dt.datetime.now().astimezone()
    if args.session:
        target = args.session
        if target == "current":
            target = os.environ.get("CLAUDE_CODE_SESSION_ID") or os.environ.get("CLAUDE_SESSION_ID")
        if not target:
            encoded = re.sub(r"[^A-Za-z0-9]", "-", str(pathlib.Path.cwd()))
            candidates = [p for p in files if p.parent.parent == PROJECTS and p.parent.name.lower() == encoded.lower()]
            if not candidates:
                sys.exit(f"No transcripts found for {pathlib.Path.cwd()}")
            target = max(candidates, key=lambda p: p.stat().st_mtime).stem
        chosen = [p for p in files if session_id_of(p).startswith(target)]
        if not chosen:
            sys.exit(f"No session matches {target}")
        return chosen, None, None, f"session {target[:8]}"
    if args.days:
        day = now.replace(hour=0, minute=0, second=0, microsecond=0)
        start = day - dt.timedelta(days=args.days - 1)
        end = day + dt.timedelta(days=1)
        label = f"last {args.days} days"
    else:
        name = args.date or "today"
        if name == "today":
            day = now.date()
        elif name == "yesterday":
            day = now.date() - dt.timedelta(days=1)
        else:
            try:
                day = dt.date.fromisoformat(name)
            except ValueError:
                sys.exit("--date must be today, yesterday or YYYY-MM-DD")
        start = dt.datetime.combine(day, dt.time.min).astimezone()
        end = start + dt.timedelta(days=1)
        label = day.isoformat()
    return [p for p in files if p.stat().st_mtime >= start.timestamp()], start, end, label


def build_section(label, tally, sessions, findings, stamp):
    lines = [
        f"## {stamp} ({label})",
        "",
        f"Sessions: {len(sessions)}. Total tokens: {fmt(tally.raw)}. Weighted tokens: {fmt(tally.weighted)}.",
        "",
        "Weighted tokens reflect relative cost: input x1, cache write x1.25 or x2, cache read x0.1, output x5. Session and phase totals come from recorded usage. Consumer shares are estimated.",
        "",
        "### Top consumers (estimated)",
        "",
        "| # | Consumer | Weighted tokens | % | Evidence | Fix |",
        "|---|---|---|---|---|---|",
    ]
    for index, item in enumerate(findings, 1):
        lines.append(
            f"| {index} | {cell(item['category'])} | {fmt(item['tokens'])} | {item['share']:.1f}% | {cell(item['evidence'])} | {cell(item['fix'])} |"
        )
    lines += [
        "",
        "### Sessions by phase",
        "",
        "| Session | Repo | Phase | User msgs | Read | Write | Other tools | Subagents | API calls | Tokens | Weighted |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    ordered = sorted(sessions, key=lambda s: sum(e[3] for e in s.events), reverse=True)
    for session in ordered:
        name = f"{cell(session.title)[:40] or 'untitled'} ({session.id[:8]})"
        api_calls = collections.Counter()
        first_edit = min(session.edit_times) if session.edit_times else None
        last_edit = max(session.edit_times) if session.edit_times else None
        for when, kind, _, _ in session.events:
            if kind == "tokens":
                api_calls[phase_of(when, first_edit, last_edit)] += 1
        for phase, row in phase_rows(session).items():
            if not api_calls[phase] and not row["user"]:
                continue
            lines.append(
                f"| {name} | {cell(session.repo)} | {phase} | {row['user']} | {row['read']} | {row['write']} | {row['other']} | {row['subagent']} | {api_calls[phase]} | {fmt(row['tokens'])} | {fmt(row['weighted'])} |"
            )
    return "\n".join(lines) + "\n"


def prepend_section(section):
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    existing = REPORT.read_text(encoding="utf-8") if REPORT.exists() else ""
    body = existing[len(REPORT_TITLE):].lstrip("\n") if existing.startswith(REPORT_TITLE) else existing
    combined = f"{REPORT_TITLE}\n\n{section}" + (f"\n{body}" if body else "")
    descriptor, temp_name = tempfile.mkstemp(dir=REPORT.parent, suffix=".tmp")
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(combined)
        os.replace(temp_name, REPORT)
    except BaseException:
        if os.path.exists(temp_name):
            os.unlink(temp_name)
        raise


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--session", help="session id, id prefix, or current")
    scope.add_argument("--date", help="today, yesterday or YYYY-MM-DD")
    scope.add_argument("--days", type=int, help="last N days including today")
    parser.add_argument("--top", type=int, default=10)
    args = parser.parse_args()

    files, start, end, label = select_files(args)
    tally = Tally()
    sessions = {}
    for path in sorted(files, key=lambda p: "subagents" in p.parts):
        session_id = session_id_of(path)
        session = sessions.setdefault(session_id, Session(session_id))
        analyze_thread(path, session, tally, start, end)
    active = [s for s in sessions.values() if s.calls]
    if not active:
        sys.exit(f"No API calls found for {label}")

    findings = ranked_findings(tally, max(5, min(args.top, 10)))
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
    prepend_section(build_section(label, tally, active, findings, stamp))

    startup = sorted(s.first_context for s in active if s.first_context)
    print(f"Scope: {label}. Sessions: {len(active)}. API calls: {sum(s.calls for s in active)}.")
    print(f"Total tokens: {fmt(tally.raw)}. Weighted tokens: {fmt(tally.weighted)}.")
    if startup:
        print(f"Median context at first call: {fmt(startup[len(startup) // 2])}.")
    print(f"Report: {REPORT}")
    print()
    for index, item in enumerate(findings, 1):
        print(f"{index}. {item['category']}: {fmt(item['tokens'])} ({item['share']:.1f}%, estimated)")
        print(f"   Evidence: {item['evidence']}")
        print(f"   Fix: {item['fix']}")


if __name__ == "__main__":
    main()
