# Graph Report - agent-kanban-bun  (2026-12-05)

## Corpus Check
- 95 files · ~79,851 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 4 file(s) not represented in the graph (top: (none) 2, .lock 1, .css 1)

## Summary
- 993 nodes · 2892 edges · 39 communities (36 shown, 3 thin omitted)
- Extraction: 96% EXTRACTED · 4% INFERRED · 0% AMBIGUOUS · INFERRED: 114 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `6e7be12d`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- ProjectStore
- service.ts
- server.ts
- planfile.ts
- Đặc tả bàn giao và tiếp tục task
- SettingsDrawer.tsx
- motion.ts
- TaskDrawer
- board.ts
- main.ts
- README.md
- App.tsx
- Board.tsx
- test-handoff-browser.ts
- ref_node_fs
- store.ts
- loadBoard
- app.ts
- package.json
- dependencies
- db.ts
- KanbanDB
- Header.tsx
- DESIGN.md — Neo-Brutalist Studio Workbench
- solid-js
- scripts
- Bong bóng hoạt động và cấu hình MCP
- demo-agents.ts
- compilerOptions
- seed-demo.ts
- @jitl/quickjs-wasmfile-release-sync
- git-push.ts
- assets.ts
- main.tsx
- embed-assets.ts
- Đặc tả Code Mode cho DuxTea
- dompurify
- wasm.d.ts

## God Nodes (most connected - your core abstractions)
1. `ProjectStore` - 82 edges
2. `KanbanDB` - 52 edges
3. `Task` - 51 edges
4. `createMcpServer()` - 41 edges
5. `createApp()` - 41 edges
6. `TaskDrawer()` - 36 edges
7. `saveAndReload()` - 32 edges
8. `loadBoard()` - 31 edges
9. `HandoffError` - 30 edges
10. `TaskHandoffs` - 29 edges

## Surprising Connections (you probably didn't know these)
- `3. Phạm vi chức năng` --references--> `start()`  [INFERRED]
  docs/code-mode-spec.md → scripts/dev.ts
- `2. Kiến trúc` --references--> `ProjectStore`  [INFERRED]
  docs/code-mode-spec.md → src/store/store.ts
- `withApi()` --calls--> `createApp()`  [EXTRACTED]
  tests/api.test.ts → src/server/app.ts
- `PlanDoc` --references--> `Task`  [EXTRACTED]
  src/mcp/plans.ts → src/shared/types.ts
- `onDropColumn()` --calls--> `saveAndReload()`  [EXTRACTED]
  src/web/components/Board.tsx → src/web/state/board.ts

## Import Cycles
- 2-file cycle: `src/store/plans.ts -> src/store/store.ts -> src/store/plans.ts`
- 3-file cycle: `src/store/planfile.ts -> src/store/store.ts -> src/store/plans.ts -> src/store/planfile.ts`

## Communities (39 total, 3 thin omitted)

### Community 0 - "ProjectStore"
Cohesion: 0.05
Nodes (32): approvedTaskColumn(), needsTaskMerge(), Board, HandoffGit, HandoffHistory, HandoffLease, HandoffRequest, HandoffResult (+24 more)

### Community 1 - "service.ts"
Cohesion: 0.07
Nodes (42): zod, bearer(), CodeModeError, digest(), parse(), secret(), encode(), FrameBuffer (+34 more)

### Community 2 - "server.ts"
Cohesion: 0.08
Nodes (47): checkDiagram(), DIAGRAM_TYPES, validateDiagrams(), bm25(), compilePlanRegex(), listPlansText(), newPlanDoc(), oneLine() (+39 more)

### Community 3 - "planfile.ts"
Cohesion: 0.08
Nodes (50): PLAN_APPROVED, PLAN_STATUSES, PLAN_STORAGE_FILES, TICKET_STORAGE_FILES, bundlePlan(), isHTMLFile(), isInside(), MAX_PLAN (+42 more)

### Community 4 - "Đặc tả bàn giao và tiếp tục task"
Cohesion: 0.10
Nodes (19): 1. Mục tiêu, 2. Vai trò và hành trình, 3. Yêu cầu nghiệp vụ, 4. Mô hình trạng thái, 5. Hợp đồng dữ liệu và API, 6. Thiết kế giao diện, 7. Ma trận test, 8. Điều kiện nghiệm thu (+11 more)

### Community 5 - "SettingsDrawer.tsx"
Cohesion: 0.05
Nodes (54): ACCENTS, NAME_RE, PERM_NAMES, Label, Member, ActivityBubble(), close(), showTask() (+46 more)

