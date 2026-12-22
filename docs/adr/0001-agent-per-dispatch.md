# An agent lives for one dispatch; the desk is what persists

Unlike agent offices that keep each agent alive and feed it mail (Munder Difflin's inbox and Stop-hook loop), an agent here is one engine process for a single dispatch: it sits at its role's desk while it works, then leaves, and every fix round or re-dispatch brings a fresh agent to the same desk. We chose this because the hub's cycle rules already require a new agent per round with only pointers (spec, diff, findings, worktree) handed over, which keeps each agent's context small and its result reproducible; long-lived agents would carry stale context between rounds and need a mailbox and loop guard we otherwise do not need.

## Consequences

- Continuity between rounds lives in files (spec, diagnosis, findings, run state), never in an agent's memory.
- The office shows desks and rooms as the stable things; characters come and go.
- Steering a running agent is typing into its terminal while it waits; there is no inbox to drain.
