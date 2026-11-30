import { SNAPSHOT_SOURCE, type BrowsePage } from "./browse";


/**
 * A page with a few numbered elements. `navigate` maps a ref to the address a
 * click on it leads to; `typed` records what reached each field, which is what
 * the tests check never comes back out.
 */
export function fakePage(start = "https://shop.example.com/") {
  const state = {
    href: start,
    typed: {} as Record<number, string>,
    clicks: [] as number[],
    navigate: {} as Record<number, string>,
    refs: new Set([1, 2, 3, 4]),
    types: { 1: "text", 2: "password" } as Record<number, string>,
    tags: {} as Record<number, string>,
    selected: {} as Record<number, string>,
    options: {} as Record<number, string[]>,
    marked: [] as number[],
    hidden: 0,
    points: [] as Array<[number, number]>,
    ratio: 2,
    uploaded: [] as string[],
    uploadAnswer: "input",
    hooks: [] as string[],
    pickerAnswer: "none",
    dropped: [] as string[],
    marks: [] as string[],
    filledMarked: [] as string[],
    moveOnMark: null as string | null,
    markedSize: 9,
    // ./popups.ts: whether a cover sits over an element, what a box holds after typing, and what a close finds.
    covered: false,
    domClicks: 0,
    held: undefined as number | undefined,
    setDirectly: [] as string[],
    popup: false,
    closeAnswer: "none",
    hideAnswer: "none",
    closeTried: [] as string[],
    moveOnType: null as string | null,
  };
  const url = () => new URL(state.href);
  const page: BrowsePage = {
    async goto(next) {
      state.href = next;
    },
    async evaluate<T>(source: string) {
      if (source === SNAPSHOT_SOURCE) {
        return {
          url: state.href,
          title: "Shop",
          text: "Welcome",
          elements: [
            { ref: 1, kind: "input text", label: "Search", filled: (state.typed[1] ?? "").length > 0 },
            { ref: 2, kind: "input password", label: "Password", filled: (state.typed[2] ?? "").length > 0, value: state.typed[2] },
            { ref: 3, kind: "button", label: "Go" },
            { ref: 4, kind: "link", label: "Local", href: "http://localhost/admin" },
          ],
        } as T;
      }
      if (source.includes("return !!layerAt(")) return state.popup as T;
      if (source.includes("hit.contains(el)")) return state.covered as T;
      if (source.includes("el.click();") && source.includes("el.focus()")) {
        state.domClicks += 1;
        return true as T;
      }
      if (source.includes("return typeof el.value === \"string\" ? el.value.length")) return state.held as T;
      if (source.includes("const value = ") && source.includes("set.set.call(el, value)")) {
        state.setDirectly.push(source);
        return true as T;
      }
      if (source.includes('return "pressed";')) {
        state.closeTried.push(source.includes("!true &&") ? "frame" : "page");
        return state.closeAnswer as T;
      }
      if (source.includes('return hid > 0 ? "hid" : "none"')) return state.hideAnswer as T;
      if (source.includes("devicePixelRatio")) return { ratio: state.ratio, width: 640, height: 430 } as T;
      if (source.includes("location.hostname")) return { href: state.href, host: url().hostname, origin: url().origin } as T;
      const exists = source.match(/^!!document\.querySelector\('\[data-tex-ref="(\d+)"\]'\)$/);
      if (exists) return state.refs.has(Number(exists[1])) as T;
      if (source.includes("window.__texPicker = state")) {
        state.hooks.push(source);
        return undefined as T;
      }
      if (source.startsWith("new Promise((done)") && source.includes("__texPicker")) return state.pickerAnswer as T;
      if (source.includes("box.files[0].size")) return state.markedSize as T;
      if (source.includes(`document.querySelector('[data-tex-file-box=`)) {
        state.filledMarked.push(source);
        return true as T;
      }
      if (source.includes('setAttribute("data-tex-file-box"')) {
        state.marks.push(source);
        if (state.moveOnMark !== null) state.href = state.moveOnMark;
        return state.uploadAnswer as T;
      }
      if (source.includes("new DragEvent(")) {
        state.dropped.push(source);
        return true as T;
      }
      if (source.includes("new DataTransfer()")) {
        state.uploaded.push(source);
        return state.uploadAnswer as T;
      }
      // `fieldIs`: which kind of box the element is, read from the source's own list.
      const kind = source.match(/data-tex-ref="(\d+)"[\s\S]*tagName === "SELECT"\) return ([^;]+);[\s\S]*return (\[[^\]]*\])\.includes\(type\)/);
      if (kind) {
        const ref = Number(kind[1]);
        if (!state.refs.has(ref)) return null as T;
        if (state.tags[ref] === "SELECT") return (kind[2].includes('"select"') ? "select" : null) as T;
        return ((JSON.parse(kind[3]) as string[]).includes(state.types[ref] ?? "") ? "input" : null) as T;
      }
      const marked = source.match(/data-tex-ref="(\d+)"[\s\S]*setAttribute\("data-context-card"/);
      if (marked) {
        state.marked.push(Number(marked[1]));
        return undefined as T;
      }
      if (source.includes("context-hide-cards")) {
        state.hidden += 1;
        return undefined as T;
      }
      // An expiry menu runs the page's own source against a menu of these options (./cardMenus.ts).
      const pick = source.match(/data-tex-ref="(\d+)"[\s\S]*names = \["jan"/);
      if (pick) {
        const ref = Number(pick[1]);
        const el = {
          tagName: "SELECT",
          value: "",
          options: (state.options[ref] ?? []).map((o) => ({ value: o, innerText: o, textContent: o, disabled: false })),
          dispatchEvent: () => true,
        };
        const run = new Function("document", "Event", `return ${source};`);
        const picked = run({ querySelector: () => el }, class {});
        if (picked) state.selected[ref] = el.value;
        return picked as T;
      }
      const cleared = source.match(/data-tex-ref="(\d+)"[\s\S]*dispatchEvent\(new Event\("input"/);
      if (cleared) state.typed[Number(cleared[1])] = "";
      return undefined as T;
    },
    async click(selector) {
      const ref = Number(selector.match(/\d+/)![0]);
      state.clicks.push(ref);
      if (state.navigate[ref]) state.href = state.navigate[ref];
    },
    async type(selector, text) {
      const ref = Number(selector.match(/\d+/)![0]);
      state.typed[ref] = (state.typed[ref] ?? "") + text;
      if (state.moveOnType !== null) state.href = state.moveOnType;
    },
    async select() {
      return [];
    },
    async goBack() {},
    keyboard: { async press() {} },
    mouse: {
      async click(x, y) {
        state.points.push([x, y]);
      },
    },
    async screenshot() {
      return "SHOT";
    },
    async waitForNetworkIdle() {},
  };
  return { page, state };
}
