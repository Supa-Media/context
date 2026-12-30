import { localFiles } from "./adapter.mjs";
const $ = (selector) => document.querySelector(selector);
const workspaceId = "local";
let files,
  generation = 0,
  directory = "";
function button(label, click) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.onclick = click;
  return b;
}
async function load(request, show) {
  const current = ++generation;
  $("#message").textContent = "Loading…";
  try {
    const value = await request();
    if (current !== generation) return;
    $("#message").textContent = "";
    show(value);
  } catch {
    if (current === generation)
      $("#message").textContent =
        "Couldn’t open this item. Check the local server and token.";
  }
}
function openNote(path, b) {
  load(
    () => files.readNote({ workspaceId, path }),
    (note) => {
      if (!note) throw Error();
      $("#title").textContent = path.split("/").pop().replace(/\.md$/i, "");
      $("#path").textContent = path;
      $("#body").textContent = note.text;
      $("[aria-current]")?.removeAttribute("aria-current");
      b.setAttribute("aria-current", "page");
      $("article").scrollTop = 0;
    },
  );
}
function render(rows, search = false) {
  const nav = $("nav");
  nav.replaceChildren(button("Home", () => browse("")));
  let prefix = "";
  for (const part of directory.split("/").filter(Boolean)) {
    const path = prefix + part;
    nav.append(
      " / ",
      button(part, () => browse(path)),
    );
    prefix = path + "/";
  }
  if (search) nav.append(" / " + rows.length + " results");
  const items = $("#items");
  items.replaceChildren();
  let i = 0;
  function more() {
    const end = Math.min(i + 100, rows.length);
    for (; i < end; i++) {
      const row = rows[i],
        folder = row.kind === "folder";
      const b = button(
        search ? row.path : row.name + (folder ? "/" : ""),
        () => (folder ? browse(row.path) : openNote(row.path, b)),
      );
      items.append(b);
    }
    if (i < rows.length) {
      const next = button("Show more", () => {
        next.remove();
        more();
      });
      items.append(next);
    }
  }
  more();
  if (!rows.length)
    items.textContent = search ? "No matching notes." : "Empty folder.";
  $("aside").scrollTop = 0;
}
function browse(path) {
  load(
    () => files.listFiles({ workspaceId, path }),
    (page) => {
      directory = path;
      $("#term").value = "";
      $("#unlock").hidden = true;
      $("main").hidden = false;
      $("#lock").hidden = false;
      render(page.entries);
    },
  );
}
$("#unlock").onsubmit = (event) => {
  event.preventDefault();
  const token = $("#token").value;
  $("#token").value = "";
  files = localFiles(async (command) => {
    const response = await fetch("/v1/execute", {
      method: "POST",
      mode: "same-origin",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(command),
    });
    if (!response.ok) throw Error();
    return (await response.json()).result;
  });
  browse("");
};
$("#find").onsubmit = (event) => {
  event.preventDefault();
  const text = $("#term").value.trim();
  if (!text) return browse(directory);
  load(
    () => files.search({ workspaceId, text }),
    (rows) => render(rows, true),
  );
};
$("#term").onsearch = () => {
  if (!$("#term").value) browse(directory);
};
$("#lock").onclick = () => location.reload();
