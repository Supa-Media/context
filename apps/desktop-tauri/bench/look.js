// Stands in for the signed-in console's yes (`useLastLook.web.ts`), so the last
// screen's picture can be timed where nobody is signed in. Says it once the
// page has had words on it for a second, from an address a picture may be of.
(() => {
  let since = 0;
  const look = () => {
    const words = document.body && document.body.innerText.trim().length > 20;
    since = words ? since || Date.now() : 0;
    if (!since || Date.now() - since < 1000) return setTimeout(look, 50);
    history.replaceState(history.state, "", "/console/look");
    document.documentElement.setAttribute("data-last-look", "1");
  };
  if (window === window.top) look();
})();
