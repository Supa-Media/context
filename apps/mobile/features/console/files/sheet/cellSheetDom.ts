/**
 * The note's phone comment sheet, filled for a cell's thread: the cell's value as its title, where the cell is
 * under it, the messages, and a reply. Shared by a .csv sheet's cells (`CellComments.web.tsx`) and a csv block's
 * cells in a note (`../csvEmbed/cellSheet.ts`), so the two read the same.
 *
 * Built from `../comments/dom.ts` with `textContent` only: every word here came from a file.
 */

import { authorShown, button, composer, el, message, report } from "../comments/dom";
import { messages, quoteLabel, resolvedBy } from "../comments/model";
import type { CardActions, CardModel } from "../comments/popoverDom";

/** The note's phone sheet for a cell's thread: the cell's value as its title, the cell under it, the messages, a reply. */
export function fillCellSheet(body: HTMLElement, cell: { value: string; context: string }, model: CardModel, actions: CardActions): void {
  body.append(el("div", "cm-cmt-grab"));
  const head = el("div", "cm-cmt-sheet-head");
  const titles = el("div");
  titles.style.flex = "1";
  titles.style.minWidth = "0";
  const title = el("h3", "cm-cmt-sheet-title", `On “${quoteLabel(cell.value.trim().replace(/^["“'](.*)["”']$/s, "$1"))}”`);
  title.style.whiteSpace = "nowrap";
  title.style.overflow = "hidden";
  title.style.textOverflow = "ellipsis";
  const where = el("div", "cm-cmt-when", cell.context);
  titles.append(title, where);
  head.append(titles);
  const thread = model.thread;
  if (thread !== null && thread.status === "resolved") head.append(el("span", "cm-cmt-badge", "Resolved"));
  const close = button("×", "cm-cmt-close", () => actions.close());
  close.setAttribute("aria-label", "Close");
  head.append(close);
  body.append(head);

  const placeholder = "Reply, or @Tex to ask Tex";
  if (thread === null) {
    if (!model.editable) return;
    const { root, input } = composer("Comment, or @Tex to ask Tex", (text) => actions.send(text), () => actions.close());
    if (model.prefill) input.value = model.prefill;
    const row = el("div", "cm-cmt-actions");
    row.append(
      button("Cancel", "cm-cmt-link", () => actions.close()),
      button("Comment", "cm-cmt-primary", () => {
        const text = input.value.trim();
        if (!text) return input.focus();
        const error = actions.send(text);
        // Cleared before the thread is drawn, so the sent words are not carried into its reply box.
        if (error === null) input.value = "";
        report(body, error);
      }),
    );
    body.append(root, row);
    return;
  }

  const list = el("div", "cm-cmt-sheet-list");
  messages(thread).forEach((event) => {
    const index = thread.events.filter((e) => e.kind === "comment").indexOf(event);
    const at = thread.events.indexOf(event);
    const deletion = model.deletable[at] ? { thread: index === 0, run: () => actions.remove(thread.id, index, event) } : undefined;
    list.append(message(event.author, event.at, event.text, deletion));
  });
  if (model.run !== null) list.append(el("div", model.run.error === null ? "cm-cmt-detached" : "cm-cmt-problem", model.run.error ?? `Tex · ${model.run.label || "Working"}…`));
  body.append(list);

  const closed = resolvedBy(thread);
  if (closed) {
    const line = el("div", "cm-cmt-resolved", `Resolved by ${authorShown(closed.author)}`);
    if (model.editable) line.append(button("Reopen", "cm-cmt-link", () => report(body, actions.resolve(thread.id, false))));
    body.append(line);
    return;
  }
  if (!model.editable) return;
  const { root, input } = composer(placeholder, (text) => actions.send(text), () => actions.close());
  const row = el("div", "cm-cmt-actions");
  row.append(
    button("Resolve", "cm-cmt-resolve", () => report(body, actions.resolve(thread.id, true))),
    button("Reply", "cm-cmt-primary", () => {
      const text = input.value.trim();
      if (!text) return input.focus();
      const error = actions.send(text);
      if (error === null) input.value = "";
      report(body, error);
    }),
  );
  body.append(root, row);
}
