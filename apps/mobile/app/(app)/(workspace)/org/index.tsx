import { Redirect } from "expo-router";

/** `/org` names no workspace, so the console picks the one last open, and its Organization button is there. */
export default function OrgRoot() {
  return <Redirect href="/console" />;
}