### Community 6 - "motion.ts"
Cohesion: 0.09
Nodes (32): actionRank(), activeFlights, actorColor(), [actorPing, setActorPing], animateApproveAction(), animateBoardEntrance(), animateCheckPop(), BoardDiff (+24 more)

### Community 7 - "TaskDrawer"
Cohesion: 0.11
Nodes (27): sendReply(), PlansViewer(), approvePlan(), savePlanEdit(), submitPassageComment(), SettingsDrawer(), clearAllTasks(), saveCols() (+19 more)

### Community 8 - "board.ts"
Cohesion: 0.11
Nodes (23): [boardState, setBoardState], bootApp(), EMPTY_BOARD, [filterText, setFilterText], [filterWho, setFilterWho], [liveSaved, setLiveSaved], ls, [online, setOnline] (+15 more)

### Community 9 - "main.ts"
Cohesion: 0.11
Nodes (29): envOr(), loadEnvFile(), warnLegacyEnv(), AddrParts, CliSettings, configDir(), currentProjectInfo(), currentUser() (+21 more)

### Community 10 - "README.md"
Cohesion: 0.25
Nodes (7): Antigravity, Bắt đầu, Codex, Dùng bảng Kanban, Kết nối MCP, Luồng làm việc của agent, Phát triển và đóng gói

### Community 11 - "App.tsx"
Cohesion: 0.09
Nodes (35): SearchHit, App(), closeDialog(), DialogKind, DialogModal(), dialogOpen(), [dialogReq, setDialogReq], DialogRequest (+27 more)

### Community 12 - "Board.tsx"
Cohesion: 0.14
Nodes (21): canMergeTask(), doneColumn(), Board(), columnTasks(), onDropColumn(), sortTasks(), submitQuick(), [checks, setChecks] (+13 more)

### Community 13 - "test-handoff-browser.ts"
Cohesion: 0.10
Nodes (16): app, db, demo, other, server, task, app, db (+8 more)

### Community 14 - "ref_node_fs"
Cohesion: 0.15
Nodes (7): ROOT, HandoffState, tempDirs, git(), initTempGitRepo(), tempDirs, fixture()

### Community 15 - "store.ts"
Cohesion: 0.16
Nodes (18): DATE_RE, PRIORITIES, Check, CommentInput, MoveInput, PlanInput, RenameInput, Settings (+10 more)

### Community 16 - "loadBoard"
Cohesion: 0.18
Nodes (19): TaskWorktreeStatus, openConfirm(), handleImportFile(), SyncBaseButton(), sync(), Action, actions, handoffLabels (+11 more)

### Community 17 - "app.ts"
Cohesion: 0.11
Nodes (16): handleMcpRequest(), AppOptions, coordinatorHandoff, createApp(), handoffRequest, operationError(), OpFn, ops (+8 more)

### Community 18 - "package.json"
Cohesion: 0.15
Nodes (17): devDependencies, playwright-core@^1.65.2, @types/bun@^1.4.5, @types/dompurify@^3.2.0, typescript@^7.0.2, vite@^8.4.1, vite-plugin-solid@^2.11.17, name (+9 more)

### Community 19 - "dependencies"
Cohesion: 0.12
Nodes (17): dependencies, gsap@^3.15.1, highlight.js@^11.12.0, hono@^4.13.23, mermaid@^12.4.1, @modelcontextprotocol/sdk@^1.32.2, quickjs-emscripten-core@^0.32.0, solid-js@^1.9.5 (+9 more)

### Community 20 - "db.ts"
Cohesion: 0.16
Nodes (23): closedColumn(), closedColumnIn(), colRole(), defaultColumns(), defaultLabels(), defaultPerms(), pendingMergeColumn(), ROLE_CLOSED (+15 more)

### Community 21 - "KanbanDB"
Cohesion: 0.15
Nodes (10): encoder, SSEMsg, Event, Project, KanbanDB, getColumns(), insertColumn(), putMeta() (+2 more)

### Community 22 - "Header.tsx"
Cohesion: 0.13
Nodes (6): BasePushPreview, withFilterFlip(), openSettings(), captureFilterFlip(), getBoardElement(), playFilterFlip()

### Community 23 - "DESIGN.md — Neo-Brutalist Studio Workbench"
Cohesion: 0.40
Nodes (4): Browser Surface & GSAP Motion Budget, DESIGN.md — Neo-Brutalist Studio Workbench, Structural Rules, Visual Direction

