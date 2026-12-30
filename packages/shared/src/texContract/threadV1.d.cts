// SUPA-516 v1. Opaque IDs. Timestamps are UTC ISO 8601 strings.
// This describes the wire format. Authority comes from the authenticated service.
export type Id = string
export type Ref = { storeId: Id, id: Id, version?: string }
export type Assistant = {
  id: Id, kind: "personal" | "team" | "subagent", ownerId: Id,
  positions: Ref[], harness: string, model: string
}
export type Binding = {
  view: "mail" | "chat" | "private", source: Ref, sourceThreadId: Id,
  audience: Ref, thread: Ref
}
export type Thread = {
  ref: Ref, title: string, revision: number, lastSequence: number,
  state: "open" | "archived", summary: string, sources: Ref[],
  project?: Ref, lifecycleStep?: Ref, forkedFrom?: Ref, parent?: Ref,
  updatedAt: string
}
export type ChecklistItem = {
  id: Id, text: string, evidence?: Ref[]
} & ({ state: "todo" | "doing" | "done" } | { state: "blocked", blocker: string })
export type Checklist = {
  revision: number, items: ChecklistItem[], updatedAt: string
}
export type Request = {
  thread: Ref, requestId: Id, origin: Ref, owner: Ref, ownerEpoch: number,
  replyTo: Ref, obligation?: Ref, revision: number, requirements: string,
  progress: string, checklist?: Checklist, nextWakeAt?: string,
  state: "active" | "waiting" | "paused" | "failed" | "completed" | "cancelled",
  parts: { id: Id, generation: number, assignment: string, child?: Ref }[]
}
export type Event = {
  v: 1, eventId: Id, thread: Ref, sequence: number, at: string,
  kind: "message" | "correction" | "progress" | "checklist" | "schedule" | "report" |
        "pause" | "resume" | "restart" | "cancel" | "handoff" | "failure" | "receipt",
  actor: Ref, source: Ref, audience: Ref, requestId?: Id, executionId?: Id
}
export type Fence = {
  thread: Ref, requestId: Id, revision: number, ownerEpoch: number,
  part?: { id: Id, generation: number }
}
export type Execution = {
  id: Id, eventId: Id, thread: Ref, target?: Fence, previousId?: Id,
  assistantId: Id, parentExecutionId?: Id, grantRef: Ref,
  route: "legacy" | "shared", graphVersion: string, harness: string, model: string,
  state: "queued" | "running" | "waiting" | "interrupted" | "failed" | "finished",
  checkpoint?: Ref, result?: Ref, usage?: { inputTokens: number, outputTokens: number,
    durationMs: number, costMicrosUSD: number }
}
export type Snapshot = {
  thread: Ref, throughSequence: number, audience: Ref,
  active: { target: Fence, status: Request["state"], progress: string,
    plan?: { done: number, total: number, current: string[], blockers: string[],
      updatedAt: string, revision: number } }[],
  relevant: Ref[], knowledge: Ref[], conversation: Ref[], tools: string[],
  incomplete: boolean, nextCursor?: string
}
export type Effect = {
  operationId: Id, target: Fence, purpose: "ack" | "update" | "final" | "action",
  outcomeId: Id, destination: Ref, payload: Ref,
  state: "queued" | "sending" | "confirmed" | "uncertain" | "void",
  receipt?: Ref
}
export type Command = { v: 1, commandId: Id } & (
  | { op: "start", origin: Ref, intentId: Id, instructions: string,
      destination: { mode: "reuse", thread: Ref } |
        { mode: "create", title: string, sourceBinding: Ref, project?: Ref } }
  | { op: "thread_status", target: Fence, expectedChecklistRevision: number,
      items: ChecklistItem[] }
  | { op: "revise" | "steer", target: Fence, instructions: string, source: Ref }
  | { op: "pause" | "cancel" | "resume" | "restart", target: Fence, reason: string }
  | { op: "fork", thread: Ref, expectedRevision: number, selected: Ref[], destination: Ref }
)
export type Result<T> =
  | { ok: true, value: T, receipt: Ref }
  | { ok: false, code: "stale" | "unavailable" | "busy" | "uncertain" |
      "unsupported_version" | "conflict" | "budget_exhausted" }
export function validRef(value: unknown): value is Ref
export function validFence(value: unknown): value is Fence
export function validChecklist(value: unknown): value is ChecklistItem[]
export function validCommand(value: unknown): value is Command
export function validEvent(value: unknown): value is Event
export function validEffect(value: unknown): value is Effect
