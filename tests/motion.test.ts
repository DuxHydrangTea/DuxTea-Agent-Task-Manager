import { describe, expect, test } from "bun:test";
import { ROLE_DONE } from "../src/shared/constants";
import type { Column, Member, Task } from "../src/shared/types";
import {
  MAX_FLIP_CARDS,
  consumeRemoteEvent,
  diffBoardTasks,
  formatTaskPulse,
  isActorLive,
  recordRemoteEvent,
  shouldAnimateBoardUpdate,
} from "../src/web/state/motion";

const COLS: Column[] = [
  { id: "todo", name: "To Do", color: "#5c6370", wip: 0, role: "" },
  { id: "doing", name: "In Progress", color: "#e5c07b", wip: 3, role: "" },
  { id: "done", name: "Done", color: "#98c379", wip: 0, role: ROLE_DONE },
];

const MEMBERS: Member[] = [
  { name: "claude", color: "#d97757", agent: true },
  { name: "codex", color: "#10a37f", agent: true },
  { name: "alice", color: "#c678dd", agent: false },
];

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "KB-1",
    title: "Test task",
    description: "",
    column: "todo",
    priority: "medium",
    labels: [],
    checklist: [],
    comments: [],
    pos: 1,
    created: 1000,
    updated: 1000,
    ...overrides,
  };
}

