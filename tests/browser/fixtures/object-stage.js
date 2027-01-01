import { createCommands } from '../../../src/appkit/commands.js';
import { LAYER_CSS, createObjectLayer } from '../../../src/appkit/objects/layer.js';

// A small app around the object layer, for tests/browser/app-objects.test.js and the page a person can
// try by hand (tests/manual/objects.html): it keeps its things in memory and does what it is told.
//   things   { id: { x, y, w, h, r, html, locked, group, ratio, line } } on a stage of 1280 by 720
export function mountObjectStage(parent, { things, zoom = 0.5, left = 100, top = 80 }) {
  const root = parent.appendChild(document.createElement('div'));
  root.innerHTML = `<style>
    .stage, .overlay { position: absolute; left: ${left}px; top: ${top}px; }
    .stage { width: 1280px; height: 720px; transform-origin: 0 0; background: #F6F7F9; touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .stage > * { position: absolute; box-sizing: border-box; margin: 0; background: #C9D8D4; font: 28px/1.3 sans-serif; overflow: hidden; }
    .stage [contenteditable] { user-select: text; -webkit-user-select: text; }
    .overlay { width: ${1280 * zoom}px; height: ${720 * zoom}px; pointer-events: none; }
    ${LAYER_CSS}</style>
    <div class="stage" tabindex="0" style="transform: scale(${zoom})"></div><div class="overlay"></div>`;
  const [, stage, overlay] = root.children;
  const model = new Map(Object.entries(things).map(([id, { x, y, w, h, r = 0, html = '', ...rest }]) => {
    const el = stage.appendChild(document.createElement('div'));
    el.innerHTML = html;
    return [id, { id, el, locked: false, group: null, ratio: false, ...rest, box: { x, y, w, h, r } }];
  }));
  const log = [];
  let order = [...model.keys()];
  let groups = 0;

  function show(boxes) {
    order.forEach((id, i) => {
      const { el, box } = model.get(id);
      const { x, y, w, h, r } = boxes[id] ?? box;
      Object.assign(el.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', rotate: r + 'deg', zIndex: i });
    });
  }
  function commit(changes, how) {
    log.push({ how, changes });
    for (const { id, after, box, ...props } of changes) {
      const one = model.get(id);
      Object.assign(one, props, { box: { ...one.box, ...box } });
      if (after === undefined) continue;
      order = order.filter((one) => one !== id);
      order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id);
    }
    show({});
  }
  function open(id) {
    const one = model.get(id);
    const type = (on) => {
      one.open = on;
      one.el.contentEditable = on ? 'true' : 'inherit';
      layer.refresh();
    };
    type(true);
    one.el.focus();
    one.el.addEventListener('blur', () => type(false), { once: true });
  }

  const commands = createCommands();
  show({});
  const layer = createObjectLayer({
    stage,
    overlay,
    objects: () => order.map((id) => model.get(id)),
    box: (id) => model.get(id).box,
    frame: () => ({ x: 0, y: 0, w: 1280, h: 720, r: 0 }),
    toStage(clientX, clientY) {
      const at = stage.getBoundingClientRect();
      return { x: (clientX - at.left) / zoom, y: (clientY - at.top) / zoom };
    },
    preview: show,
    commit,
    open,
    commands,
    newGroup: () => 'group-' + ++groups,
    onChange: () => commands.refresh(),
  });
  root.addEventListener('keydown', (event) => {
    if (!event.target.isContentEditable) commands.handleKey(event);
  });
  return { root, stage, overlay, layer, commands, log, el: (id) => model.get(id).el, box: (id) => model.get(id).box, order: () => order, remove: () => (layer.dispose(), root.remove()) };
}
