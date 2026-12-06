---
name: duxtea-agent-task-manager
description: Coordinate tasks and handoffs with the DuxTea-Agent-Task-Manager MCP server.
---

Read `get_board` for the active project, its workflow and your permissions. Use `my_tasks` or `next_task` to find work and `get_task` to read the current details. Create a task when the user's request has no matching task. Use `start_task` before editing and work in its returned Git worktree when one is provided.

For a substantial change, attach an implementation plan with `set_plan` and wait for the operator to approve that version. Record decisions and checks with `update_progress`. When work is verified, use `finish_task` to submit the result for review with the changed behavior, test results and any review link. Follow the server's lease instructions when resuming handed-off work.
