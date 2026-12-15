import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { classifyDurableObjectChanges } from "./preview-do-scope.mjs";
import { resolvePreviewRoute } from "../packages/sandbox/src/routing.mjs";

export function previewNamespacePlan({ pull, head, repository, classification }) {
  // The deployment has no verified shared host. Keep this adapter free of
  // branch-controlled inputs claiming that a host passed isolation checks.
  return resolvePreviewRoute({ pull, headSha: head, repository, classification });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [base, head, repository] = process.argv.slice(2);
  const pull = JSON.parse(readFileSync(0, "utf8"));
  const eligible = previewNamespacePlan({ pull, head, repository });
  if (eligible.mode === "skip") {
    console.log("Skip: the build no longer matches the open pull request.");
    process.exitCode = 1;
  } else {
    const classification = classifyDurableObjectChanges({ base, head });
    const route = previewNamespacePlan({ pull, head, repository, classification });
    console.log(`Durable Object namespace mode: ${route.mode}.`);
    console.log(classification.isolated ? "Isolation required by the code comparison." : "Code comparison passed. Shared hosting still requires verified isolation.");
  }
}
