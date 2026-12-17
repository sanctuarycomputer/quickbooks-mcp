// Sanctuary Computer (quickbooks-mcp-433): the list records' (Vendor, Customer, Account, Class, Item) family of general entities, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot).
// Changed by Sanctuary Computer (quickbooks-mcp-434): filled; `list/tools/` holds each entity's schema, their one build step, and the
// family's undo of a create, which `registry.ts` hands to `qbo_undo_write`.
import type { GeneralEntityDef } from "../family.js";
import type { CreateUndo } from "../undo/index.js";
import { account, customer, item, klass, vendor } from "./tools/entities.js";
import { undoCreate } from "./tools/undo.js";

/** Each entity's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const NAMES: readonly string[] = Object.freeze(["Vendor", "Customer", "Account", "Class", "Item"]);
export const ENTITIES: readonly GeneralEntityDef[] = Object.freeze([vendor, customer, account, klass, item]);
/** A list record's create is undone by making it inactive (contract §27). */
export const UNDO_CREATE: CreateUndo = undoCreate;
