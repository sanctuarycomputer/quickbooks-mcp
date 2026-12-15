// Sanctuary Computer (quickbooks-mcp-433): the money records' (Purchase, Bill, BillPayment, JournalEntry, Transfer, Deposit, VendorCredit) family of general entities, contract 1.4 §22
// (docs/contracts/quickbooks.md in Stacksbot). Filled by 435: `money/tools/` holds each entity's schema and their one build step.
import type { GeneralEntityDef } from "../family.js";
import { bill, billPayment, deposit, journalEntry, purchase, transfer, vendorCredit } from "./tools/entities.js";

/** Each entity's name, written out, so start refuses one that arrives or leaves unnoticed. */
export const NAMES: readonly string[] = Object.freeze(["Purchase", "Bill", "BillPayment", "JournalEntry", "Transfer", "Deposit", "VendorCredit"]);
export const ENTITIES: readonly GeneralEntityDef[] = Object.freeze([purchase, bill, billPayment, journalEntry, transfer, deposit, vendorCredit]);
