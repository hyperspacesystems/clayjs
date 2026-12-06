import { jest } from "@jest/globals";
import { onSnapshot, addDocumentTransform, captureForSave } from "../../src/core/snapshot.js";

// onSnapshot and addDocumentTransform return a function that unregisters the callback,
// and take { signal }: an app version that stops takes its save hooks with it.

const capture = () => captureForSave({ emitForSync: false });
const marking = (name) => (clone) => {
  const root = clone.documentElement ?? clone;
  root.querySelector("body")?.setAttribute(name, "");
};

beforeEach(() => {
  document.body.innerHTML = "<p>Hi</p>";
});

test.each([["onSnapshot", onSnapshot], ["addDocumentTransform", addDocumentTransform]])("%s returns a function that unregisters the callback", (_, register) => {
  const off = register(marking("data-hooked"));
  expect(capture()).toContain("data-hooked");
  off();
  expect(capture()).not.toContain("data-hooked");
});

test.each([["onSnapshot", onSnapshot], ["addDocumentTransform", addDocumentTransform]])("%s takes a signal that unregisters the callback when it aborts", (_, register) => {
  const controller = new AbortController();
  register(marking("data-signalled"), { signal: controller.signal });
  expect(capture()).toContain("data-signalled");
  controller.abort();
  expect(capture()).not.toContain("data-signalled");
});

test("a callback given an aborted signal is never registered", () => {
  const controller = new AbortController();
  controller.abort();
  onSnapshot(marking("data-late"), { signal: controller.signal });
  expect(capture()).not.toContain("data-late");
});

test("unregistering a required callback stops it from blocking saves", () => {
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    const off = onSnapshot(() => { throw new Error("broken hook"); }, { required: true });
    expect(() => capture()).toThrow();
    off();
    expect(() => capture()).not.toThrow();
  } finally {
    errors.mockRestore();
  }
});
