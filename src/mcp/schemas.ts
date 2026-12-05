import { z } from "zod";

export const AgentPrioritySchema = z.enum(["", "urgent", "high", "medium", "low"]);

export const HandoffLeasesSchema = z.object({
  leases: z.array(z.object({
    id: z.string(),
    expectedRevision: z.number().int().nonnegative(),
    token: z.string().length(43),
  })).max(100).optional().describe("One lease per affected task after resume_task"),
});

const handoffRequest = {
  id: z.string(),
  expectedRevision: z.number().int().nonnegative(),
  requestId: z.string().uuid(),
};

export const PrepareHandoffSchema = z.object({
  ...handoffRequest,
  note: z.string(),
  target: z.string().optional(),
  token: z.string().length(43).optional(),
});

export const ResumeTaskSchema = z.object({
  ...handoffRequest,
  token: z.string().length(43).describe("Client-generated random 32-byte base64url capability"),
});

export const AgentTaskInputSchema = z.object({
  title: z.string().describe("short task title"),
  column: z
    .string()
    .optional()
    .describe("column id from get_board; defaults to the board's default column"),
  description: z.string().optional().describe("markdown body"),
  priority: AgentPrioritySchema.optional().describe("one of urgent, high, medium, low (default medium)"),
  assignee: z.string().optional().describe("member name from get_board"),
  link: z.string().optional().describe("related http(s) URL: PR, issue, doc"),
  branch: z.string().optional().describe("git branch name for this task"),
  commitMessage: z.string().optional().describe("git commit message for this task"),
  labels: z.array(z.string()).optional().describe("existing label names from get_board"),
  checklist: z.array(z.string()).optional().describe("checklist item texts"),
  parent: z
    .string()
    .optional()
    .describe("parent task id to create this as its sub-task (one level: the parent can't be a sub-task)"),
});

export const AgentTaskPatchSchema = z.object({
  id: z.string().describe("task id, e.g. KB-12"),
  title: z.string().optional(),
  description: z.string().optional().describe("markdown body (replaces the old one)"),
  priority: AgentPrioritySchema.optional().describe("urgent, high, medium or low"),
  assignee: z.string().optional().describe("member name, or empty string to unassign"),
  link: z.string().optional().describe("related http(s) URL, or empty string to clear"),
  branch: z.string().optional().describe("git branch name, or empty string to clear"),
  commitMessage: z.string().optional().describe("git commit message, or empty string to clear"),
  labels: z.array(z.string()).optional().describe("full label list (replaces the old one)"),
  checklist: z
    .array(
      z.object({
        text: z.string(),
        done: z.boolean(),
      })
    )
    .optional()
    .describe("full checklist (replaces the old one)"),
  parent: z
    .string()
    .optional()
    .describe("parent task id to make this a sub-task, or empty string to make it top-level"),
});

export const CreateManySchema = z.object({
  tasks: z.array(AgentTaskInputSchema).describe("tasks to create, in order"),
});

export const ListInputSchema = z.object({
  column: z.string().optional().describe("column id or name, e.g. doing or In Progress"),
  assignee: z.string().optional().describe("member name; me = you; none = unassigned"),
  label: z.string().optional().describe("label name (any case)"),
  q: z.string().optional().describe("case-insensitive text search in id, title and description"),
  include_archived: z.boolean().optional().describe("include auto-archived done and closed tasks"),
});

export const IDInputSchema = z.object({
  id: z.string().describe("task id, e.g. KB-12 (or just 12)"),
});

export const CommentToolInputSchema = z.object({
  id: z.string().describe("task id"),
  text: z.string().describe("markdown comment"),
  reply_to: z
    .number()
    .int()
    .optional()
    .describe("comment id to answer, e.g. #41 from get_plan's open comments: say what you changed (or why not)"),
});

export const CheckInputSchema = z.object({
  id: z.string().describe("task id"),
  item: z.string().optional().describe("checklist item: 0-based index, or (part of) its text"),
  done: z.boolean().optional().describe("default true"),
  index: z.number().int().optional().describe("deprecated: use item"),
});

export const MoveInputSchema = z.object({
  id: z.string().describe("task id"),
  column: z.string().describe("target column id"),
  before: z.string().optional().describe("place before this task id; omit to append at the bottom"),
});

export const StartInputSchema = z.object({
  id: z.string().describe("task id"),
  note: z.string().optional().describe("optional markdown: your plan or first observations"),
});

export const ProgressInputSchema = z.object({
  id: z.string().describe("task id"),
  note: z.string().optional().describe("markdown progress note (posted as a comment)"),
  done: z.array(z.string()).optional().describe("checklist items now done: indexes or (part of) their text"),
  add: z.array(z.string()).optional().describe("new checklist items to append"),
});

export const FinishInputSchema = z.object({
  requestId: z.string().uuid().optional().describe("Required for an active handoff"),
  id: z.string().describe("task id"),
  summary: z.string().describe("markdown: what changed and how it was verified"),
  commitMessage: z.string().optional().describe("git commit message for this completed task"),
  link: z.string().optional().describe("PR or commit URL (http/https)"),
  done: z
    .boolean()
    .optional()
    .describe("move straight to the done column instead of review (needs the finish permission)"),
});

export const CloseInputSchema = z.object({
  id: z.string().describe("task id"),
  reason: z
    .string()
    .describe("markdown: why this won't be done (duplicate of KB-3, obsolete, out of scope…)"),
});

export const PlanInputSchema = z.object({
  id: z.string().describe("task id"),
  path: z
    .string()
    .optional()
    .describe(
      "plan file inside the project folder (relative or absolute): .md/.mdx, or an html-plan-report page (its _assets are inlined); cheaper than body for long plans"
    ),
  body: z
    .string()
    .optional()
    .describe("the plan as markdown, MDX or a standalone HTML page instead of path (replaces the old one; empty string removes the plan)"),
  status: z
    .string()
    .optional()
    .describe("draft, awaiting, implemented, implemented-deviations or superseded (approved is set by a human on the board)"),
});

export const PlansInputSchema = z.object({
  q: z
    .string()
    .optional()
    .describe("search words; plans are ranked by BM25 over title, description and body"),
  regex: z
    .string()
    .optional()
    .describe(
      "regular expression matched against each plan's text, e.g. (?i)offline|sqlite; shows the first matching line"
    ),
  status: z
    .string()
    .optional()
    .describe(
      "only plans with this status: draft, awaiting, approved, implemented, implemented-deviations, superseded"
    ),
  limit: z.number().int().optional().describe("max plans to return (default 20)"),
});

export const DiagramInputSchema = z.object({
  source: z
    .string()
    .optional()
    .describe("mermaid source to check (without the code fence)"),
  id: z
    .string()
    .optional()
    .describe("or a task id: checks every mermaid block in its plan"),
});
