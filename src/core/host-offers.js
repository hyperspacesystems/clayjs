import { hostMeta } from "./host-meta.js";

// The plugins the host offers an edit session beyond the page's own list: when it lists an
// ai-edit helper, the comment-to-edit tool and the wire it talks over. A page that excludes
// ai-edit or the wire keeps its choice.
export async function offeredPlugins(params) {
  const excluded = (params.get("exclude") || "").split(",").map((name) => name.trim());
  if (excluded.includes("ai-edit") || excluded.includes("wire")) return [];
  const meta = await hostMeta();
  const helpers = meta.document?.helpers;
  const listed = meta.extensions.includes("wire") && Array.isArray(helpers) &&
    helpers.some((helper) => helper?.name === "ai-edit" && (helper.state === "ready" || helper.state === "unavailable"));
  return listed ? ["wire", "ai-edit"] : [];
}

// What the loader runs once the host answered: the offered plugins join the plans they
// belong to (this boot's plan on an edit boot, and a live switch's edit plan), so the late
// tail, a live entry and its exit treat them as if the page had named them, and the menu
// finds them in editPlugins when it mounts.
export async function offer(params) {
  const names = await offeredPlugins(params);
  return (plan, editing, isEditMode) => {
    if (!names.length) return;
    // The loader's own paths, named here so this chunk does not pull in the loader's tables.
    const paths = names.map((name) => `plugins/${name}.js`);
    for (const target of [isEditMode ? plan : null, editing]) {
      if (!target) continue;
      for (const path of paths) if (!target.plugins.includes(path) && !target.late.includes(path)) target.late.push(path);
    }
    const add = (list) => Object.freeze([...(list ?? []), ...names.filter((name) => !list?.includes(name))]);
    if (isEditMode) window.clay.plugins = add(window.clay.plugins);
    window.clay.editPlugins = add(window.clay.editPlugins);
  };
}
