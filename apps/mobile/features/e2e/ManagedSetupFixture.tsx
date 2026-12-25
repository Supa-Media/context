import { ThemeProvider } from "../design/theme";
import { BotsPageFixture } from "./BotsPageFixture";

export function ManagedSetupFixture() {
  const params = new URLSearchParams(
    typeof window === "undefined" ? "" : (window.location?.search ?? ""),
  );
  return (
    <ThemeProvider scheme={params.get("theme") === "dark" ? "dark" : "light"}>
      <BotsPageFixture />
    </ThemeProvider>
  );
}
