/* The public pages' few moves (infra/router/src/pageShell.ts). Every page reads and links the same without it. */
(() => {
  const all = (selector) => [...document.querySelectorAll(selector)];

  // Copy a command or an address.
  for (const block of all(".code pre")) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Copy";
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

  // The papers straighten into their row as the page opens, once. Reduced motion keeps the row.
  const pile = document.querySelector(".pile");
  if (pile && !matchMedia("(prefers-reduced-motion:reduce)").matches) {
    const loose = [-9, 7, -5, 10, -8, 6, -6, 8];
    const straighten = () => {
      [...pile.children].forEach((page, i) => {
        page.animate([{ transform: `translateY(${i % 2 === 0 ? 10 : -8}px) rotate(${loose[i]}deg)` }, { transform: "none" }], {
          duration: 700,
          delay: 200 + i * 30,
          easing: "cubic-bezier(.2,0,0,1)",
          fill: "backwards",
        });
      });
    };
    Promise.all([...pile.children].map((page) => page.decode().catch(() => {}))).then(straighten);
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
