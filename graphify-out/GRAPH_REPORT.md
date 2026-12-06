# Graph Report - DuxTea-Agent-Task-Manager  (2026-12-05)

## Corpus Check
- 111 files · ~87,822 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: (none) 2, .lock 1, .css 1)

## Summary
- 1098 nodes · 3262 edges · 56 communities (51 shown, 5 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 145 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `4a666e68`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- ProjectStore
- worker.ts
- server.ts
- planfile.ts
- Đặc tả bàn giao và tiếp tục task
- loadBoard
- motion.ts
- SettingsDrawer.tsx
- board.ts
- main.ts
- handoffs.ts
- App.tsx
- Board.tsx
- test-handoff-browser.ts
- ref_node_fs
- test-code-mode-browser.ts
- loadBoard
- createApp
- package.json
- dependencies
- db.ts
- TaskManagerDB
- CodeMode
- DESIGN.md — Neo-Brutalist Studio Workbench
- solid-js
- scripts
- Bong bóng hoạt động và cấu hình MCP
- demo-agents.ts
- compilerOptions
- drafts.ts
- CodeModeError
- git-push.ts
- assets.ts
- service.ts
- main.tsx
- embed-assets.ts
- Đặc tả Code Mode cho DuxTea
- CodeModeSettings.tsx
- routes.ts
- wasm.d.ts
- test-code-mode-bin.ts
- ticketexport.ts
- store.ts
- guides.d.ts
- Header.tsx
- types.ts
- search.ts
- skill.ts
- product-upgrade.test.ts
- theme.ts
- package.json
- seed-demo.ts
- Event
- .loadBoard
- @jitl/quickjs-wasmfile-release-sync

## God Nodes (most connected - your core abstractions)
1. `ProjectStore` - 85 edges
2. `TaskManagerDB` - 63 edges
3. `Task` - 53 edges
4. `createApp()` - 48 edges
5. `createMcpServer()` - 37 edges
6. `TaskDrawer()` - 36 edges
7. `HandoffError` - 32 edges
8. `saveAndReload()` - 32 edges
9. `loadBoard()` - 31 edges
10. `CodeMode` - 30 edges

## Surprising Connections (you probably didn't know these)
- `3. Phạm vi chức năng` --references--> `start()`  [INFERRED]
  docs/code-mode-spec.md → scripts/dev.ts
- `2. Kiến trúc` --references--> `ProjectStore`  [INFERRED]
  docs/code-mode-spec.md → src/store/store.ts
- `Viết script và duyệt đề xuất` --references--> `start()`  [INFERRED]
  docs/code-mode.md → scripts/dev.ts
- `4. Mô hình trạng thái` --references--> `legacy()`  [INFERRED]
  docs/task-handoff-spec.md → scripts/test-code-mode-browser.ts
- `Khởi tạo, quyền và chuyển trạng thái` --references--> `legacy()`  [INFERRED]
  docs/task-handoff-spec.md → scripts/test-code-mode-browser.ts

## Import Cycles
- 2-file cycle: `src/store/plans.ts -> src/store/store.ts -> src/store/plans.ts`
- 3-file cycle: `src/store/planfile.ts -> src/store/store.ts -> src/store/plans.ts -> src/store/planfile.ts`

## Communities (56 total, 5 thin omitted)

### Community 0 - "ProjectStore"
Cohesion: 0.10
Nodes (11): 3. Phạm vi chức năng, Ví dụ đọc, finishAgentTask(), createMcpServer(), Task, checkDue(), checkLink(), checkPriority() (+3 more)

### Community 1 - "worker.ts"
Cohesion: 0.25
Nodes (12): encode(), FrameBuffer, RunError, RunErrorCode, RUNNER_LIMITS, CapabilityBroker, runCode(), execute() (+4 more)

### Community 2 - "server.ts"
Cohesion: 0.07
Nodes (55): zod, ids, Reply, checkDiagram(), DIAGRAM_TYPES, validateDiagrams(), assertNoOpenSubtasks(), Finish (+47 more)

### Community 3 - "planfile.ts"
Cohesion: 0.18
Nodes (26): PLAN_APPROVED, PLAN_STATUSES, PLAN_STORAGE_FILES, bundlePlan(), isHTMLFile(), isInside(), MAX_PLAN, mdPlan() (+18 more)

### Community 4 - "Đặc tả bàn giao và tiếp tục task"
Cohesion: 0.10
Nodes (20): 1. Mục tiêu, 2. Vai trò và hành trình, 3. Yêu cầu nghiệp vụ, 4. Mô hình trạng thái, 5. Hợp đồng dữ liệu và API, 6. Thiết kế giao diện, 7. Ma trận test, 8. Điều kiện nghiệm thu (+12 more)

### Community 5 - "loadBoard"
Cohesion: 0.12
Nodes (26): ActivityBubble(), close(), showTask(), toggle(), AUTO_ICON, Avatar(), GLYPH, iconOf() (+18 more)

### Community 6 - "motion.ts"
Cohesion: 0.09
Nodes (30): actionRank(), activeFlights, actorColor(), [actorPing, setActorPing], animateCheckPop(), animatePanelIn(), BoardDiff, BoardFlipSnapshot (+22 more)

### Community 7 - "SettingsDrawer.tsx"
Cohesion: 0.07
Nodes (33): ACCENTS, onDropColumn(), submitQuick(), PlansViewer(), approvePlan(), savePlanEdit(), submitPassageComment(), GLYPH_KEYS (+25 more)

### Community 8 - "board.ts"
Cohesion: 0.08
Nodes (32): commitRename(), ProjectsSidebar(), commitRename(), handleAdd(), addProject(), [boardState, setBoardState], bootApp(), currentProjectId() (+24 more)

### Community 9 - "main.ts"
Cohesion: 0.18
Nodes (21): envOr(), inheritLegacyEnv(), loadEnvFile(), AddrParts, CliSettings, configDir(), currentProjectInfo(), currentUser() (+13 more)

### Community 10 - "handoffs.ts"
Cohesion: 0.13
Nodes (20): HandoffGit, HandoffHistory, HandoffLease, HandoffRequest, HandoffResult, HandoffSnapshot, HandoffSummary, digest() (+12 more)

### Community 11 - "App.tsx"
Cohesion: 0.12
Nodes (21): App(), DiagramModal(), closeDialog(), DialogKind, DialogModal(), dialogOpen(), [dialogReq, setDialogReq], DialogRequest (+13 more)

### Community 12 - "Board.tsx"
Cohesion: 0.11
Nodes (33): canMergeTask(), Board(), columnTasks(), sortTasks(), TaskDrawer(), addCheck(), addLabel(), addSubtask() (+25 more)

### Community 13 - "test-handoff-browser.ts"
Cohesion: 0.15
Nodes (10): app, db, draft, normal, remote, repo, server, store (+2 more)

### Community 14 - "ref_node_fs"
Cohesion: 0.17
Nodes (5): ROOT, tempDirs, git(), initTempGitRepo(), tempDirs

### Community 15 - "test-code-mode-browser.ts"
Cohesion: 0.10
Nodes (16): playwright-core@^1.65.2, playwright-core, db, app, db, demo, other, server (+8 more)

### Community 16 - "loadBoard"
Cohesion: 0.16
Nodes (18): BasePushPreview, HandoffState, TaskWorktreeStatus, openConfirm(), SyncBaseButton(), sync(), Action, actions (+10 more)

### Community 17 - "createApp"
Cohesion: 0.19
Nodes (7): handleMcpRequest(), legacyMcpProject(), createApp(), operationError(), readJsonBody(), extractHost(), localOnly()

### Community 18 - "package.json"
Cohesion: 0.18
Nodes (11): devDependencies, @types/bun@^1.4.5, @types/dompurify@^3.2.0, typescript@^7.0.2, vite@^8.4.1, vite-plugin-solid@^2.11.17, @types/bun, @types/dompurify (+3 more)

### Community 19 - "dependencies"
Cohesion: 0.13
Nodes (15): dependencies, gsap@^3.15.1, hono@^4.13.23, mermaid@^12.4.1, @modelcontextprotocol/sdk@^1.32.2, quickjs-emscripten-core@^0.32.0, solid-js@^1.9.5, yaml@^2.9.1 (+7 more)

### Community 20 - "db.ts"
Cohesion: 0.14
Nodes (15): closedColumn(), defaultColumns(), defaultLabels(), defaultPerms(), pendingMergeColumn(), Settings, NotifyFn, ReconcileHook (+7 more)

### Community 21 - "TaskManagerDB"
Cohesion: 0.16
Nodes (6): TaskManagerDB, withApi(), db, [filename, id, candidate, marker, gate, operation], fixture(), withTempDb()

### Community 22 - "CodeMode"
Cohesion: 0.24
Nodes (3): mountCodeMode(), CodeMode, slot

### Community 23 - "DESIGN.md — Neo-Brutalist Studio Workbench"
Cohesion: 0.40
Nodes (4): Browser Surface & GSAP Motion Budget, DESIGN.md — Neo-Brutalist Studio Workbench, Structural Rules, Visual Direction

### Community 24 - "solid-js"
Cohesion: 0.16
Nodes (14): solid-js, Anchor, Comment, CommentBubble(), sendReply(), MarkdownView(), PLAN_COLOR, attachExpandButton() (+6 more)

### Community 25 - "scripts"
Cohesion: 0.15
Nodes (13): scripts, build:bin, build:web, demo:agents, dev, dev:server, dev:web, seed:demo (+5 more)

### Community 26 - "Bong bóng hoạt động và cấu hình MCP"
Cohesion: 0.40
Nodes (4): Bong bóng hoạt động và cấu hình MCP, Kiểm thử nghiệm thu, Quy tắc chưa đọc, Trải nghiệm

### Community 27 - "demo-agents.ts"
Cohesion: 0.17
Nodes (7): BASE, callMcp(), log(), startedAt, tDoing1, tTodo1, ProjectSummary

### Community 28 - "compilerOptions"
Cohesion: 0.17
Nodes (11): compilerOptions, jsx, jsxImportSource, module, moduleResolution, noEmit, skipLibCheck, strict (+3 more)

### Community 29 - "drafts.ts"
Cohesion: 0.12
Nodes (15): 4. Hợp đồng API, checkText, description, DraftOperation, Drafts, draftSchemas, expired(), key (+7 more)

### Community 30 - "CodeModeError"
Cohesion: 0.18
Nodes (11): CodeModeError, parse(), invalid(), prepare(), lifecycleError(), idSchema, pageFields, readCapabilities (+3 more)

### Community 31 - "git-push.ts"
Cohesion: 0.42
Nodes (8): git(), gitDirectory(), GitPushError, inspect(), key, previewBasePush(), pushBaseBranch(), pushing

### Community 32 - "assets.ts"
Cohesion: 0.36
Nodes (6): buildAssetResponse(), cacheControlFor(), MIME_MAP, normalizeAssetPath(), readDiskAsset(), serveStaticAsset()

### Community 33 - "service.ts"
Cohesion: 0.21
Nodes (9): bearer(), digest(), secret(), Lifecycle, Active, RunInput, RunRow, Scope (+1 more)

### Community 34 - "main.tsx"
Cohesion: 0.25
Nodes (5): @fontsource/jetbrains-mono@^5.3.0, @fontsource/space-grotesk@^5.3.0, @fontsource/jetbrains-mono, @fontsource/space-grotesk, root

### Community 35 - "embed-assets.ts"
Cohesion: 0.25
Nodes (7): DIST_DIR, entries, lines, MIME_MAP, OUT_FILE, ROOT, walk()

### Community 36 - "Đặc tả Code Mode cho DuxTea"
Cohesion: 0.06
Nodes (28): Bật thử trên một project, Chuyển đổi và quay lại, Code Mode cho DuxTea, 1. Mục tiêu, 2. Kiến trúc, 5. Xác thực, sandbox và hạn mức, 6. Xem trước và áp dụng thay đổi, 7. Giao diện và chuyển đổi (+20 more)

### Community 37 - "CodeModeSettings.tsx"
Cohesion: 0.16
Nodes (12): CodeModeSettings(), refresh(), request(), Configuration, Credential, date(), decisionIds, labels (+4 more)

### Community 38 - "routes.ts"
Cohesion: 0.18
Nodes (10): lifecycleSchema, body(), catalogSchema, credentialSchema, failure(), mcpResult(), origin(), settingsSchema (+2 more)

### Community 41 - "test-code-mode-bin.ts"
Cohesion: 0.29
Nodes (5): binary, child, config, deadline, reader

### Community 42 - "ticketexport.ts"
Cohesion: 0.14
Nodes (21): TICKET_STORAGE_FILES, exportTicketsSafe(), isGeneratedTicket(), projectDir(), renderTickets(), syncTicketFiles(), fileText(), fileTime() (+13 more)

### Community 43 - "store.ts"
Cohesion: 0.20
Nodes (21): approvedTaskColumn(), closedColumnIn(), colRole(), DATE_RE, doneColumn(), finishedSet(), NAME_RE, needsTaskMerge() (+13 more)

### Community 45 - "Header.tsx"
Cohesion: 0.14
Nodes (12): openPrompt(), Header(), addNewTask(), withFilterFlip(), openSettings(), openPlan(), openTask(), setHash() (+4 more)

### Community 46 - "types.ts"
Cohesion: 0.16
Nodes (17): AppOptions, coordinatorHandoff, handoffRequest, OpFn, ops, CommentInput, Label, MoveInput (+9 more)

### Community 47 - "search.ts"
Cohesion: 0.20
Nodes (11): anyMatch(), makeSnippet(), ParsedQuery, parseSearchQuery(), rankSearch(), SearchProjectData, Column, Member (+3 more)

### Community 48 - "skill.ts"
Cohesion: 0.19
Nodes (10): checkScheme(), EXTRAS, fetchAllSkills(), fetchSkill(), isLoopbackHost(), MAX_SKILL_SIZE, SkillFile, TASK_MANAGER_SKILL_FILE (+2 more)

### Community 49 - "product-upgrade.test.ts"
Cohesion: 0.29
Nodes (9): DATABASE_FILE, LEGACY_BRAND, LEGACY_DATA_DIR, LEGACY_PROJECT_ID, PRODUCT_NAME, PRODUCT_SLUG, PROJECT_DATA_DIR, checkpoints (+1 more)

### Community 50 - "theme.ts"
Cohesion: 0.24
Nodes (10): readStoredMotion(), readPreference(), [accentColor, setAccentColor], applyAppearance(), readAccent(), readTheme(), setAccent(), setTheme() (+2 more)

### Community 51 - "package.json"
Cohesion: 0.18
Nodes (10): dompurify@^3.5.1, highlight.js@^11.12.0, marked@^18.4.0, name, private, type, version, dompurify (+2 more)

### Community 52 - "seed-demo.ts"
Cohesion: 0.18
Nodes (7): args, db, me, repoDir, reset, VI_COLUMNS, Check

### Community 53 - "Event"
Cohesion: 0.28
Nodes (4): encoder, SSEHub, SSEMsg, Event

## Knowledge Gaps
- **5 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ProjectStore` connect `ProjectStore` to `server.ts`, `Đặc tả Code Mode cho DuxTea`, `handoffs.ts`, `store.ts`, `types.ts`, `createApp`, `db.ts`, `TaskManagerDB`, `CodeMode`, `.loadBoard`, `Event`, `drafts.ts`, `CodeModeError`?**
  _High betweenness centrality (0.080) - this node is a cross-community bridge._
- **Are the 20 inferred relationships involving `createApp()` (e.g. with `.settings()` and `localOnly()`) actually correct?**
  _`createApp()` has 20 INFERRED edges - model-reasoned connections that need verification._
- **Should `ProjectStore` be split into smaller, more focused modules?**
  _Cohesion score 0.09820031298904539 - nodes in this community are weakly interconnected._
- **Why does `Task` connect `ProjectStore` to `server.ts`, `planfile.ts`, `motion.ts`, `board.ts`, `handoffs.ts`, `store.ts`, `ticketexport.ts`, `Board.tsx`, `types.ts`, `search.ts`, `loadBoard`, `db.ts`, `solid-js`, `demo-agents.ts`, `drafts.ts`, `CodeModeError`?**
  _High betweenness centrality (0.077) - this node is a cross-community bridge._
- **Are the 15 inferred relationships involving `createMcpServer()` (e.g. with `.addComment()` and `.createTask()`) actually correct?**
  _`createMcpServer()` has 15 INFERRED edges - model-reasoned connections that need verification._
- **Should `server.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06912442396313365 - nodes in this community are weakly interconnected._
- **Why does `TaskManagerDB` connect `TaskManagerDB` to `ProjectStore`, `server.ts`, `planfile.ts`, `main.ts`, `test-handoff-browser.ts`, `ref_node_fs`, `test-code-mode-browser.ts`, `createApp`, `db.ts`, `CodeMode`, `drafts.ts`, `service.ts`, `ticketexport.ts`, `store.ts`, `types.ts`, `search.ts`, `product-upgrade.test.ts`, `seed-demo.ts`, `Event`, `.loadBoard`?**
  _High betweenness centrality (0.072) - this node is a cross-community bridge._