/**
 * What a bot's queued lifecycle steps are marked with besides their own line (`lifecycleAsks.js` `describe`): the priority
 * of their project, and who holds it when it names one holder (`packages/projects/rules/ownedProjects.js`).
 */

/**
 * @param {{props?: (asked: {paths: string[]}, sees: (path: string) => boolean) => any}} facts
 * @param {(bot: string, path: string) => {assignee: string, holds: boolean} | null} holder
 */
export const stepMarks = (facts, holder) => (bot, items, sees = () => false) => {
  // Executing a step can require seeing only the sheet. Inherit priority solely from a visible front note.
  const priorities = new Map();
  for (const item of items) {
    if (!item?.lifecycle || typeof item.note !== "string") continue;
    const front = item.note.replace(/([/.])lifecycle\.csv$/, (_, sep) => (sep === "/" ? "/about.md" : ".md"));
    if (front !== item.note && !priorities.has(front)) {
      priorities.set(front, null);
      try {
        if (sees(front) === true) {
          const row = facts?.props?.({ paths: [front] }, sees)?.props?.[0];
          const value = row?.path === front && !row.sealed && JSON.parse(row.props)?.properties?.priority;
          if (typeof value === "string" && /^p[0-4]$/i.test(value.trim())) priorities.set(front, value.trim().toUpperCase());
        }
      } catch {
        // Missing metadata must never hide the task.
      }
    }
    if (priorities.get(front)) item.lifecycle.priority = priorities.get(front);
    // A graph step can have its own executor. The project itself stays with the builder.
    if (item.lifecycle.stepAssigned) continue;
    try {
      const found = holder(bot, item.note);
      if (found !== null) Object.assign(item, { assignee: found.assignee, holds: found.holds });
    } catch {
      // A holder that can't be read leaves the step as it was.
    }
  }
};