### Community 24 - "solid-js"
Cohesion: 0.16
Nodes (14): solid-js, Anchor, Comment, CommentBubble(), DiagramModal(), MarkdownView(), PLAN_COLOR, attachExpandButton() (+6 more)

### Community 25 - "scripts"
Cohesion: 0.17
Nodes (12): scripts, build:bin, build:web, demo:agents, dev, dev:server, dev:web, seed:demo (+4 more)

### Community 26 - "Bong bóng hoạt động và cấu hình MCP"
Cohesion: 0.40
Nodes (4): Bong bóng hoạt động và cấu hình MCP, Kiểm thử nghiệm thu, Quy tắc chưa đọc, Trải nghiệm

### Community 27 - "demo-agents.ts"
Cohesion: 0.17
Nodes (7): BASE, callMcp(), log(), startedAt, tDoing1, tTodo1, ProjectSummary

### Community 28 - "compilerOptions"
Cohesion: 0.17
Nodes (11): compilerOptions, jsx, jsxImportSource, module, moduleResolution, noEmit, skipLibCheck, strict (+3 more)

### Community 29 - "seed-demo.ts"
Cohesion: 0.20
Nodes (6): args, db, me, repoDir, reset, VI_COLUMNS

### Community 31 - "git-push.ts"
Cohesion: 0.23
Nodes (10): git(), gitDirectory(), GitPushError, inspect(), key, previewBasePush(), pushBaseBranch(), pushing (+2 more)

### Community 32 - "assets.ts"
Cohesion: 0.36
Nodes (6): buildAssetResponse(), cacheControlFor(), MIME_MAP, normalizeAssetPath(), readDiskAsset(), serveStaticAsset()

### Community 34 - "main.tsx"
Cohesion: 0.25
Nodes (5): @fontsource/jetbrains-mono@^5.3.0, @fontsource/space-grotesk@^5.3.0, @fontsource/jetbrains-mono, @fontsource/space-grotesk, root

### Community 35 - "embed-assets.ts"
Cohesion: 0.25
Nodes (7): DIST_DIR, entries, lines, MIME_MAP, OUT_FILE, ROOT, walk()

### Community 36 - "Đặc tả Code Mode cho DuxTea"
Cohesion: 0.09
Nodes (18): 1. Mục tiêu, 2. Kiến trúc, 3. Phạm vi chức năng, 4. Hợp đồng API, 5. Xác thực, sandbox và hạn mức, 6. Xem trước và áp dụng thay đổi, 7. Giao diện và chuyển đổi, 8. Ma trận kiểm thử (+10 more)

### Community 37 - "dompurify"
Cohesion: 0.33
Nodes (4): dompurify@^3.5.1, marked@^18.4.0, dompurify, marked

## Knowledge Gaps
- **3 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `Task` connect `ProjectStore` to `service.ts`, `server.ts`, `planfile.ts`, `motion.ts`, `board.ts`, `Board.tsx`, `store.ts`, `loadBoard`, `db.ts`, `solid-js`, `demo-agents.ts`?**
  _High betweenness centrality (0.086) - this node is a cross-community bridge._
- **Are the 18 inferred relationships involving `createMcpServer()` (e.g. with `.addComment()` and `.completionCommitMessage()`) actually correct?**
  _`createMcpServer()` has 18 INFERRED edges - model-reasoned connections that need verification._
- **Should `ProjectStore` be split into smaller, more focused modules?**
  _Cohesion score 0.05224346956630421 - nodes in this community are weakly interconnected._
- **Why does `ProjectStore` connect `ProjectStore` to `service.ts`, `server.ts`, `Đặc tả Code Mode cho DuxTea`, `store.ts`, `app.ts`, `db.ts`, `KanbanDB`?**
  _High betweenness centrality (0.072) - this node is a cross-community bridge._
- **Are the 18 inferred relationships involving `createApp()` (e.g. with `localOnly()` and `.createStream()`) actually correct?**
  _`createApp()` has 18 INFERRED edges - model-reasoned connections that need verification._
- **Should `service.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.06738245094409478 - nodes in this community are weakly interconnected._
- **Why does `solid-js` connect `solid-js` to `main.tsx`, `SettingsDrawer.tsx`, `motion.ts`, `board.ts`, `App.tsx`, `Board.tsx`, `loadBoard`, `package.json`, `dependencies`, `Header.tsx`?**
  _High betweenness centrality (0.053) - this node is a cross-community bridge._