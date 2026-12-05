import type { DemoContextTree } from "./treeHelpers";
import { KIM_TREE } from "./kim";
import { TOWN_CHOIR_TREE } from "./townChoir";
import { ADA_TREE } from "./ada";

/** The demo contexts, keyed by the id `useDemoConsoleData` gives them. */
export const DEMO_CONTEXT_TREES: Record<string, DemoContextTree> = {
  ada: ADA_TREE,
  kim: KIM_TREE,
  pw: TOWN_CHOIR_TREE,
};

/** The tree for a context, falling back to `@ada` rather than to an empty pane. */
export function demoTreeFor(contextId: string | null): DemoContextTree {
  return (contextId !== null ? DEMO_CONTEXT_TREES[contextId] : undefined) ?? ADA_TREE;
}
