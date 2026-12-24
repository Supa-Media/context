import { Facet, type EditorState } from "@codemirror/state";

/**
 * A note this person may type in, whose shared document has not arrived yet.
 *
 * It cannot take a keystroke: there is nothing for one to belong to. It is
 * still the note they are about to write in, and drawing it as a reader's
 * until then moved the page under them a second after it opened. Measured in
 * the web app, a ```csv block pushed everything below it down 49 px, the tip
 * under a long table 50, and a table with short rows closed up by 24 on a
 * phone.
 *
 * So the drawing asks `drawnForTyping` and everything that writes goes on
 * asking `readOnly`. The two answer differently only while this is set.
 */
export const typingSoon = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

/** Whether blocks take the shape they have while the note is typed in. */
export const drawnForTyping = (state: EditorState): boolean => !state.readOnly || state.facet(typingSoon);
