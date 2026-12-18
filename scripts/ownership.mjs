// Which built modules belong to one swappable plugin alone. A plugin in SWAPS can run a
// new copy of its own modules in an open tab when ClayJS's code changes
// (src/lib/runtime-swap.js), so the build names the modules nothing else reaches. Everything another root reaches, and every vendor bundle, stays
// one copy: a second copy of save, live sync, Yjs or ProseMirror would split their state.

// Swappable plugins by swap name, as logical paths. The build writes this into
// manifest.json (`swap`), so the tab reads it there and no page downloads it.
export const SWAPS = { "clay:blockeditor": ["plugins/page.js", "plugins/page-view.js"] };

const isVendor = (module) => /(^|\/)(vendor|node_modules)\//.test(module);

/**
 * The modules only `swapRoots` reach. `inputs` is esbuild's metafile.inputs (paths from
 * the build root, "src/plugins/page.js"); `roots` is every module something loads by
 * name. A walk from the other roots stops at the swap roots, so the loader's thunk for
 * plugins/page.js does not make the Block editor's modules shared.
 */
export function ownedModules(inputs, roots, swapRoots) {
  const edges = new Map(Object.entries(inputs).map(([file, input]) => [file, (input.imports ?? []).filter((i) => !i.external).map((i) => i.path)]));
  const reach = (from, stop) => {
    const seen = new Set();
    const stack = [...from];
    while (stack.length) {
      const file = stack.pop();
      if (seen.has(file) || stop.has(file)) continue;
      seen.add(file);
      stack.push(...(edges.get(file) ?? []));
    }
    return seen;
  };
  const swap = new Set(swapRoots);
  const outside = reach(roots.filter((root) => !swap.has(root)), swap);
  return new Set([...reach(swapRoots, new Set())].filter((module) => !outside.has(module) && !isVendor(module)));
}
