---
name: duxtea-task-plan
description: Write or revise a reviewable implementation plan for a DuxTea-Agent-Task-Manager task.
---

Read the task, its current plan and the relevant implementation. Describe the requested behavior, affected parts of the project, migration steps if necessary and how the result will be verified. Separate operator decisions from implementation details. Use a diagram when it clarifies a flow that would be harder to follow in prose.

Attach the plan with `set_plan`, using `path` for a file inside the project or `body` for inline Markdown. Check the version and status with `get_plan`. The operator approves the version on the board. If the scope changes, revise the plan and check approval for the new version before continuing.
