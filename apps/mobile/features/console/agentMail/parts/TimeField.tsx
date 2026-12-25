/** A day and time to pick. A phone or desktop build has no picker of its own yet, so there it is not offered. */
export const PICKS_TIME = false;

export function TimeField(_: { value: string; min: string; label: string; onChange: (value: string) => void; onEscape: () => void; onSubmit: () => void }) {
  return null;
}
