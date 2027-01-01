/**
 * `write_note`'s `images` argument: an agent attaching a picture to a note.
 *
 * What has to hold: the bytes land in the opaque store under a content-hashed
 * leaf, the note embeds that leaf and never the bytes or a remote URL, the
 * image comes back out through `read_image` via the note, and nothing is
 * fetched or stored for a write that was going to be refused.
 */
import { check, call, contextStore } from "./harness.mjs";
import { PAGE_SKILL_STAMP } from "../src/pageSkill.js";

// A real PNG signature followed by bytes that are not valid UTF-8, so a
// pipeline that turned the bytes into text would fail the round trip.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0xc0, 0x80, 0x07]);
const PNG_B64 = Buffer.from(PNG).toString("base64");
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

const text = (result) => result.content?.[0]?.text ?? "";
const leafIn = (result) => text(result).match(/upload-[0-9a-f]{16}\.(png|jpg|gif|webp|heic|heif)/)?.[0];

async function storedBytes(key) {
  const object = await contextStore.get(key);
  return object ? new Uint8Array(await object.arrayBuffer()) : null;
}

async function noteText(path) {
  const object = await contextStore.get(path);
  return object ? await object.text() : null;
}

/** Serve `routes` for their exact URLs, and hand everything else to the real stub. */
function withFetch(routes, run) {
  const prior = globalThis.fetch;
  const requested = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    if (Object.hasOwn(routes, url)) {
      requested.push(url);
      return routes[url]();
    }
    if (/^https:\/\/[a-z.]+\.example\//.test(url)) {
      requested.push(url);
      return new Response("no route", { status: 404 });
    }
    return prior(input, init);
  };
  return run(requested).finally(() => {
    globalThis.fetch = prior;
  });
}

/** A PDF beside the pictures (`notes/notePdfs.js`): kept whole, linked by name, never read. */
async function pdfChecks() {
  const PDF = new Uint8Array([...new TextEncoder().encode("%PDF-1.7\n"), 0xff, 0xfe, 0x00, 0x80]);
  const data = Buffer.from(PDF).toString("base64");
  const path = "1-projects/portable/shot-list.md";
  const leafOf = (result) => text(result).match(/file-[0-9a-f]{32}\.pdf/)?.[0];
  const made = await call("priv-token", "write_note", {
    path,
    content: "# Shots\n\n- [more detailed list](<Full list.pdf>)\n- [again](Full%20list.pdf)\n- ![[Full list.pdf]]\n",
    images: [{ name: "Full list.pdf", data }],
  });
  const leaf = leafOf(made);
  const body = await noteText(path);
  check("a PDF attached to a write is kept byte for byte", !made.isError && Buffer.from((await storedBytes(`.context/assets/images/${leaf}`)) ?? []).equals(Buffer.from(PDF)));
  check("...and every link of its name points at the kept copy", body.includes(`- [more detailed list](<${leaf}>)\n- [again](${leaf})\n- ![[${leaf}|Full list.pdf]]`));
  const forms = await call("priv-token", "write_note", { path: "1-projects/portable/shot-list-6.md", content: '[a](<Full list.pdf> "The list") [b](Full%20list.pdf#page=2) [c](Full list.pdf)\n', images: [{ name: "Full list.pdf", data }] });
  check("a PDF's link keeps its title and its page, and one with a bare space works", !forms.isError && (await noteText("1-projects/portable/shot-list-6.md")).trim() === `[a](<${leaf}> "The list") [b](${leaf}#page=2) [c](${leaf})`);
  const bracketed = await call("priv-token", "write_note", { path: "1-projects/portable/shot-list-7.md", content: "[x](report(1).pdf)\n", images: [{ name: "report(1).pdf", data }] });
  check("a PDF named with brackets is linked where it was written", !bracketed.isError && (await noteText("1-projects/portable/shot-list-7.md")).trim() === `[x](${leaf})`);
  const loose = "1-projects/portable/shot-list-2.md";
  const added = await call("priv-token", "write_note", { path: loose, content: "# Shots\n", images: [{ name: "b.pdf", data: `data:application/pdf;base64,${data}` }] });
  check("a PDF the note doesn't link is linked at the end", !added.isError && (await noteText(loose)).endsWith(`\n\n[b.pdf](${leaf})\n`));
  const both = await call("priv-token", "write_note", { path: "1-projects/portable/shot-list-3.md", content: "![[a.png]] [x](b.pdf)\n", images: [{ name: "a.png", data: PNG_B64 }, { name: "b.pdf", data }] });
  check("a picture and a PDF go in one save", !both.isError && leafIn(both) && leafOf(both) === leaf && (await noteText("1-projects/portable/shot-list-3.md")).includes(`![[${leafIn(both)}]] [x](${leaf})`));
  const tooBig = Buffer.concat([Buffer.from(PDF), Buffer.alloc(11 * 1024 * 1024)]).toString("base64");
  const refused = await call("priv-token", "write_note", { path: "1-projects/portable/shot-list-4.md", content: "x", images: [{ name: "c.pdf", data: tooBig }] });
  check("a PDF over 11 MB is refused with the real limit, and nothing is written", refused.isError && text(refused).includes("11534336") && (await noteText("1-projects/portable/shot-list-4.md")) === null);
  const cut = await call("priv-token", "write_note", { path: "1-projects/portable/shot-list-5.md", content: "x", images: [{ name: "d.pdf", data: `${data.slice(0, 9)}*` }] });
  check("base64 cut short is refused, never stored as half a PDF", cut.isError && (await noteText("1-projects/portable/shot-list-5.md")) === null);
}

