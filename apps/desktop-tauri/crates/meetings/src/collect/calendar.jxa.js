const cal = Application("Calendar");
const from = new Date(FROM_MS);
const to = new Date(TO_MS);
const out = [];
const calendars = cal.calendars();
const calendarCount = calendars.length;
let refusedCount = 0;
for (const c of calendars) {
  let events = [];
  try {
    events = c.events.whose({ _and: [{ startDate: { _lessThan: to } }, { endDate: { _greaterThan: from } }] })();
  } catch (e) { refusedCount += 1; continue; }
  for (const e of events) {
    try {
      out.push({
        id: String(e.uid()),
        title: String(e.summary() || ""),
        startsAt: e.startDate().toISOString(),
        endsAt: e.endDate().toISOString(),
        conferenceUrl: e.url() ? String(e.url()) : null,
      });
    } catch (err) {}
  }
}
JSON.stringify({ events: out, calendarCount, refusedCount });
