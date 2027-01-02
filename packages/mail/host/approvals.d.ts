/** Permission prompts shown in Mail and handed to the chat for the same account. */
export interface TexText {
  id: string;
  summary: string;
  tool: string;
  createdAt: number;
  expiresAt: number;
}
export interface Approval extends TexText {
  args: unknown;
  detail?: string;
  audience: string | null;
  client: string | null;
  kind: "vault_use" | "vault_pay" | null;
}
export type DecisionAction = "approve" | "approve_always" | "deny";
export function askTitle(ask: Approval | TexText): string;

export interface ApprovalsView {
  available: boolean;
  phase: "idle" | "listed" | "failed";
  loading: boolean;
  items: Approval[];
  texts: TexText[];
  heldIn(id: string): string | null;
  ownFailed: boolean;
  decided: { approval: Approval; outcome: "approved" | "declined" | "gone"; note: string | null }[];
  error: string | null;
  busyId: string | null;
  notice: { tone: "ok" | "warn"; text: string } | null;
  refresh(): void;
  relist(): void;
  decide(id: string, action: DecisionAction): void;
}

/** A pinned workspace has no approvals of its own. */
interface Scope {
  workspaceId: string | null;
  workspaceIds: readonly string[];
}
export function approvalsScope(contexts: readonly { id: string; pinned?: boolean }[], selected: string): Scope;
export function useApprovals(options: Scope & {
  endpoint: string | null;
  enabled: boolean;
  ownWorkspaceId: string | null;
}): ApprovalsView;
