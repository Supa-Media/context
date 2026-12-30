// The SDK, folder host and workspace gateway use the same lazy module.
// Two separate chunks importing the manifest would move it to web startup.
export function loadProjectDirectory() {
  return process.env.EXPO_PUBLIC_CODE_SPLIT === "1" || typeof require === "undefined"
    ? import("./queryDirectory.js")
    : require("./queryDirectory.js");
}

export async function queryProjects(queryPage, folder, view = "controller") {
  const directory = await loadProjectDirectory();
  return directory.queryProjects(queryPage, folder, view);
}

export async function readProjectIndex(send) {
  const directory = await loadProjectDirectory();
  return directory.projectDirectoryIndex.read(send);
}
