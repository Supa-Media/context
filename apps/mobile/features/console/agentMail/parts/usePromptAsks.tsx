/** The permission prompts as the page's Asks draws them: their rows, how many wait, and the one open beside the list. */

import { useCallback, useState, type ReactNode } from "react";
import { useWaitingPrompts, type Prompt, type PromptsPort } from "../data/prompts";
import { PromptPane } from "./PromptPane";
import { PromptRows } from "./PromptRows";

export interface PromptAsks {
  count: number;
  /** Whether one is open where a thread would be. */
  opened: boolean;
  close: () => void;
  rows: (narrow: boolean, onPrompt: (prompt: Prompt) => void) => ReactNode;
  /** Opens one, or puts it away when it is pressed again and `toggle` says so. */
  press: (prompt: Prompt, toggle: boolean) => void;
  pane: (onBack: (() => void) | null, onClose: (() => void) | null) => ReactNode;
}

export function usePromptAsks(port: PromptsPort | null, now: number): PromptAsks {
  const waiting = useWaitingPrompts(port, now);
  /** The one that is open, as it was when pressed. */
  const [open, setOpen] = useState<Prompt | null>(null);
  const close = useCallback(() => setOpen(null), []);
  return {
    count: waiting.length,
    opened: port !== null && open !== null,
    close,
    press: (prompt, toggle) => setOpen(toggle && open?.id === prompt.id ? null : prompt),
    rows: (narrow, onPrompt) => (port === null || (waiting.length === 0 && !port.failed) ? null : <PromptRows prompts={waiting} port={port} now={now} open={open?.id ?? null} narrow={narrow} onPrompt={onPrompt} />),
    pane: (onBack, onClose) => (port === null || open === null ? null : <PromptPane prompt={waiting.find((each) => each.id === open.id) ?? null} last={open} port={port} now={now} onBack={onBack} onClose={onClose} />),
  };
}
