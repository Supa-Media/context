/**
 * Choose the deployment lane on the trusted workflow. The pull must come from
 * GitHub's API and classification from the trusted path classifier. A future
 * shared pool must supply its own trusted attestation, independent of the PR,
 * its artifact, and its labels. This function never accepts a target URL.
 */
export function resolvePreviewRoute({ pull, headSha, repository, classification, isolatedRequested, sharedAttestation }) {
  if (!/^[^/]+\/[^/]+$/.test(repository ?? "") ||
      !/^[0-9a-f]{40}$/.test(headSha ?? "") ||
      !Number.isInteger(pull?.number) || !/^[1-9][0-9]{0,6}$/.test(String(pull.number)) ||
      pull.state !== "open" || pull.head?.sha !== headSha ||
      pull.head?.repo?.full_name !== repository || pull.base?.repo?.full_name !== repository) {
    return { mode: "skip", reason: "No open pull request in this repository at the build commit." };
  }
  if (isolatedRequested === true) return { mode: "isolated", reason: "Isolation explicitly requested." };
  if (classification?.isolated !== false || !Array.isArray(classification.matched)) {
    return { mode: "isolated", reason: classification?.reason || "Change classification requires isolation." };
  }
  if (sharedAttestation?.target !== "disposable-preview-pool" ||
      sharedAttestation.repository !== repository || sharedAttestation.pullRequest !== pull.number ||
      sharedAttestation.headSha !== headSha || sharedAttestation.isolationVerified !== true) {
    return { mode: "isolated", reason: "No verified shared preview pool for this commit." };
  }
  return { mode: "shared", reason: classification.reason };
}
