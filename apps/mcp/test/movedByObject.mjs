/** A store served by a workspace object that answers a move, and a list of moves, with `move`, recording each ask. */
export function movedByObject(store, move, { scope = "private" } = {}) {
  const asked = [];
  const batches = [];
  const one = async (body) => {
    const { from, to, expectedEtag } = body;
    asked.push({ from, to, expectedEtag, ...(body.archive === undefined ? {} : { archive: body.archive }) });
    return await move(body);
  };
  const reading = {
    client: {
      write: {
        move: one,
        moveMany: async ({ moves, ...caller }) => {
          batches.push(moves);
          const made = [];
          for (const [index, item] of moves.entries()) {
            const answer = await move({ ...item, ...caller });
            if (answer.ok !== true) return { ...answer, index, moved: 0 };
            made.push(answer);
          }
          return { ok: true, moved: made.length, moves: made };
        },
      },
    },
    home: "object",
    behind: false,
    canWrite: true,
    scope,
    names: new Set(),
    userId: "u1",
    workspaceId: "w1",
    log: () => {},
  };
  Object.defineProperty(store, "objectReading", { value: reading, enumerable: false, configurable: true });
  return { asked, batches };
}
