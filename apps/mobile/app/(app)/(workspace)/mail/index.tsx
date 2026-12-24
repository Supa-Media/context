import { Redirect } from "expo-router";

/** `/mail` names no workspace, so the console picks the one last open, and its Mail button is there. */
export default function MailRoot() {
  return <Redirect href="/console" />;
}
