// SUPA-226. Reserve an immediate wake only after the send passed the normal
// routing and mail guards. The workspace consumes it only on the matching save.
// No request-supplied sender, grant, human flag or quota reaches the object.
export async function stageMailWake(store, { path, at, entry, request, events, speakingBot }) {
  const sender = entry.from;
  const to = entry.to;
  const direct = to && to !== "everyone" && sender !== to;
  const interrupt = entry.mailKind === "interrupt" && store.mailTurn?.role === "tex";
  const explicit = request.urgent === true || request.urgentFrom !== undefined;
  const ordinary = (why) => ({ warning: "Urgent wake skipped. " + why + " The ask follows normal delivery." });
  const fields = { sender, to, at };
  if (interrupt && direct) {
    fields.human = true;
  } else {
    if (!direct || entry.mailKind !== "ask" || !speakingBot || speakingBot.bot !== sender || !store.actor?.grantId) {
      return explicit ? ordinary("Only a bound bot can escalate a direct ask.") : {};
    }
    fields.grantId = store.actor.grantId;
    if (request.urgentFrom !== undefined) {
      const parent = request.urgentFrom;
      if (
        typeof parent?.note !== "string" ||
        !parent.note ||
        parent.note.length > 1024 ||
        typeof parent.thread !== "string" ||
        !/^t_[a-z0-9]{3,16}$/.test(parent.thread)
      ) {
        return ordinary("Give urgentFrom a note and thread.");
      }
      fields.urgentFrom = { note: parent.note, thread: parent.thread };
    } else if (explicit) {
      if (typeof request.reason !== "string" || !request.reason.trim() || request.reason.length > 160)
        return ordinary("Give a reason of 1 to 160 characters.");
      fields.reason = request.reason.trim();
    } else {
      const parent = entry.replyTo && events.find((event) => event.at === entry.replyTo);
      if (!parent?.thread) return {};
      fields.urgentFrom = { note: path, thread: parent.thread };
    }
  }
  const result = await store.objectMail?.urgent?.(path, fields);
  if (result?.ok) return { staged: true };
  return explicit ? ordinary(result?.reason || "Wake service unavailable.") : {};
}
