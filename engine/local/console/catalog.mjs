// Reserve real handles before assigning display handles to device-only workspaces.
export function localContexts(spaces) {
  const used = new Set(spaces.map((space) => space.slug).filter(Boolean));
  return spaces.map((space) => {
    const base =
      space.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "local";
    let slug = base;
    for (let i = 2; used.has(slug); i++) slug = base + "-" + i;
    if (!space.slug) used.add(slug);
    return {
      id: space.id,
      slug: space.slug || slug,
      displayName: space.name,
      role: "owner",
      kind: "shared",
      status: "ok",
    };
  });
}

export function selectWorkspace(spaces, selected, requested) {
  return spaces.find((x) => x.id === (requested ?? selected)) || spaces[0];
}
