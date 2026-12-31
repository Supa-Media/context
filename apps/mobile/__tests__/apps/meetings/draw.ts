/** Draws one state of one Meetings screen on a phone or a computer, and reads back what a person would meet. */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { meetings } from "../../../features/meetings/controller";
import { resetNextUpDismissals } from "../../../features/meetings/components/NextUpCard";
import { setScheduledMeetings } from "../../../features/meetings/scheduled";
import type { Screen, State } from "./states";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const WIDTHS = { phone: 390, computer: 1280 } as const;

/** What the server lists, which the test's stand-in for `usePastMeetings` answers with. */
export const server: { notes: State["notes"] } = { notes: [] };

export interface Drawn {
  readonly box: HTMLElement;
  /** Everything on the page a person can read or hear: the words, the names of what is pressed, and what fields ask. */
  readonly words: () => string;
}

let open: (() => void) | null = null;
const { start, continueMeeting } = meetings;

/** Takes the page away. A page left up goes on saying it holds the running meeting, and the next one would hide its own. */
export function close(): void {
  open?.();
  open = null;
  Object.assign(meetings, { start, continueMeeting });
  document.body.innerHTML = "";
}

export async function draw(screen: Screen, state: State, width: keyof typeof WIDTHS): Promise<Drawn> {
  close();
  Object.defineProperty(document.documentElement, "clientWidth", { value: WIDTHS[width], configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
  act(() => void window.dispatchEvent(new Event("resize")));
  resetNextUpDismissals();
  server.notes = state.notes === undefined ? [] : state.notes;
  act(() => {
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], ...state.calendar });
    meetings.set(state.device);
  });
  if (state.refuses !== undefined) {
    const refuse = () => Promise.reject(new Error(state.refuses));
    Object.assign(meetings, { start: refuse, continueMeeting: refuse });
  }
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  open = () => act(() => root.unmount());
  // Awaited too, for what the page asks of the device as it is drawn.
  await act(async () => root.render(screen.draw(width === "computer", state)));
  if (state.type !== undefined) type(state.type[0], state.type[1]);
  // Awaited, so what the press asked for has answered, or refused, before the page is read.
  for (const id of state.press ?? []) await act(async () => named(id).click());
  return {
    box,
    words: () => [...document.body.querySelectorAll("[aria-label], [placeholder]")].flatMap((each) => [each.getAttribute("aria-label"), each.getAttribute("placeholder")]).concat(document.body.textContent).filter(Boolean).join("\n"),
  };
}

function named(id: string): HTMLElement {
  const found = document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (found === null) throw new Error(`nothing on the page is called ${id}`);
  return found;
}

function type(id: string, words: string): void {
  const field = named(id);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
