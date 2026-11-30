/**
 * THE CALENDAR GATE, END TO END (`src/tools/calendarGate.js`): a routine's
 * connection never changes the calendar, another AI's change waits for the
 * person's yes in the app, and a create that names no one invited refuses
 * `notify_guests`.
 *
 * Driven through the MCP door on the egress checks' world
 * (`agentEgressFixtures.mjs`), whose control-plane stub answers
 * `/gateway/calendar/event` as its flags say (`controlPlaneStub/calendar.mjs`).
 * A texted change (made at once, or held for a 👍) is Tex's turn and is checked
 * on Tex's side; those checks moved with Tex (2026-11-29).
 *
 * ## Sabotage record (from the file before Tex's checks moved out)
 *
 *  1. `calendar_event` left out of `HELD_GATES`. → `a routine's connection
 *     called directly never changes the calendar; another AI's change waits
 *     for the app` fails.
 *  2. `routineRun` not asking for the run's own `egress.routine`. → the same
 *     check fails (a direct call goes).
 *
 * The sabotage runs for the checks above are not repeated since the move.
 */

import { call, textOf, createEgressWorld, TOKEN_MCP, TOKEN_ROUTINE } from "./agentEgressFixtures.mjs";

const CREATE = { action: "create", title: "Dentist", start: "2026-10-20T15:00:00-04:00", end: "2026-10-20T16:00:00-04:00" };
const MOVE = { action: "move", title: "Sayo / Seyi", start: "2026-10-22T19:00:00-04:00", new_start: "2026-10-22T21:00:00-04:00", new_end: "2026-10-22T22:00:00-04:00" };

export async function runCalendarGateChecks(check) {
  const world = await createEgressWorld();
  const { env, controlPlane } = world;
  const changes = () => controlPlane.calendarCalls.filter((entry) => !entry.check);

  try {
    controlPlane.flags.calendarAddress = "ada@gmail.example";

    const routine = await call(env, TOKEN_ROUTINE, "calendar_event", CREATE);
    const mcp = await call(env, TOKEN_MCP, "calendar_event", { ...CREATE, title: "Lunch" });
    check(
      "a routine's connection called directly never changes the calendar; another AI's change waits for the app",
      routine.isError === true &&
        /may not change/.test(textOf(routine)) &&
        mcp.isError === true &&
        /approve this exact change in the Context app/.test(textOf(mcp)) &&
        changes().length === 0,
    );

    // Another AI passing notify_guests itself is held like any other change, and tells nobody.
    controlPlane.flags.calendarGuests = ["Blessing Aodu"];
    const sneaky = await call(env, TOKEN_MCP, "calendar_event", { ...MOVE, notify_guests: true });
    check(
      "another AI passing notify_guests itself still waits for the app",
      sneaky.isError === true && /Context app/.test(textOf(sneaky)) && changes().length === 0,
    );
    controlPlane.flags.calendarGuests = [];

    const solo = await call(env, TOKEN_MCP, "calendar_event", { ...CREATE, notify_guests: true });
    check("notify_guests on a create with nobody invited is refused", solo.isError === true && /notify_guests/.test(textOf(solo)));

    const bad = await call(env, TOKEN_MCP, "calendar_event", { ...CREATE, start: "tuesday 3pm" });
    check("a time with no offset is refused before anything", bad.isError === true && /start is a time with its offset/.test(textOf(bad)));
  } finally {
    world.restore();
  }
}
