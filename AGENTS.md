# Distribution instructions

Keep this distribution usable on its own.

- Use ASD-STE100 Simplified Technical English (STE) for technical documentation. Give each step one instruction. Keep commands and interface labels exact. Check the writing rules and the dictionary before publication. [ASD-STE100 Issue 9](https://www.asd-ste100.org/assets/files/ASD-STE100_ISSUE9.pdf)
- Use synthetic data in examples and tests. Disable external connectors or run them in simulation.
- Keep production credentials and private imports outside this tree.
- Run hosted CI against this distribution on public runners. Keep private sources and home nodes outside that workflow.
- Run the standalone tests. Document which features work, which tests passed and which features still require implementation or verification.

## Place reusable code

Put reusable agent interfaces, work queues, routing, access checks, connectors and their tests in the harness. A deployment workspace supplies its own configuration, account bindings and specialized agents. For example, one connector can serve many installations, each with its own account and agent list.

Ship only a few optional example agents. Keep the core usable after a user removes all the examples. Test that users can add, customize and remove agents through documented configuration or extension interfaces without editing the core.

## Handle overlapping requests

Continue the current task when a new request arrives. Pause, cancel or replace it when the owner explicitly asks. If the requests conflict, ask about the affected step and continue independent work.

Assign an independent request to an available sub-agent. If the team is busy, use an existing issue or create a follow-up issue in the repository that owns the work. Record the result to deliver, acceptance check, responsible agent and any dependency. Link related issues when they share a dependency. Give the owner the issue link, active task and verification status.

## Select the next task

Honor the owner's priorities, issue priority, urgency, dependencies and active commitments. Among equally eligible issues, select the issue with the newest creation date. Adding a comment or editing an issue does not change its priority by recency.

When a session or thread closes, ask one multiple-choice question. Use the same check when the current task finishes or little ready work remains. Reserve the question for these decision points. Tell the owner they can choose more than one option.

- A. Continue a named feature that advances the main goal.
- B. Audit a specific set of Git worktrees or branches for cleanup.
- C. Reconcile GitHub issues that may be stale, duplicate or complete.
- D. Offer another useful task when the backlog supports it.

Use actual candidates and explain the tradeoffs. Recommend an option when evidence supports it. Queue or assign each selection. Continue approved work while the owner decides.

The assigned maintenance agent can handle ordinary Git and issue cleanup. Before removing a worktree or branch, check for local changes, unmerged commits, open pull requests and live deployments. Age is a reason to inspect an item. Work within the approved cleanup scope. Ask before deleting work whose ownership or use is unclear. Before closing an issue, link the verification evidence or the issue it duplicates.
