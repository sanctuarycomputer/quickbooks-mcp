// Sanctuary Computer (quickbooks-mcp-433): the money records' (Purchase, Bill, BillPayment, JournalEntry, Transfer, Deposit, VendorCredit) family of general entities, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot).
// Changed by Sanctuary Computer (quickbooks-mcp-435): filled; `money/tools/` holds each entity's schema and their one build step.
// Changed by Sanctuary Computer (quickbooks-mcp-436): `UNDO_CREATE`, the reversal of a money create (`money/reverse/`).
import type { GeneralEntityDef } from "../family.js";
import type { CreateUndo } from "../undo/index.js";
import { reverseCreate } from "./reverse/index.js";
import { bill, billPayment, deposit, journalEntry, purchase, transfer, vendorCredit } from "./tools/entities.js";

/** Each entity's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const NAMES: readonly string[] = Object.freeze(["Purchase", "Bill", "BillPayment", "JournalEntry", "Transfer", "Deposit", "VendorCredit"]);
export const ENTITIES: readonly GeneralEntityDef[] = Object.freeze([purchase, bill, billPayment, journalEntry, transfer, deposit, vendorCredit]);
/** The undo of a create of these records: one reversing record, or `write:no-reversal` (contract 1.4 §27). */
export const UNDO_CREATE: CreateUndo = reverseCreate;
