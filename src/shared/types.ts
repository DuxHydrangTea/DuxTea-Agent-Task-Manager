export interface Project {
  id: string;
  name: string;
  dir?: string;
  created: number;
}

export interface ProjectSummary extends Project {
  open: number;
  total: number;
}

export interface SyncStatus {
  remote: string;
  lastPull?: number;
  lastPush?: number;
  error?: string;
}

export interface Settings {
  board: string;
  prefix: string;
  defaultCol: string;
  defaultAssignee: string;
  archiveDays: number;
  planStorage?: string;
  ticketStorage?: string;
  baseBranch?: string;
  allowMergeToBase?: boolean;
  useWorktrees?: boolean;
  me: string;
  perms: Record<string, boolean>;
}

export interface Column {
  id: string;
  name: string;
  color: string;
  wip?: number;
  role: string;
}

export interface Member {
  name: string;
  color: string;
  agent?: boolean;
  icon?: string;
}

export interface Label {
  name: string;
  color: string;
  tasks: number;
}

export interface Check {
  text: string;
  done: boolean;
}

export interface Anchor {
  quote?: string;
  prefix?: string;
  suffix?: string;
  section?: string;
  planVersion?: number;
}

export interface Comment extends Anchor {
  id: number;
  who: string;
  text: string;
  t: number;
  replyTo?: number;
  resolved?: boolean;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  column: string;
  priority: string;
  assignee?: string;
  due?: string;
  link?: string;
  branch?: string;
  commitMessage?: string;
  worktree?: string;
  merged?: boolean;
  handoff?: HandoffSummary;
  human?: boolean;
  parent?: string;
  plan?: string;
  planStatus?: string;
  planVersion?: number;
  planFormat?: string;
  planPath?: string;
  planApproved?: number;
  planUpdated?: number;
  labels: string[];
  checklist: Check[];
  comments: Comment[];
  pos: number;
  created: number;
  updated: number;
}

export type HandoffState = "legacy" | "pending" | "ready" | "active" | "inactive";

export interface HandoffGit {
  mode: "worktree" | "board_only";
  path?: string;
  branch?: string;
  head?: string;
  dirty?: boolean;
  issue?: string;
  retryable?: boolean;
}

export interface HandoffSnapshot {
  note: string;
  from: string;
  by: string;
  source: "agent" | "coordinator";
  time: number;
  remaining: string[];
  git: HandoffGit;
}

export interface HandoffSummary {
  state: HandoffState;
  revision: number;
  from?: string;
  target?: string;
  snapshot?: HandoffSnapshot;
}

export interface HandoffHistory {
  revision: number;
  action: string;
  by: string;
  target?: string;
  time: number;
  snapshot?: HandoffSnapshot;
  reason?: string;
}

export interface HandoffResult extends HandoffSummary {
  taskId: string;
  checklist: Check[];
  git?: HandoffGit;
}

export interface HandoffRequest {
  id: string;
  expectedRevision: number;
  requestId: string;
}

export interface HandoffLease {
  expectedRevision: number;
  token: string;
}

export interface Event {
  id: number;
  t: number;
  who: string;
  via: string;
  action: string;
  taskId?: string;
  detail?: string;
}

export interface Board {
  project: Project;
  settings: Settings;
  columns: Column[];
  members: Member[];
  labels: Label[];
  priorities: string[];
  tasks: Task[];
  events: Event[];
  unreadActivity?: number;
  seen: Record<string, number>;
  db: string;
  sync?: SyncStatus;
}

export interface TaskInput {
  title: string;
  column?: string;
  description?: string;
  priority?: string;
  assignee?: string;
  due?: string;
  link?: string;
  branch?: string;
  commitMessage?: string;
  merged?: boolean;
  human?: boolean;
  labels?: string[];
  checklist?: string[];
  parent?: string;
}

export interface TaskPatch {
  id: string;
  title?: string;
  description?: string;
  priority?: string;
  assignee?: string;
  due?: string;
  link?: string;
  branch?: string;
  commitMessage?: string;
  merged?: boolean;
  human?: boolean;
  labels?: string[];
  checklist?: Check[];
  parent?: string;
}

export interface MoveInput {
  id: string;
  column: string;
  before?: string;
}

export interface CommentInput {
  id: string;
  text: string;
  reply_to?: number;
  anchor?: Anchor;
}

export interface PlanInput {
  id: string;
  path?: string;
  body?: string;
  status?: string;
  version?: number;
}

export interface RenameInput {
  from: string;
  to: string;
}

export interface SearchHit {
  project: string;
  projectName: string;
  id: string;
  title: string;
  column: string;
  columnName: string;
  priority: string;
  assignee?: string;
  labels: string[];
  human?: boolean;
  updated: number;
  where?: string;
  snippet?: string;
}

export interface ProjectChatTask {
  id: string;
  title: string;
}

export interface ProjectChatProposal {
  title: string;
  description: string;
  acceptance: string[];
  checklist: string[];
}

export interface ProjectChatTurn {
  id: number;
  requestId: string;
  message: string;
  reply?: string;
  error?: string;
  tasks: ProjectChatTask[];
  proposals?: ProjectChatProposal[];
  state: "pending" | "complete" | "failed";
}

export interface ProjectChatPage {
  turns: ProjectChatTurn[];
  older?: number;
  unavailable?: string;
}

export type AgentRunStep = {
  id: number;
  kind: "model" | "tool";
  label: string;
  state: "running" | "succeeded" | "failed" | "stopped";
  input?: string;
  command?: string;
  output?: string;
  stdout?: string;
  stderr?: string;
  exitCode?: number;
};

export interface AgentRun {
  startedAt: number;
  state: "running" | "succeeded" | "failed" | "stopped" | "needs_review";
  detail: string;
  steps: AgentRunStep[];
  omittedSteps: number;
}

export interface AgentTaskStatus {
  run?: AgentRun;
  unavailable?: string;
}

export interface TaskGitStatus {
  branch?: string;
  baseBranch: string;
  commit?: string;
  dirty?: boolean;
  merged?: boolean;
  upstream?: string;
  ahead?: number;
  problem?: "no_branch" | "no_repo" | "missing_branch";
}

export interface BasePushPreview {
  branch: string;
  remote: string;
  targetBranch: string;
  count: number;
  commits: string[];
  token: string;
}

export interface TaskWorktreeStatus {
  taskId: string;
  title: string;
  path: string;
  branch?: string;
  blocker?: string;
}