export async function runUploadedImageChecks() {
  await pdfChecks();
  // -- base64, embedded by name
  const written = await call("priv-token", "write_note", {
    path: "1-projects/portable/diagram-note.md",
    content: "# Diagram\n\nHere it is:\n\n![[chart.png|480]]\n\nAnd ![inline](chart.png) too.\n",
    images: [{ name: "chart.png", data: PNG_B64 }],
  });
  const leaf = leafIn(written);
  check("write_note with a base64 image succeeds and names the stored leaf", !written.isError && Boolean(leaf));
  const iconPath = "1-projects/portable/weekly.md";
  const iconNote = await call("priv-token", "write_note", {
    path: iconPath,
    content: '---\nimage: cover.jpg\nfavicon: "weekly icon.png"\n---\n# Weekly\n',
    images: [{ name: "weekly icon.png", data: PNG_B64 }],
  });
  check("a note favicon uses the stored leaf without appending a picture or replacing the preview",
    !iconNote.isError && (await noteText(iconPath)) === `---\nimage: cover.jpg\nfavicon: "${leaf}"\n---\n# Weekly\n`);
  const examplePath = "1-projects/portable/example.md";
  const example = "---\n---\nfavicon: icon.png\n---";
  await call("priv-token", "write_note", {
    path: examplePath, content: example, images: [{ name: "icon.png", data: PNG_B64 }],
  });
  check("favicon examples outside frontmatter leave ordinary attachment handling alone",
    (await noteText(examplePath)) === `${example}\n\n![[${leaf}]]\n`);
  // A client that sends every field it is shown, the unused ones as "" (a Grok bot's logo, 2026-11-25).
  const blanks = await call("priv-token", "write_note", {
    path: "1-projects/portable/blank-fields.md",
    content: "# Logo\n\n![[logo.png]]\n",
    images: [{ name: "logo.png", data: PNG_B64, url: "", sha256: "" }],
  });
  check("an image's empty url and sha256 read as absent beside its data", !blanks.isError && Boolean(leafIn(blanks)));
  const stored = await storedBytes(`.context/assets/images/${leaf}`);
  check(
    "the bytes are stored in the opaque image store, byte for byte",
    stored !== null && Buffer.from(stored).equals(Buffer.from(PNG))
  );
  const body = await noteText("1-projects/portable/diagram-note.md");
  check(
    "every embed of the placeholder now points at the stored leaf, keeping its width and link style",
    body?.includes(`![[${leaf}|480]]`) && body?.includes(`![inline](${leaf})`) && !body?.includes("chart.png")
  );
  check("the note never carries the image bytes", !body?.includes(PNG_B64) && !body?.includes("data:"));
  const readBack = await call("priv-token", "read_image", {
    note: "1-projects/portable/diagram-note.md",
    image: leaf,
  });
  check(
    "the attached image reads back through read_image via its note",
    readBack.content?.find((block) => block.type === "image")?.data === PNG_B64
  );

  // -- content-addressed: the same bytes are one object
  const again = await call("priv-token", "write_note", {
    path: "1-projects/portable/diagram-note-2.md",
    content: "# Same picture\n",
    images: [{ name: "same.png", data: `data:image/png;base64,${PNG_B64}`, alt: "the [same] chart" }],
  });
  check("the same image attached again is the same leaf", leafIn(again) === leaf);
  check(
    "an image the content does not embed is appended, with its alt text made safe for the link",
    (await noteText("1-projects/portable/diagram-note-2.md"))?.endsWith(`![[${leaf}|the  same  chart]]\n`)
  );

  // -- a label saying where a picture came from travels in the note, as the embed's title
  const labelled = await call("priv-token", "write_note", {
    path: "1-projects/portable/labelled.md",
    content: '# Work\n\n![The studio](studio.png)\n\n![Kept](studio.png "already titled")\n',
    images: [
      { name: "studio.png", data: PNG_B64, label: 'original "photograph"' },
      { name: "concept.jpg", data: Buffer.from(JPEG).toString("base64"), alt: "Concept", label: "AI-assisted concept" },
    ],
  });
  const labelledBody = await noteText("1-projects/portable/labelled.md");
  const conceptLeaf = text(labelled).match(/concept\.jpg → (upload-[0-9a-f]{16}\.jpg)/)?.[1];
  check(
    "a labelled picture's embed carries the label as its title, made safe, and an existing title is kept",
    !labelled.isError &&
      labelledBody?.includes(`![The studio](${leaf} "original photograph")`) &&
      labelledBody?.includes(`![Kept](${leaf} "already titled")`)
  );
  check(
    "a labelled picture the content does not embed is appended with its label",
    Boolean(conceptLeaf) && labelledBody?.endsWith(`![Concept](${conceptLeaf} "AI-assisted concept")\n`)
  );
  const wikiLabel = await call("priv-token", "write_note", {
    path: "1-projects/portable/wiki-label.md",
    content: "![[shot.png]]\n",
    images: [{ name: "shot.png", data: PNG_B64, label: "early draft" }],
  });
  check(
    "a label on a picture embedded as ![[name]] is refused with the form that keeps it",
    wikiLabel.isError && /!\[alt\]\(shot\.png\)/.test(text(wikiLabel)) &&
      (await noteText("1-projects/portable/wiki-label.md")) === null
  );
  const codeLabel = await call("priv-token", "write_note", {
    path: "1-projects/portable/code-label.html.md",
    content: '```html\n<img src="mark.png" alt="Mark">\n```\n',
    images: [{ name: "mark.png", data: PNG_B64, label: "original drawing" }],
  });
  check(
    "a labelled picture named only in code is stored, and the answer says the label was not kept",
    !codeLabel.isError && /label .*not kept/i.test(text(codeLabel))
  );

  // -- a picture an HTML layout or a stylesheet names, the way a site's code notes do
  const layout = await call("priv-token", "write_note", {
    path: "1-projects/portable/layout.html.md",
    content: [
      "The site's frame.",
      "",
      "```html",
      '<header><img src="logo.png" alt="Logo"><img src="./logo.png"><img src="big-logo.png"></header>',
      "<div class=\"hero\" style=\"background: url('hero.jpg')\"></div>",
      "```",
      "",
      "```css",
      ".hero { background-image: url(hero.jpg); } .alt { background: url( \"hero.jpg\" ); }",
      "```",
      "",
    ].join("\n"),
    images: [
      { name: "logo.png", data: PNG_B64 },
      { name: "hero.jpg", data: Buffer.from(JPEG).toString("base64") },
    ],
  });
  const layoutBody = await noteText("1-projects/portable/layout.html.md");
  const heroLeaf = text(layout).match(/hero\.jpg → (upload-[0-9a-f]{16}\.jpg)/)?.[1];
  check(
    "an img src naming an attached picture points at the stored copy, and only an exact name does",
    !layout.isError &&
      layoutBody?.includes(`<img src="${leaf}" alt="Logo">`) &&
      layoutBody?.includes(`<img src="./${leaf}">`) &&
      layoutBody?.includes('<img src="big-logo.png">')
  );
  check(
    "a url() naming an attached picture points at the stored copy, quoted or not",
    Boolean(heroLeaf) &&
      layoutBody?.includes(`url('${heroLeaf}')`) &&
      layoutBody?.includes(`url(${heroLeaf})`) &&
      layoutBody?.includes(`url( "${heroLeaf}" )`) &&
      !layoutBody?.includes("hero.jpg")
  );
  check(
    "a picture the code already names is not also appended as a Markdown embed",
    !layoutBody?.includes("![[")
  );

  // -- a page names its pictures in fields: photo:, photos:, cover:, map:
  const pageWrite = await call("priv-token", "write_note", {
    path: "1-projects/portable/venues.page.md",
    content: [
      "---",
      `skill: ${PAGE_SKILL_STAMP}`,
      "cover: logo.png",
      "image: logo.png",
      "favicon: logo.png",
      "drawing: logo.png",
      "drawing-dark: ./logo.png",
      "---",
      "# Venues",
      "",
      "```places Rooms",
      "- The Stand: 116 E 16th St",
      "  photos: ./logo.png, other.png",
      "```",
      "",
    ].join("\n"),
    images: [{ name: "logo.png", data: PNG_B64 }],
  });
  const pageBody = await noteText("1-projects/portable/venues.page.md");
  check(
    "a page's photo fields naming an attached picture point at the stored copy, and nothing is appended",
    !pageWrite.isError &&
      pageBody?.includes(`cover: ${leaf}\n`) &&
      pageBody?.includes(`image: ${leaf}\n`) &&
      pageBody?.includes(`favicon: ${leaf}\n`) &&
      // Tex's drawing of a page (`docs/decisions/app-and-console/page-drawings.md`) is named the same way.
      pageBody?.includes(`drawing: ${leaf}\n`) &&
      pageBody?.includes(`drawing-dark: ${leaf}\n`) &&
      pageBody?.includes(`  photos: ${leaf}, other.png\n`) &&
      !pageBody?.includes("![[")
  );

  // -- the type comes from the bytes
  const lying = await call("priv-token", "write_note", {
    path: "1-projects/portable/svg-note.md",
    content: "![[x.png]]\n",
    images: [{ name: "x.png", data: `data:image/png;base64,${Buffer.from(SVG).toString("base64")}` }],
  });
  check(
    "an SVG declared as PNG is refused, and the note is not written",
    lying.isError === true &&
      text(lying).includes("SVG is never stored") &&
      (await noteText("1-projects/portable/svg-note.md")) === null
  );
  const jpeg = await call("priv-token", "write_note", {
    path: "1-projects/portable/photo-note.md",
    content: "![[photo.png]]\n",
    images: [{ name: "photo.png", data: Buffer.from(JPEG).toString("base64") }],
  });
  check("a JPEG named .png is stored as the JPEG it is", leafIn(jpeg)?.endsWith(".jpg"));

  for (const [label, images, expected] of [
    ["neither data nor url", [{ name: "a.png" }], "exactly one of data"],
    ["both data and url", [{ name: "a.png", data: PNG_B64, url: "https://img.example/a.png" }], "exactly one of data"],
    ["junk base64", [{ name: "a.png", data: "not base64!!" }], "must be base64"],
    ["a name that would break the link", [{ name: "a]].png", data: PNG_B64 }], "name must be"],
    ["two images with one name", [{ name: "a.png", data: PNG_B64 }, { name: "a.png", data: PNG_B64 }], "two images are named"],
    ["too many images", Array.from({ length: 11 }, (_, i) => ({ name: `a${i}.png`, data: PNG_B64 })), "10"],
    ["too large", [{ name: "a.png", data: "A".repeat(7_000_000) }], "5000000"],
    [
      "too large together",
      Array.from({ length: 4 }, (_, i) => ({ name: `big${i}.png`, data: Buffer.concat([Buffer.from(PNG), Buffer.alloc(4_000_000 + i)]).toString("base64") })),
      "split them across writes",
    ],
  ]) {
    const refused = await call("priv-token", "write_note", {
      path: "1-projects/portable/refused-image.md",
      content: "x\n",
      images,
    });
    check(`images: ${label} is refused`, refused.isError === true && text(refused).includes(expected));
  }
  check("no refused image write created its note", (await noteText("1-projects/portable/refused-image.md")) === null);

  // -- permission first: a refused write stores and fetches nothing
  await withFetch(
    { "https://img.example/private.png": () => new Response(PNG, { status: 200 }) },
    async (requested) => {
      const denied = await call("team-token", "write_note", {
        path: "1-projects/secret-thing/team-cannot-write.md",
        content: "![[p.png]]\n",
        images: [{ name: "p.png", url: "https://img.example/private.png" }],
      });
      check(
        "a team connection refused a private destination fetched nothing",
        denied.isError === true && requested.length === 0
      );
    }
  );

  // -- url: fetched once, stored, embedded as the workspace copy
  await withFetch(
    {
      "https://img.example/logo.png": () => new Response(PNG, { status: 200, headers: { "content-type": "image/png" } }),
      "https://img.example/moved.png": () =>
        new Response(null, { status: 302, headers: { location: "/logo.png" } }),
      "https://img.example/downgrade.png": () =>
        new Response(null, { status: 302, headers: { location: "http://img.example/logo.png" } }),
      "https://img.example/page.html": () =>
        new Response("<html><body>hi</body></html>", { status: 200, headers: { "content-type": "image/png" } }),
      "https://img.example/huge.png": () =>
        new Response(new Uint8Array(6_000_000), { status: 200 }),
    },
    async (requested) => {
      const fromUrl = await call("team-token", "write_note", {
        path: "1-projects/portable/from-url.md",
        content: "# Logo\n\n![logo](logo.png)\n",
        images: [{ name: "logo.png", url: "https://img.example/logo.png" }],
      });
      const urlBody = await noteText("1-projects/portable/from-url.md");
      check(
        "a url image is fetched, stored, and embedded as the workspace copy",
        !fromUrl.isError && leafIn(fromUrl) === leaf && urlBody?.includes(`![logo](${leaf})`)
      );
      check("the note never names the remote host", !urlBody?.includes("img.example"));
      const redirected = await call("team-token", "write_note", {
        path: "1-projects/portable/from-redirect.md",
        content: "![[m.png]]\n",
        images: [{ name: "m.png", url: "https://img.example/moved.png" }],
      });
      check("a same-scheme redirect is followed", !redirected.isError && leafIn(redirected) === leaf);
      for (const [label, url, expected] of [
        ["plain http", "http://img.example/logo.png", "https address"],
        ["a url with a password", "https://user:pw@img.example/logo.png", "https address"],
        ["a non-default port", "https://img.example:8443/logo.png", "https address"],
        ["localhost", "https://localhost/logo.png", "https address"],
        ["an IP address", "https://127.0.0.1/logo.png", "https address"],
        ["an IPv6 address", "https://[::1]/logo.png", "https address"],
        ["a redirect down to http", "https://img.example/downgrade.png", "redirected"],
        ["a page served as image/png", "https://img.example/page.html", "not a PNG"],
        ["an image over the ceiling", "https://img.example/huge.png", "larger than"],
        ["a url that is not found", "https://img.example/missing.png", "404"],
      ]) {
        const refused = await call("team-token", "write_note", {
          path: "1-projects/portable/refused-url.md",
          content: "x\n",
          images: [{ name: "u.png", url }],
        });
        check(`url: ${label} is refused`, refused.isError === true && text(refused).includes(expected));
      }
      check(
        "a refused scheme or host was never requested",
        !requested.some((url) => url.startsWith("http:") || url.includes("localhost") || url.includes(":8443") || url.includes("127.0.0.1") || url.includes("[::1]"))
      );
    }
  );

  // -- an encrypted note refuses an attachment, as a paste does
  await contextStore.put(
    "1-projects/portable/sealed.md",
    "---\ncontext_encryption: v1\n---\nciphertext\n"
  );
  const sealed = await contextStore.get("1-projects/portable/sealed.md");
  const onSealed = await call("priv-token", "write_note", {
    path: "1-projects/portable/sealed.md",
    content: "![[s.png]]\n",
    expected_etag: sealed.etag,
    images: [{ name: "s.png", data: PNG_B64 }],
  });
  check(
    "an encrypted note refuses an attached image before anything is stored",
    onSealed.isError === true && text(onSealed).includes("encrypted")
  );
}
