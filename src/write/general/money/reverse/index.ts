// Sanctuary Computer (quickbooks-mcp-436): the undo of a money create, contract 1.4 §27 General undo kinds (`reverse`) and Reversals
// (docs/contracts/quickbooks.md in Stacksbot): one reversing record, built from the record as it stands now, dated the original's TxnDate
// and noted with its type, Id and receipt. It decides; path.ts checks, runs the rules on it, sends and receipts. Holds no state.
import type { Refusal } from "../../../pre-send.js";
import type { Rec } from "../../family.js";
import type { UndoGiven } from "../../path.js";
import { listOf, own } from "../../rules/record.js";
import type { CreateUndo } from "../../undo/index.js";
import { deposit, hasSubCent, holdsUnread, journalEntry, LINKED, MALFORMED, NARROWED, purchase, transfer, type Reversal, type RowInput } from "./rows.js";

/** The types with no safe reversal, each with its own by-hand steps (contract 1.4 By-hand steps). */
const NONE: Readonly<Record<string, string>> = Object.freeze({ Bill: "bill", VendorCredit: "vendorcredit", BillPayment: "billpayment" });
const ROWS: Readonly<Record<string, (input: RowInput) => Promise<Reversal | Refusal>>> = Object.freeze({
  JournalEntry: journalEntry,
  Purchase: purchase,
  Transfer: transfer,
  Deposit: deposit,
});

/** Whether a reversal has more lines than one record may hold (contract 1.4 §24 `size`): the limit `rules/line-parts.ts` holds, unexported. */
const isTooLong = ({ Line: lines }: Rec): boolean => listOf(lines).length > 100;

/** Paid, applied or linked since: a `LinkedTxn` on the record or a line, or a `Balance` other than its total. */
function isLinked(stored: Rec): boolean {
  if (listOf(stored.LinkedTxn).length > 0) return true;
  if (listOf(stored.Line).some((line) => listOf(line.LinkedTxn).length > 0)) return true;
  return own(stored, "Balance") !== undefined && stored.Balance !== stored.TotalAmt;
}

/** `qbo_undo_write`'s `reverse`, for every money create: the path gives it no other op. */
export const reverseCreate: CreateUndo = async ({ attempt: { intent }, stored, prefs, readById }: UndoGiven) => {
  const none = own(NONE, intent.entity);
  if (none !== undefined) return { ok: false, reason: "write:no-reversal", detail: { case: none } };
  const row = own(ROWS, intent.entity);
  if (row === undefined || typeof stored.TxnDate !== "string" || typeof stored.Id !== "string") return MALFORMED;
  if (isLinked(stored)) return LINKED;
  if (hasSubCent(stored) || holdsUnread(intent.entity, stored)) return NARROWED;
  const reversal = await row({ stored, prefs, readById });
  if (!reversal.ok) return reversal;
  // `write:size` would speak of the reversal, which the person never sees, and give no by-hand steps (quickbooks-mcp-537).
  if (isTooLong(reversal.fields)) return NARROWED;
  const note = `Reverses ${intent.entity} ${stored.Id} (Stacksbot, ${intent.key})`;
  return { ok: true, entity: reversal.entity, fields: { ...reversal.fields, TxnDate: stored.TxnDate, PrivateNote: note } };
};
