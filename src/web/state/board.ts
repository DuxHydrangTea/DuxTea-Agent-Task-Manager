import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { openPrompt } from "../components/DialogModal";
import { activityCheckpoint, applyActivitySnapshot } from "./activity";
import { readPreference } from "./storage";
import { LEGACY_PROJECT_ID, PRODUCT_SLUG } from "../../shared/brand";
import { ROLE_CLOSED, doneColumn } from "../../shared/constants";
import type { Board, Member, ProjectSummary, Task } from "../../shared/types";
import {
  captureBoardFlip,
  consumeRemoteEvent,
  diffBoardTasks,
  emitTaskPulse,
  formatTaskPulse,
  playBoardFlip,
  type TaskPulse,
} from "./motion";

export const PRIO_ORDER: Record<string, number> = {
  urgent: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export const PRIO_COLOR: Record<string, string> = {
  urgent: "var(--p-urgent)",
  high: "var(--p-high)",
  medium: "var(--p-med)",
  low: "var(--p-low)",
};

const EMPTY_BOARD: Board = {
  project: { id: "", name: "", created: 0 },
  settings: {
    board: "",
    prefix: "KB",
    defaultCol: "todo",
    defaultAssignee: "",
    archiveDays: 0,
    me: "",
    perms: {},
  },
  columns: [],
  members: [],
  labels: [],
  priorities: ["urgent", "high", "medium", "low"],
  tasks: [],
  events: [],
  seen: {},
  db: "",
};

const ls = {
  get(key: string): string | null {
    try {
      return readPreference(key);
    } catch {
      return null;
    }
  },
  set(key: string, val: string | null) {
    try {
      if (val === null) localStorage.removeItem(key);
      else localStorage.setItem(key, val);
    } catch {
      // ignore storage errors
    }
  },
};

const [boardState, setBoardState] = createStore<Board>(structuredClone(EMPTY_BOARD));
const [projects, setProjects] = createSignal<ProjectSummary[]>([]);
const [projId, setProjId] = createSignal<string>("");
const [openTaskId, setOpenTaskId] = createSignal<string | null>(null);
const [projOpen, setProjOpen] = createSignal<boolean>(ls.get("duxtea:projects") === "1");
const [viewMode, setViewMode] = createSignal<"board" | "plans" | "chat">("board");
const [selectedPlanId, setSelectedPlanId] = createSignal<string | null>(null);
const [online, setOnline] = createSignal<boolean | null>(null);
const [savedLabel, setSavedLabel] = createSignal<string>("");
const [liveSaved, setLiveSaved] = createSignal<boolean>(false);
const [toastMsg, setToastMsg] = createSignal<string>("");
const [filterText, setFilterText] = createSignal<string>("");
const [filterWho, setFilterWho] = createSignal<string>("");
const [sortMode, setSortMode] = createSignal<string>("updated");

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function showToast(msg: string) {
  setToastMsg(msg);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => setToastMsg(""), 5000);
}

const pending = new Map<string, { fn: () => void; t: ReturnType<typeof setTimeout> }>();
export function later(key: string, fn: () => void, ms = 500) {
  const prev = pending.get(key);
  if (prev) clearTimeout(prev.t);
  pending.set(key, {
    fn,
    t: setTimeout(() => {
      pending.delete(key);
      fn();
    }, ms),
  });
}

export function flush(key: string) {
  const item = pending.get(key);
  if (item) {
    clearTimeout(item.t);
    pending.delete(key);
    item.fn();
  }
}

export async function postJson<T = unknown>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    const msg = data.error || res.statusText;
    showToast(msg);
    throw new Error(msg);
  }
  return data;
}

export async function apiOp<T = unknown>(op: string, body?: unknown): Promise<T> {
  const pid = projId();
  const data = await postJson<T>(`/api/p/${encodeURIComponent(pid)}/${op}`, body);
  setSavedLabel(`Đã lưu · ${new Date().toLocaleTimeString()}`);
  setLiveSaved(true);
  setTimeout(() => setLiveSaved(false), 1200);
  return data;
}

export async function saveAndReload(op: string, body?: unknown) {
  try {
    await apiOp(op, body);
  } catch {
    // toast already shown
  }
  await loadBoard();
}

export async function approveAndReload(id: string) {
  try {
    const res = await apiOp<{ task: Task; commitHash?: string }>("approve_task", { id });
    const destination = boardState.columns.find((column) => column.id === res.task.column)?.name;
    const committed = res.commitHash ? ` · commit ${res.commitHash}` : "";
    showToast(`Đã duyệt${destination ? ` → ${destination}` : ""}${committed}`);
  } catch {
    // toast already shown
  }
  await loadBoard();
}

