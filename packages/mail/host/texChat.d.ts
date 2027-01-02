/** The chat parts Mail uses for messages, attachments and permission prompts. */
import type { ReactNode } from "react";
import type { Approval, ApprovalsView, DecisionAction } from "./approvals";
import type { ApprovalCardState } from "./tex";

/** Mail passes the approvals and the chosen prompt back to the chat that supplied them. */
interface Chat {
  TexChatTab(props: {
    workspaceId: string;
    endpoint: string;
    active: boolean;
    approvals: ApprovalsView;
    onOpenNote: (href: string) => void;
  }): ReactNode;
  TexApprovalCard(props: {
    approval: Approval;
    state: ApprovalCardState;
    note: string | null;
    now: number;
    onDecide: (id: string, action: DecisionAction) => void;
  }): ReactNode;
}
export const TexChatTab: Chat["TexChatTab"];
export const TexApprovalCard: Chat["TexApprovalCard"];

export function TexChatFileChip(props: {
  name: string;
  detail: string | undefined;
  pressLabel: string;
  onPress: () => void;
  testID: string;
}): ReactNode;

interface NoteLink {
  href: string;
  path: string;
  /** The link as written, for a browser. */
  url: string;
}
type Words = { text: string; strong?: boolean; em?: boolean };
export type ChatInline =
  | { kind: "code"; text: string }
  | ({ kind: "text" } & Words)
  | ({ kind: "link"; href: string } & Words)
  | ({ kind: "note" } & Words & NoteLink);
type Block =
  | { kind: "paragraph" | "heading"; content: ChatInline[] }
  | { kind: "bullet"; items: ChatInline[][] }
  | { kind: "ordered"; items: ChatInline[][] }
  | ({ kind: "notecard"; title: string } & NoteLink);
export function chatBlocks(text: string): Block[];
export function chatPlainText(text: string): string;
