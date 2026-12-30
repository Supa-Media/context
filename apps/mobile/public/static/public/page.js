/* The public pages' few moves (infra/router/src/pageShell.ts). Every page reads and links the same without it. */
(() => {
  const all = (selector) => [...document.querySelectorAll(selector)];

  // Copy a command or an address.
  for (const block of all(".code pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
    button.setAttribute("aria-label", "Copy");
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(block.querySelector("code").textContent.trim());
        button.textContent = "Copied";
      } catch {
        button.textContent = "Can’t copy";
      }
      setTimeout(() => (button.textContent = "Copy"), 1500);
    };
    block.append(button);
  }

  // The front page's topics. The choice is in the address, so Back and a shared link keep it.
  const topics = all(".topics button");
  if (topics.length > 0) {
    const show = (topic) => {
      for (const button of topics) button.setAttribute("aria-pressed", String(button.dataset.t === topic));
      for (const part of all("[data-topic]")) part.hidden = topic !== "all" && part.dataset.topic !== topic;
    };
    const fromAddress = () => {
      const topic = new URLSearchParams(location.search).get("topic");
      show(topics.some((button) => button.dataset.t === topic) ? topic : "all");
    };
    for (const button of topics) {
      button.onclick = () => {
        for (const other of topics) other.classList.toggle("swipe", other === button);
        const topic = button.dataset.t;
        history.pushState(null, "", topic === "all" ? location.pathname : `?topic=${topic}`);
        show(topic);
      };
    }
    addEventListener("popstate", fromAddress);
    fromAddress();
  }

  // The pile of papers sorts itself into a row, as the page opens and again on a tap. Reduced motion keeps the row.
  const pile = document.querySelector(".pile");
  if (pile && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
    const mess = [[-26, -30, -38], [38, 34, 24], [-46, 20, -17], [14, -38, 52], [-20, 40, -29], [44, -14, 33], [-8, 10, -11], [30, -34, 19]];
    let running = [];
    const sort = () => {
      for (const animation of running) animation.cancel();
      const pages = [...pile.children].filter((page) => page.offsetWidth > 0);
      if (pages.length === 0) return;
      const middle = pile.clientWidth / 2;
      const width = pages[0].offsetWidth;
      running = pages.map((page, i) => {
        const [x, y, turn] = mess[i];
        const across = middle + (i - (pages.length - 1) / 2) * width * 0.46 + (x / 100) * width - (page.offsetLeft + width / 2);
        const from = `translate(${across}px,${(y / 100) * width}px) rotate(${turn}deg)`;
        return page.animate(
          [
            { transform: from, easing: "linear", offset: 0 },
            { transform: from, easing: "cubic-bezier(.2,0,0,1)", offset: 0.36 },
            { transform: "none", offset: 1 },
          ],
          { duration: 1900, delay: i * 70, fill: "backwards" },
        );
      });
    };
    Promise.all([...pile.children].map((page) => page.decode().catch(() => {}))).then(sort);
    pile.onclick = sort;
  }

  // "In this guide" marks the part being read.
  const parts = all(".toc a");
  if (parts.length > 0) {
    const mark = () => {
      let current = parts[0];
      for (const part of parts) {
        const heading = document.getElementById(part.hash.slice(1));
        if (heading && heading.getBoundingClientRect().top < 140) current = part;
      }
      for (const part of parts) {
        if (part === current) part.setAttribute("aria-current", "true");
        else part.removeAttribute("aria-current");
      }
    };
    addEventListener("scroll", mark, { passive: true });
    mark();
  }
})();
