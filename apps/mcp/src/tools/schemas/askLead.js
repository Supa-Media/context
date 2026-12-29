/** write_note's `ask_lead` argument (`tools/notes/askLead.js`). */
export const ASK_LEAD = {
  type: "object",
  description:
    "write action ask_lead: a question no policy answers, decided by your lead, or by a stand-in when the lead is paused or slow. ask { project, question, kind } gives back an answer already on record, mails the lead, or answers a brief for a new subagent to stand in. " +
    "open { project, id, ticket } is the stand-in's; answer { project, id, answer, rule, reason } records the answer as a rule in organization/decisions.csv and mails it. A stand-in answers only a choice: access, money and irreversible wait for the lead.",
  properties: {
    op: { type: "string", enum: ["ask", "open", "answer"] },
    project: { type: "string", description: "The project's folder, e.g. projects/x." },
    question: { type: "string", description: "ask: one plain question." },
    kind: { type: "string", enum: ["choice", "access", "irreversible", "money"], description: "ask: what it is about." },
    seat: { type: "string", description: "ask: the position that decides, when not your lead, e.g. finance-lead." },
    id: { type: "string" },
    ticket: { type: "string", description: "A stand-in's, from its brief." },
    answer: { type: "string" },
    rule: { type: "string", description: "answer: one general sentence." },
    reason: { type: "string" },
    refer: { type: "string", enum: ["access", "irreversible", "money"], description: "answer: a stand-in hands back what it may not answer." },
  },
  required: ["op", "project"],
  additionalProperties: false,
};
