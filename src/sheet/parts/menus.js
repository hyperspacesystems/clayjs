import { buildMenus } from "../../appkit/menus.js";
import { sheetParts } from "./kit.js";

// Sheet's menu bar: File to Help.
sheetParts.set("menus", (kit) => buildMenus({ ...kit, label: "Sheet menus" }));
