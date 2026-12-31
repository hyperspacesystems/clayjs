import { jest } from "@jest/globals";

// Scenario: elem.exec.<name>() runs the attribute <name> as code, and Hyperclay Desktop
// counts that attribute as code only when the page's code names it in a
// literal exec call. In an app window, a name the page builds at run time gets
// one console warning that links to the docs.

afterEach(() => {
  document.body.innerHTML = "";
  delete window.webkit;
  delete window.ran;
});

// Guards: a developer who builds exec names at run time learns, once per name,
// that Hyperclay Desktop cannot see those attributes as code, and one who writes the
// name literally (in a script, in a handler, or in an attribute an exec call
// names) hears nothing. Bugs that fail it: a scan that skips handler
// attributes, so a literal call inside onclick still warns; a scan that does
// not follow a chain; or a warning on every call.
test("only a name no literal exec call names warns, once", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    jest.resetModules();
    const { checkExecName } = await import("../../src/core/exec-check.js");
    document.body.innerHTML =
      '<script>document.querySelector("li").exec.save();</script>' +
      '<button onclick="this.exec[\'remove\']()">x</button>' +
      '<li save="this.exec.archive()" archive="1" remove="2" share="3"></li>';
    expect(checkExecName("save")).toBe(false);
    expect(checkExecName("Remove")).toBe(false);
    expect(checkExecName("archive")).toBe(false);
    expect(checkExecName("onclick")).toBe(false);
    expect(checkExecName("share")).toBe(true);
    expect(checkExecName("share")).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("elem.exec.share()");
    expect(warn.mock.calls[0][0]).toContain("https://clayjs.com/docs/advanced/app-permissions/#calling-attribute-code-with-exec");
  } finally {
    warn.mockRestore();
  }
});

// Guards: the scan walks the page the way Hyperclay Desktop's code fingerprint does:
// a handler inside a template is code, and a SapJS directive outside a sap root
// is not. Bugs that fail it: a scan that stops at template.content, so a
// literal call inside it still warns, or one that treats every sap directive as
// code everywhere, so a plain detail attribute hides the real names.
test("a handler in a template is seen, and a sap directive outside a sap root is not", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    jest.resetModules();
    const { checkExecName } = await import("../../src/core/exec-check.js");
    document.body.innerHTML =
      '<template><button onclick="this.exec.save()">x</button></template>' +
      '<div detail="this.exec.hide()"></div>';
    expect(checkExecName("save")).toBe(false);
    expect(checkExecName("hide")).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("elem.exec.hide()");
  } finally {
    warn.mockRestore();
  }
});

// Guards: elem.exec in a Hyperclay Desktop app window runs the check, and a page in
// a tab never loads it. Bugs that fail it: the exec getter not calling the
// check, or calling it outside app windows.
test("an exec call in an app window runs the check, and nowhere else", async () => {
  const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
  try {
    jest.resetModules();
    await import("../../src/dom/dom-helpers.js");
    document.body.innerHTML = '<li id="tab-row" share="window.ran = (window.ran || 0) + 1"></li>';
    const inTab = "share";
    document.getElementById("tab-row").exec[inTab]();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.ran).toBe(1);
    expect(warn).not.toHaveBeenCalled();

    window.webkit = { messageHandlers: { clay: { postMessage: () => Promise.resolve({ ok: true }) } } };
    document.body.innerHTML = '<li id="app-row" publish="window.ran += 1"></li>';
    const inApp = "publish";
    document.getElementById("app-row").exec[inApp]();
    for (let i = 0; i < 100 && warn.mock.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(window.ran).toBe(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("elem.exec.publish()");
  } finally {
    warn.mockRestore();
  }
});
