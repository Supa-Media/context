/**
 * Save rules for Projects. The host binds each capability to one authorized
 * path and save attempt. No store, session, routing or transport here.
 */
export async function checkProjectSave({ path, previous, content, sheet }, checks) {
  if (sheet) {
    if (previous && path.endsWith("/lifecycle.csv")) {
      content = checks.migrate(content);
      if (content === null) return { refusal: "Keep commented lifecycle steps and their IDs when migrating." };
    }
    const refusal = checks.evidence(content) || checks.decisions(content);
    if (refusal) return { refusal };
  }
  const refusal = await checks.inbox(content);
  return refusal ? { refusal } : { content };
}

/** Keep the original request distinct from the numbered note. Only a newly
 * assigned project gets a lifecycle, and only after its note is committed. */
export async function prepareProjectSave(asked, actions) {
  const numbered = await actions.assignId(asked);
  const content = await actions.stampOtherFields(numbered);
  const fields = await actions.fillOwner(asked, content);
  return fields.newProject ? { content: fields.content, startLifecycle: true } : { content };
}

/** A whole app save may restore a dropped ID. A cell edit and a collaborative
 * edit never stamp the note. Only actual changes can advance planning. */
export function afterProjectEdit({ mode, changed }, actions) {
  if (mode === "whole") {
    actions.stampId();
    actions.stampOtherFields();
  }
  if (changed) actions.closePlanning();
}
