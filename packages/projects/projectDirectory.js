// SDK operations still re-export this entry point. Keep the Projects view
// implementation off the initial web screen. Native uses the bundled module,
// while Node ESM resolves the same entry through import().
export async function queryProjects(queryPage, folder, view = "controller") {
  const directory = process.env.EXPO_PUBLIC_CODE_SPLIT === "1" || typeof require === "undefined"
    ? await import("./queryDirectory.js")
    : require("./queryDirectory.js");
  return directory.queryProjects(queryPage, folder, view);
}
