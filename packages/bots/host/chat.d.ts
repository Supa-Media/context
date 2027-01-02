import type { ReactNode } from "react";

export interface ReplyTarget {
  readonly id: string;
  readonly who: "me" | "tex";
  readonly text: string;
}

/** The bot takes the incoming side of the shared chat row. */
export interface AppChatRow extends ReplyTarget {
  readonly at: number;
  readonly kind: "text" | "picture";
  readonly pics?: string[];
}

export function dayLabels<T extends { at: number }>(lines: readonly T[], now: Date): ReadonlyMap<T, string>;

export function TexChatComposer(props: {
  sending: boolean;
  disabled: boolean;
  reply: ReplyTarget | null;
  edit: null;
  onCancelReply(): void;
  onCancelEdit(): void;
  onSend(text: string, pictures: readonly Blob[]): void;
  placeholder: string;
  attach: boolean;
  picturesOnly: true;
}): ReactNode;

/** Bot mail is append-only. A row can be quoted or retried. */
export function TexChatRow(props: {
  line: AppChatRow;
  askOpen: false;
  answer: undefined;
  pictureUrl(id: string): string | null;
  timeLabel: string | null;
  reacts: false;
  onOpenPicture(url: string): void;
  onAnswer(): void;
  onDecide(): void;
  onReact(): void;
  onReply(target: ReplyTarget): void;
  onEdit(): void;
  onUnsend(): void;
  onRetry(): void;
  onJump(): void;
  below: ReactNode;
}): ReactNode;

export function previewUrlOf(picture: Blob): string | null;
export function revokeUrl(url: string): void;
export function shrinkPicture(picture: Blob): Promise<Blob | null>;
