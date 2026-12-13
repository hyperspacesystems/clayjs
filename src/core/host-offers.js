import { hostMeta } from "./host-meta.js";

// What the host offers an edit session beyond the page's own plugin list: when it lists an
// ai-edit helper, the comment-to-edit tool loads without the page naming it. A page that
// excludes ai-edit or the wire keeps its choice. Resolves to null, or to the step that loads
// the offer once boot's own late plugins are in.
export async function offeredPlugins(params) {
  const excluded = (params.get("exclude") || "").split(",").map((name) => name.trim());
  if (excluded.includes("ai-edit") || excluded.includes("wire")) return null;
  const meta = await hostMeta();
  const helpers = meta.document?.helpers;
  const listed = meta.extensions.includes("wire") && Array.isArray(helpers) &&
    helpers.some((helper) => helper?.name === "ai-edit" && (helper.state === "ready" || helper.state === "unavailable"));
  if (!listed) return null;
  return (loadLate, editMode) => {
    const clay = window.clay;
    const names = [clay.wire ? null : "wire", clay.aiEdit ? null : "ai-edit"].filter(Boolean);
    if (!names.length) return;
    // The menu offers AI editing by what editPlugins names, so the offer joins both lists.
    for (const key of ["plugins", "editPlugins"]) {
      const list = clay[key];
      if (Array.isArray(list)) clay[key] = Object.freeze([...list, ...names.filter((name) => !list.includes(name))]);
    }
    // The loader's own paths, named here so this chunk does not pull the loader's tables apart.
    return loadLate(names.map((name) => `plugins/${name}.js`), editMode);
  };
}