export async function mergeAndReload(id: string) {
  try {
    const res = await apiOp<{
      branch?: string;
      baseBranch?: string;
      alreadyUpToDate?: boolean;
      cleanupWarning?: string;
    }>("merge_task", { id });
    const baseMsg = res.alreadyUpToDate
      ? `Nhánh ${res.branch ?? ""} đã có sẵn trong ${res.baseBranch ?? ""} (đã đánh dấu đã merge)`
      : `Đã merge thành công ${res.branch ?? ""} → ${res.baseBranch ?? ""}`;
    showToast(res.cleanupWarning ? `${baseMsg.trim()} · ${res.cleanupWarning}` : baseMsg.trim());
  } catch {
    // toast already shown
  }
  await loadBoard();
}

let reqSeq = 0;
let appliedSeq = 0;

export async function loadBoard() {
  const pid = projId();
  if (!pid) return;
  const my = ++reqSeq;
  const activityAfter = activityCheckpoint(pid);
  const query = activityAfter === undefined ? "" : `?activityAfter=${activityAfter}`;
  const res = await fetch(`/api/p/${encodeURIComponent(pid)}/board${query}`);
  const data = (await res.json()) as Board & { error?: string };
  if (my < appliedSeq || pid !== projId()) return;
  if (!res.ok) {
    showToast(data.error || "Không tìm thấy dự án");
    const other = projects().find((p) => p.id !== pid);
    if (other) await switchProject(other.id);
    return;
  }
  appliedSeq = my;
  const sameProject = Boolean(
    boardState.project.id && boardState.project.id === pid && data.project?.id === pid
  );
  const prevTasks: Task[] = sameProject
    ? boardState.tasks.map((t) => ({
        ...t,
        checklist: [...t.checklist],
        comments: [...t.comments],
      }))
    : [];
  const flipState = sameProject ? captureBoardFlip() : null;

  setBoardState(reconcile(data));
  setOnline(true);
  if (!applyActivitySnapshot(pid, data.events[0]?.id ?? 0, activityAfter, data.unreadActivity ?? 0)) {
    void loadBoard();
  }

  if (sameProject) {
    const diff = diffBoardTasks(prevTasks, data.tasks);
    const pulses: TaskPulse[] = [];
    for (const t of data.tasks) {
      const ev = consumeRemoteEvent(t.id);
      const pulse = formatTaskPulse(t, diff, ev, data.columns, data.members);
      if (pulse) {
        pulses.push(pulse);
        emitTaskPulse(pulse);
      }
    }
    playBoardFlip(flipState, diff, pulses);
  }
}

export async function loadProjects() {
  const res = await fetch("/api/projects");
  const data = (await res.json()) as { projects?: ProjectSummary[] };
  setProjects(data.projects ?? []);
}

export function readHash(): string {
  return decodeURIComponent(location.hash.slice(1));
}

export function setHash(...parts: string[]) {
  const target = parts.join("/");
  if (readHash() !== target) {
    history.pushState(null, "", `#${parts.map(encodeURIComponent).join("/")}`);
  }
}

export async function switchProject(pid: string, fromRoute = false) {
  if (!pid || !projects().some((p) => p.id === pid)) return;
  dismissTask();
  setProjId(pid);
  ls.set("duxtea:project", pid);
  setFilterText("");
  await loadBoard();
  if (!fromRoute) setHash(...(viewMode() === "chat" ? [pid, "chat"] : [pid]));
}

export function toggleProjects(on = !projOpen()) {
  setProjOpen(on);
  ls.set("duxtea:projects", on ? "1" : null);
}

export async function addProject(name: string, dir = "") {
  const created = await postJson<ProjectSummary>("/api/projects/add", { name, dir });
  await loadProjects();
  await switchProject(created.id);
}

export async function renameProject(pid: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) return;
  await postJson("/api/projects/rename", { id: pid, name: trimmed });
  await loadProjects();
  if (pid === projId()) {
    await loadBoard();
  }
}

export async function deleteProject(pid: string) {
  const p = projects().find((x) => x.id === pid);
  if (!p) return;
  if (projects().length <= 1) {
    showToast("Không thể xóa dự án cuối cùng");
    return;
  }
  const typed = await openPrompt({
    title: `Xóa dự án "${p.name}"?`,
    message: `Nhập "${p.name}" để xác nhận xóa dự án này cùng toàn bộ ${p.total} công việc.`,
    placeholder: p.name,
    confirmText: "Xóa dự án",
    danger: true,
  });
  if (typed !== p.name) {
    return;
  }
  await postJson("/api/projects/remove", { id: pid });
  await loadProjects();
  if (pid === projId() && projects()[0]) {
    await switchProject(projects()[0].id);
  }
}

