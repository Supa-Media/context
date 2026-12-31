// Bound stores carry their trusted workspace client. Standalone stores (e.g.
// imports and unit hosts) have no object and use their own local operation caps.
export async function admitAppAction(store, { app, action }) {
  const binding = store?.objectReading;
  if (!binding) return true;
  if (!binding.client) return binding.home !== "object";
  try {
    const answer = await binding.client.facts({ ask: "appAction", app, action });
    return answer?.served === true && answer.admitted === true && !answer.error;
  } catch {
    // Kept elsewhere for now, its notes don't come through the object, so an object that can't answer refuses nobody.
    return binding.home !== "object";
  }
}
