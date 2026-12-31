import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ACTIVE_ATTR,
  ACTIVE_ATTR_FORMS,
  ACTIVE_EXACT_ATTRS,
  ACTIVE_TAGS,
  DATA_SCRIPT_TYPES,
  SAP_ATTRS,
  TOOL_CODE_KEYS,
} from "../../src/core/code-attrs.js";

/**
 * Hyperclay Desktop's code fingerprint embeds tests/fixtures/codeset/code-list.json, and ai-edit
 * and page boot read src/core/code-attrs.js to refuse replies or store entries that add
 * code. Both directions must agree: a name in JS only
 * is ignored by the fingerprint, and a name in code-list.json only is accepted by ai-edit.
 * Bugs for the planted checks: adding a prefix to code-list.json and not to code-attrs.js,
 * or adding a key to TOOL_CODE_KEYS only.
 */

const ROOT = path.resolve(new URL("../..", import.meta.url).pathname);
const list = JSON.parse(readFileSync(path.join(ROOT, "tests/fixtures/codeset/code-list.json"), "utf8"));

describe("the fingerprint's code list", () => {
  test("agrees in both directions with every exact active attribute", () => {
    expect([...ACTIVE_EXACT_ATTRS]).toEqual(list.attrExact);
    for (const name of list.attrExact) {
      expect(ACTIVE_ATTR.test(name)).toBe(true);
      expect(ACTIVE_ATTR.test(`${name}-extra`)).toBe(false);
    }
  });

  test("agrees in both directions with every SapJS directive inside a [sap] root", () => {
    expect([...SAP_ATTRS]).toEqual(list.sapAttrs);
  });

  test("agrees in both directions with every handler and directive prefix", () => {
    expect(ACTIVE_ATTR_FORMS).toEqual(list.attrPrefixes);
    for (const prefix of list.attrPrefixes) {
      expect(ACTIVE_ATTR.test(`${prefix}x`)).toBe(true);
    }
  });

  test("agrees in both directions with every active tag and data script type", () => {
    expect([...ACTIVE_TAGS]).toEqual(list.activeTags);
    expect([...DATA_SCRIPT_TYPES]).toEqual(list.dataScriptTypes);
  });

  test("agrees in both directions with every page tool artifact code key", () => {
    expect(TOOL_CODE_KEYS).toEqual(list.toolArtifactKeys);
  });
});
