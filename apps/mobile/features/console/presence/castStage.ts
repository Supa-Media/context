/**
 * Whether an editor is drawing the homepage's scripted demo, and on which kind of screen.
 *
 * The cast's people type into the site's own pages, and a visitor is there to read them: on those pages a name flag
 * or a comment card must never sit over the words (Dec 1 UI audit: flags on the pricing title, a card over the plan
 * list). `HomeShell` marks the cast's pane with `data-cast` (`castData`), and the editor's measuring code reads it
 * here. Everywhere else, the console's own collaborators, nothing changes.
 */

export type CastStage = "phone" | "desk";

/** The attribute `HomeShell` puts on the cast's pane, spread as react-native-web's `dataSet` (see `Icon.tsx`'s `iconData`). */
export function castData(stage: CastStage): Record<string, unknown> {
  return { dataSet: { cast: stage } };
}

/** The cast stage `element` is drawn in, or `null` outside the homepage's demo. */
export function castStageOf(element: Element): CastStage | null {
  const value = element.closest("[data-cast]")?.getAttribute("data-cast");
  return value === "phone" || value === "desk" ? value : null;
}
