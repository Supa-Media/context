// Runs in the page before any of its own scripts, in every shell measured, so
// Electron and WebKit are timed by the same clock and the same rule.
//
// "First words" is the first animation frame at which #root holds at least 20
// characters a person can see. All times are wall-clock milliseconds.
(() => {
  if (window.top !== window || window.__marks) return;
  const m = (window.__marks = {
    navStart: performance.timeOrigin,
    scriptStart: Date.now(),
    fcp: null,
    words: null,
    errors: [],
    scripts: [],
  });
  addEventListener("error", (e) => m.errors.push(String(e.message || (e.target && (e.target.src || e.target.href)))), true);
  addEventListener("unhandledrejection", (e) => m.errors.push("rejection: " + String(e.reason && e.reason.message)));
  // When each script had finished running, from the start of the page.
  // On the document: a script's load event never reaches the window.
  document.addEventListener("load", (e) => {
    if (e.target && e.target.tagName === "SCRIPT") m.scripts.push([e.target.src.split("/").pop().split("-")[0], Math.round(performance.now())]);
  }, true);
  const tick = () => {
    if (m.fcp === null) {
      const p = performance.getEntriesByName("first-contentful-paint")[0];
      if (p) m.fcp = performance.timeOrigin + p.startTime;
    }
    if (m.words === null) {
      const root = document.getElementById("root");
      if (root && root.innerText.trim().length >= 20) m.words = Date.now();
    }
    if (m.words === null || m.fcp === null) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__report = () =>
    JSON.stringify({
      ...m,
      origin: location.origin,
      href: location.href,
      secure: isSecureContext,
      text: (document.getElementById("root")?.innerText || "").trim().slice(0, 80),
      storage: (() => {
        try {
          const n = Number(localStorage.getItem("__bench") || 0) + 1;
          localStorage.setItem("__bench", String(n));
          return n;
        } catch (e) {
          return String(e);
        }
      })(),
      fromDisk: performance.getEntriesByType("resource").filter((e) => e.name.startsWith("app:")).length,
      fromNetwork: performance.getEntriesByType("resource").filter((e) => e.name.includes("/_expo/") && e.name.startsWith("https:")).length,
      // Each script: when it was asked for, when it was here, and its bytes over
      // the network (0 from a cache or from the app).
      loads: performance.getEntriesByType("resource").filter((e) => e.name.includes("/_expo/")).map((e) => [e.name.split("/").pop().split("-")[0], Math.round(e.startTime), Math.round(e.responseEnd), e.transferSize]),
      worker: !!(navigator.serviceWorker && navigator.serviceWorker.controller),
      bridge: typeof window.desktop === "object" && Object.isFrozen(window.desktop),
      subtle: !!(window.crypto && crypto.subtle),
      idb: typeof indexedDB,
      mic: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
    });
})();
