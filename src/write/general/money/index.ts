// Sanctuary Computer (quickbooks-mcp-433): the money records' (Purchase, Bill, BillPayment, JournalEntry, Transfer, Deposit, VendorCredit) family of general entities, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot). Empty until 435: `qbo_write` is listed once a family holds an entity.
import type { GeneralEntityDef } from "../family.js";

/** Each entity's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const NAMES: readonly string[] = [];
export const ENTITIES: readonly GeneralEntityDef[] = [];