export function openTask(id: string) {
  setOpenTaskId(id);
  if (viewMode() === "chat") setHash(projId(), "chat", id);
  else setHash(projId(), id);
}

export function openPlan(id: string | null = selectedPlanId()) {
  setOpenTaskId(null);
  setViewMode("plans");
  setSelectedPlanId(id);
  if (id) setHash(projId(), "plans", id);
  else setHash(projId(), "plans");
}

export function showBoard() {
  setOpenTaskId(null);
  setViewMode("board");
  setSelectedPlanId(null);
  setHash(projId());
}

export function showProjectChat() {
  dismissTask();
  setViewMode("chat");
  setSelectedPlanId(null);
  setHash(projId(), "chat");
}

function dismissTask() {
  const id = openTaskId();
  if (id) {
    flush(`title:${id}`);
    flush(`desc:${id}`);
  }
  setOpenTaskId(null);
}

export function closeTask() {
  dismissTask();
  if (viewMode() === "plans") {
    if (selectedPlanId()) setHash(projId(), "plans", selectedPlanId()!);
    else setHash(projId(), "plans");
  } else if (viewMode() === "chat") {
    setHash(projId(), "chat");
  } else {
    setHash(projId());
  }
}

function applyProjectRoute(second?: string, third?: string) {
  if (second === "plans") {
    setViewMode("plans");
    setSelectedPlanId(third || null);
    setOpenTaskId(null);
    return;
  }
  setViewMode(second === "chat" ? "chat" : "board");
  const id = second === "chat" ? third : second;
  setOpenTaskId(id && boardState.tasks.some((task) => task.id === id) ? id : null);
}

export function routeFromHash() {
  const [rawProject, second, third] = readHash().split("/");
  const hp = currentProjectId(rawProject);
  if (hp !== rawProject) {
    history.replaceState(null, "", `#${[hp, second, third].filter(Boolean).map(encodeURIComponent).join("/")}`);
  }
  if (hp && hp !== projId() && projects().some((p) => p.id === hp)) {
    void switchProject(hp, true).then(() => {
      if (projId() === hp) applyProjectRoute(second, third);
    });
    return;
  }
  applyProjectRoute(second, third);
}

export async function bootApp() {
  try {
    await loadProjects();
    const [hp] = readHash().split("/");
    const initial =
      [hp, projId(), ls.get("duxtea:project") ?? ""].map(currentProjectId).find(
        (id) => id && projects().some((p) => p.id === id)
      ) || projects()[0]?.id;
    if (!initial) {
      showToast("Chưa có dự án nào: hãy tạo mới ở thanh Dự án bên trái");
      return;
    }
    setProjId(initial);
    ls.set("duxtea:project", initial);
    await loadBoard();
    routeFromHash();
  } catch (err) {
    setOnline(false);
    showToast((err as Error).message || "Không thể kết nối tới máy chủ");
  }
}

function currentProjectId(id: string): string {
  if (id === LEGACY_PROJECT_ID && !projects().some((p) => p.id === id) && projects().some((p) => p.id === PRODUCT_SLUG)) {
    return PRODUCT_SLUG;
  }
  return id;
}

export function memberByName(name?: string): Member | undefined {
  if (!name) return undefined;
  return boardState.members.find((m) => m.name === name);
}

export function labelColor(name: string): string {
  return boardState.labels.find((l) => l.name === name)?.color || "var(--accent)";
}

export function doneColumnId(): string | undefined {
  return doneColumn(boardState.columns)?.id;
}

export function isFinished(t: Task): boolean {
  if (t.column === doneColumnId()) return true;
  return boardState.columns.some((c) => c.role === ROLE_CLOSED && c.id === t.column);
}

export function isArchived(t: Task): boolean {
  return (
    boardState.settings.archiveDays > 0 &&
    isFinished(t) &&
    Date.now() - t.updated > boardState.settings.archiveDays * 86_400_000
  );
}

export function subtasksOf(parentId: string): Task[] {
  return boardState.tasks
    .filter((t) => t.parent === parentId)
    .sort((a, b) => a.created - b.created);
}

export function isTopLevel(t: Task): boolean {
  return !t.parent || !boardState.tasks.some((x) => x.id === t.parent);
}

export function projColor(id: string): string {
  let h = 0;
  for (const ch of id) {
    h = (h * 31 + ch.charCodeAt(0)) % 360;
  }
  return `hsl(${h} 50% 50%)`;
}

export {
  boardState,
  filterText,
  filterWho,
  liveSaved,
  online,
  openTaskId,
  projId,
  projOpen,
  projects,
  savedLabel,
  selectedPlanId,
  setFilterText,
  setFilterWho,
  setSelectedPlanId,
  setSortMode,
  sortMode,
  toastMsg,
  viewMode,
};
