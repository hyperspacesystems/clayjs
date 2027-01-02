import { COPY } from "./recovery.js";
import { bevelBox, bevelButton, bevelText, setShown } from "../../ui/bevel-controls.js";
import { FONT_MONO } from "../../ui/bevel.js";
import { resolveTheme } from "../../ui/theme.js";
import modal, { SURFACE_THEME } from "../../ui/modal.js";

export async function openRecovery(recovery, { anchor = document.activeElement } = {}) {
  const theme = resolveTheme();
  const box = bevelBox("div", ["display:flex", "flex-direction:column", "gap:16px"], { theme, parts: ["dialog.content"] });
  box.dataset.draftCopies = "";
  const intro = bevelText("p", ["display:block", "margin:0"], "", { theme });
  box.append(intro);
  const status = bevelText("p", ["display:block", "margin:0"], "", { theme });
  status.setAttribute("role", "status");
  const list = bevelBox("ol", ["display:flex", "flex-direction:column", "gap:16px", "padding:0", "margin:0", "list-style:none"], { theme });
  box.append(status, list);
  let busy = false;

  async function draw() {
    // null: this browser gives the page no place to keep anything.
    const rows = (await recovery?.list()) ?? [];
    list.replaceChildren();
    intro.textContent = !recovery ? COPY.blocked : rows.length ? COPY.intro : COPY.none;
    for (const row of rows) {
      const item = bevelBox("li", ["display:flex", "flex-direction:column", "gap:8px"], { theme });
      item.dataset.draftMark = row.mark;
      const date = new Date(row.savedAt);
      const when = Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
      const time = bevelText("time", ["display:block", `font-family:${FONT_MONO}`, "font-size:12px"], when, { theme, role: "mutedText" });
      if (row.savedAt) time.dateTime = row.savedAt;
      const head = bevelBox("div", ["display:flex", "flex-direction:column", "gap:2px"], { theme });
      if (row.title) head.append(bevelText("strong", ["display:block"], row.title, { theme }));
      head.append(time);
      item.append(head);
      const actions = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:8px"], { theme });
      const preview = bevelBox("div", ["display:block"], { theme });
      setShown(preview, false);
      const confirm = bevelBox("div", ["display:flex", "flex-wrap:wrap", "gap:8px", "align-items:center"], { theme });
      setShown(confirm, false);
      const action = (label, fn, options = {}) => {
        const button = bevelButton(label, { small: true, theme, ...options, onClick: async () => {
          if (busy) return;
          busy = true;
          button.setDisabled(true);
          status.textContent = "";
          try { await fn(button); }
          catch (error) { status.textContent = error.message || "That did not work. Try again."; }
          finally { busy = false; button.setDisabled(false); }
        } });
        button.setAttribute("aria-label", `${label}: ${when}`);
        return button;
      };
      const open = action("Preview", () => {
        if (!preview.hidden) { setShown(preview, false); open.setAttribute("aria-expanded", "false"); return; }
        const doc = new DOMParser().parseFromString(recovery.html(row.copy), "text/html");
        for (const el of doc.querySelectorAll('script, meta[http-equiv="refresh" i]')) el.remove();
        for (const el of doc.querySelectorAll("input, textarea, select, button")) el.disabled = true;
        for (const el of doc.querySelectorAll("[contenteditable]")) el.removeAttribute("contenteditable");
        for (const el of doc.querySelectorAll("a, area")) {
          el.removeAttribute("href");
          el.removeAttributeNS("http://www.w3.org/1999/xlink", "href");
          el.removeAttribute("xlink:href");
        }
        const policy = doc.createElement("meta");
        policy.httpEquiv = "Content-Security-Policy";
        policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'";
        doc.head.prepend(policy);
        const frame = bevelBox("iframe", ["display:block", "width:100%", "height:45vh", "border:0"], { theme });
        frame.title = `Preview: ${when}`;
        frame.setAttribute("sandbox", "");
        frame.srcdoc = "<!DOCTYPE html>\n" + doc.documentElement.outerHTML;
        preview.replaceChildren(frame);
        setShown(preview, true);
        open.setAttribute("aria-expanded", "true");
      });
      open.setAttribute("aria-expanded", "false");
      const restore = action("Restore", async () => { await recovery.restore(row.mark); status.textContent = COPY.restored; });
      const download = action("Download", () => recovery.download(row.copy));
      for (const button of [open, restore, download]) button.setDisabled(!row.available);
      const remove = action("Remove", () => { setShown(confirm, true, "flex"); cancel.focus(); });
      const cancel = bevelButton("Cancel", { small: true, theme, onClick: () => { setShown(confirm, false); remove.focus(); } });
      confirm.append(bevelText("p", ["margin:0"], COPY.remove, { theme }), cancel, action("Remove", async () => {
        await recovery.remove(row.mark);
        await draw();
        list.querySelector("button")?.focus();
      }, { variant: "danger" }));
      actions.append(open, restore, download, remove);
      item.append(actions, confirm, preview);
      list.append(item);
    }
  }

  await draw();
  modal.title = COPY.label;
  modal.html = box;
  modal.width = "720px";
  modal[SURFACE_THEME] = theme;
  modal.closeHtml = "x";
  modal.no = "Close";
  modal.onNo(() => anchor?.focus());
  modal.open();
  return box;
}