describe("GSAP motion state & board diffing", () => {
  test("diffBoardTasks detects column moves, reorders, creations, handoffs, and progress", () => {
    const prev: Task[] = [
      makeTask({ id: "KB-1", column: "todo", pos: 1, assignee: "claude" }),
      makeTask({ id: "KB-2", column: "todo", pos: 2 }),
      makeTask({
        id: "KB-3",
        column: "doing",
        pos: 1,
        assignee: "claude",
        checklist: [
          { text: "a", done: false },
          { text: "b", done: false },
        ],
      }),
      makeTask({ id: "KB-4", column: "doing", pos: 2, comments: [] }),
      makeTask({ id: "KB-5", column: "doing", pos: 3, planVersion: 1 }),
    ];

    const next: Task[] = [
      makeTask({ id: "KB-1", column: "doing", pos: 1, assignee: "claude" }),
      makeTask({ id: "KB-2", column: "todo", pos: 0 }),
      makeTask({
        id: "KB-3",
        column: "doing",
        pos: 1,
        assignee: "codex",
        checklist: [
          { text: "a", done: true },
          { text: "b", done: false },
        ],
      }),
      makeTask({
        id: "KB-4",
        column: "doing",
        pos: 2,
        comments: [{ id: 1, who: "codex", text: "checked", t: 2000 }],
      }),
      makeTask({ id: "KB-5", column: "doing", pos: 3, planVersion: 2 }),
      makeTask({ id: "KB-6", column: "todo", pos: 4, assignee: "claude" }),
    ];

    const diff = diffBoardTasks(prev, next);
    expect([...diff.moved]).toEqual(["KB-1"]);
    expect([...diff.reordered]).toEqual(["KB-2"]);
    expect([...diff.created]).toEqual(["KB-6"]);
    expect(diff.reassigned.get("KB-3")).toEqual({ from: "claude", to: "codex" });
    expect(diff.progressed.get("KB-3")).toBe("checklist");
    expect(diff.progressed.get("KB-4")).toBe("comment");
    expect(diff.progressed.get("KB-5")).toBe("plan");
  });

  test("formatTaskPulse formats move, done, create, handoff, checklist, comment, and plan badges", () => {
    const tMove = makeTask({ id: "KB-1", column: "doing", assignee: "claude" });
    const dMove = diffBoardTasks([makeTask({ id: "KB-1", column: "todo" })], [tMove]);
    expect(
      formatTaskPulse(
        tMove,
        dMove,
        { who: "claude", via: "mcp", action: "moved", t: 1000 },
        COLS,
        MEMBERS
      )
    ).toEqual({
      taskId: "KB-1",
      label: "claude → In Progress",
      actor: "claude",
      color: "#d97757",
      kind: "move",
    });

    const tDone = makeTask({ id: "KB-1", column: "done", assignee: "codex" });
    const dDone = diffBoardTasks([tMove], [tDone]);
    expect(
      formatTaskPulse(
        tDone,
        dDone,
        { who: "codex", via: "mcp", action: "finished", t: 2000 },
        COLS,
        MEMBERS
      )
    ).toEqual({
      taskId: "KB-1",
      label: "codex ✓ xong",
      actor: "codex",
      color: "#10a37f",
      kind: "done",
    });

    const tCreated = makeTask({ id: "KB-2", column: "todo" });
    const dCreated = diffBoardTasks([], [tCreated]);
    expect(
      formatTaskPulse(
        tCreated,
        dCreated,
        { who: "alice", via: "ui", action: "created", t: 3000 },
        COLS,
        MEMBERS
      )
    ).toEqual({
      taskId: "KB-2",
      label: "alice + mới",
      actor: "alice",
      color: "#c678dd",
      kind: "create",
    });

    const tHandoff = makeTask({ id: "KB-3", column: "doing", assignee: "codex" });
    const dHandoff = diffBoardTasks(
      [makeTask({ id: "KB-3", column: "doing", assignee: "claude" })],
      [tHandoff]
    );
    expect(
      formatTaskPulse(
        tHandoff,
        dHandoff,
        { who: "claude", via: "mcp", action: "updated", t: 4000 },
        COLS,
        MEMBERS
      )
    ).toEqual({
      taskId: "KB-3",
      label: "claude → codex",
      actor: "claude",
      color: "#d97757",
      kind: "handoff",
    });

    const tCheck = makeTask({
      id: "KB-4",
      checklist: [
        { text: "step 1", done: true },
        { text: "step 2", done: false },
      ],
    });
    const dCheck = diffBoardTasks(
      [
        makeTask({
          id: "KB-4",
          checklist: [
            { text: "step 1", done: false },
            { text: "step 2", done: false },
          ],
        }),
      ],
      [tCheck]
    );
    expect(
      formatTaskPulse(
        tCheck,
        dCheck,
        { who: "claude", via: "mcp", action: "updated", t: 5000 },
        COLS,
        MEMBERS
      )?.label
    ).toBe("claude ✓ 1/2");

    const tComment = makeTask({
      id: "KB-5",
      comments: [{ id: 1, who: "codex", text: "note", t: 5000 }],
    });
    const dComment = diffBoardTasks([makeTask({ id: "KB-5" })], [tComment]);
    expect(
      formatTaskPulse(
        tComment,
        dComment,
        { who: "codex", via: "mcp", action: "commented", t: 5000 },
        COLS,
        MEMBERS
      )?.label
    ).toBe("codex 💬 đã bình luận");

    const tPlan = makeTask({ id: "KB-6", planVersion: 3 });
    const dPlan = diffBoardTasks([makeTask({ id: "KB-6", planVersion: 2 })], [tPlan]);
    expect(
      formatTaskPulse(
        tPlan,
        dPlan,
        { who: "claude", via: "mcp", action: "updated plan", t: 5000 },
        COLS,
        MEMBERS
      )?.label
    ).toBe("claude 📄 kế hoạch v3");
  });

  test("shouldAnimateBoardUpdate respects project boundary, toggle, reduced motion, and bulk limit", () => {
    expect(
      shouldAnimateBoardUpdate({ sameProject: true, changedCount: 2, enabled: true, reducedMotion: false })
    ).toBe(true);
    expect(
      shouldAnimateBoardUpdate({ sameProject: false, changedCount: 2, enabled: true, reducedMotion: false })
    ).toBe(false);
    expect(
      shouldAnimateBoardUpdate({ sameProject: true, changedCount: 0, enabled: true, reducedMotion: false })
    ).toBe(false);
    expect(
      shouldAnimateBoardUpdate({ sameProject: true, changedCount: 2, enabled: false, reducedMotion: false })
    ).toBe(false);
    expect(
      shouldAnimateBoardUpdate({ sameProject: true, changedCount: 2, enabled: true, reducedMotion: true })
    ).toBe(false);
    expect(
      shouldAnimateBoardUpdate({
        sameProject: true,
        changedCount: MAX_FLIP_CARDS + 1,
        enabled: true,
        reducedMotion: false,
      })
    ).toBe(false);
  });

  test("recordRemoteEvent, consumeRemoteEvent, and isActorLive track recent SSE agent activity", () => {
    const t0 = 1_700_000_000_000;
    recordRemoteEvent(
      {
        project: "demo",
        who: "claude",
        via: "mcp",
        action: "moved",
        taskId: "KB-10",
        t: t0,
      },
      t0
    );

    expect(consumeRemoteEvent("KB-10", t0 + 1000)?.who).toBe("claude");
    expect(consumeRemoteEvent("KB-10", t0 + 1500)).toBeUndefined();

    recordRemoteEvent(
      {
        project: "demo",
        who: "codex",
        via: "mcp",
        action: "moved",
        taskId: "KB-11",
        t: t0,
      },
      t0
    );
    expect(consumeRemoteEvent("KB-11", t0 + 15_000)).toBeUndefined();

    expect(isActorLive("claude", { claude: t0 }, t0 + 30_000)).toBe(true);
    expect(isActorLive("claude", { claude: t0 }, t0 + 120_000)).toBe(false);
    expect(isActorLive("alice", {}, t0 + 1000)).toBe(false);
  });

  test("recordRemoteEvent preserves move priority over trailing comment in same burst", () => {
    const t0 = 1_700_000_000_000;
    recordRemoteEvent(
      {
        project: "demo",
        who: "codex",
        via: "mcp",
        action: "moved",
        taskId: "KB-20",
        t: t0,
      },
      t0
    );
    recordRemoteEvent(
      {
        project: "demo",
        who: "codex",
        via: "mcp",
        action: "commented",
        taskId: "KB-20",
        t: t0 + 10,
      },
      t0 + 10
    );

    const got = consumeRemoteEvent("KB-20", t0 + 50);
    expect(got?.action).toBe("moved");
  });
});
