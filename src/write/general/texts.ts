// Sanctuary Computer (quickbooks-mcp-433): the general tools' results, contract 1.4 §23 (docs/contracts/quickbooks.md in Stacksbot): an
// error's free text by reason and case under §14's header block, and a sent write's one `change` line. Categorize's texts stay in
// results.ts: §23 words its own.
// Changed by Sanctuary Computer (quickbooks-mcp-444): the undo entry's reasons and cases (contract 1.4 §27; qbo_undo_write's fixtures).
// Changed by Sanctuary Computer (quickbooks-mcp-530): the `narrowed` by-hand steps name every case 436's reversal rows narrow.
// Changed by Sanctuary Computer (quickbooks-mcp-537): and each part a reversal can't read or carry.
// Changed by Sanctuary Computer (quickbooks-mcp-586): and a part held where its reversal can't carry it, and a missing rate.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { REASON_TEXT } from "../../helpers/tool-result.js";
import { writeError, type Head } from "../results.js";
import { own } from "./rules/record.js";

/** A reason's texts by case, `""` the one any other case takes: a rule's case that says nothing more has no text of its own. */
type Cases = Readonly<{ "": string } & Record<string, string>>;

const TEXTS: Readonly<Record<string, Cases>> = Object.freeze({
  "write:disabled": Object.freeze({ "": "The general switch file is absent; nothing was sent." }),
  "write:sweep": Object.freeze({ "": "The sweep stamp is stale; nothing was sent." }),
  "write:cap": Object.freeze({ "": "The company's general cap is reached; nothing was sent." }),
  "write:query-limit": Object.freeze({ "": "Step 3's settling and the rules' reads needed a 21st query; nothing was sent." }),
  "write:stale": Object.freeze({
    "": "The fetched SyncToken is not the call's; nothing was sent.",
    "after-send": "QuickBooks rejected the SyncToken; nothing was overwritten.",
  }),
  "write:receipt-failed": Object.freeze({
    "": "The receipt command answered not ok; nothing was sent.",
    appended: "Notion refused the intent receipt; nothing was sent.",
    pending: "The receipt command couldn't list pending writes; nothing was sent.",
  }),
  "write:diff": Object.freeze({ "": "The built body differs outside the changed field; nothing was sent." }),
  "write:failed": Object.freeze({ "": "QuickBooks answered the send with another Fault." }),
  "write:unknown": Object.freeze({
    "": "The send had no answer; it will be settled by a later call.",
    "id-mismatch": "QuickBooks answered with another record's Id; writes are switched off; it will be settled by a later call.",
    "id-mismatch-stuck": "QuickBooks answered with another record's Id; this server has stopped the writes whose switch file it couldn't delete until it restarts; it will be settled by a later call.",
    undo: "The attempt it names is still unknown after the settle-first; it will be settled by a later call.",
  }),
  "write:closed": Object.freeze({
    "": "The record's date is on or before the company's close date; nothing was sent.",
    unreadable: "The company's close date can't be read; nothing was sent.",
    "after-send": "QuickBooks answered the send with Fault {code}: the books are closed.",
  }),
  "write:not-found": Object.freeze({
    "": "QuickBooks has no such record; nothing was sent.",
    linked: "A linked transaction isn't one of its type; nothing was sent.",
  }),
  "write:noop": Object.freeze({ "": "Nothing would change; nothing was sent." }),
  "write:already-undone": Object.freeze({
    "": "An undo of this record's create stands; nothing was sent.",
    undo: "Another undo of this attempt stands; nothing was sent.",
  }),
  // The undo entry's (444; contract 1.4 §27), word for word from qbo_undo_write's fixtures but the two no fixture shows.
  "write:busy": Object.freeze({ "": "An update of the same record is open; nothing was sent." }),
  "write:not-sent": Object.freeze({ "": "The receipt's latest outcome isn't sent or sent-diff; nothing was sent." }),
  "write:undo-of-undo": Object.freeze({ "": "The receipt is an undo's: write again instead; nothing was sent." }),
  "write:confirm-id": Object.freeze({ "": "The create was settled by a read and no matching confirm_id was given; nothing was sent." }),
  "write:changed-since": Object.freeze({
    "": "A changed field no longer holds the receipt's after value; nothing was sent.",
    reversal: "The record changed in QuickBooks while its reversal was being prepared; nothing was sent.",
  }),
  "write:no-reversal": Object.freeze({
    "": "Stacksbot can't reverse this record; nothing was sent.",
    bill: "Stacksbot can't reverse a Bill: one record can't close it. In QuickBooks, enter a vendor credit for the bill's amount to the same vendor and apply it to the bill in Pay Bills.",
    billpayment:
      "Stacksbot can't reverse a bill payment: a journal entry doesn't unlink it, so the bill would still show Paid. In QuickBooks, open the bill payment and delete or void it by hand.",
    vendorcredit: "Stacksbot can't reverse a vendor credit. In QuickBooks, enter a bill for the credit's amount to the same vendor and apply the credit to it in Pay Bills.",
    "customer-line":
      "Stacksbot can't reverse this expense: a line names a customer, which a journal entry line can't carry without leaving the expense billable. In QuickBooks, reverse it by hand with the customer named on the line.",
    linked:
      "Stacksbot can't reverse this record: since it was made it has been linked to another transaction or paid in part. In QuickBooks, unlink or unapply it first, then enter the reversing record by hand.",
    narrowed:
      'Stacksbot can\'t reverse this record: it is outside its Reversals row\'s "Only when" (an item-based line or another kind of line its row doesn\'t read, a currency other than the home one, a line on Accounts Payable or Receivable, a customer on an expense account, a payee that isn\'t a vendor or customer, an amount in a fraction of a cent or a total other than what its lines post, an account with no type, a tax part on a journal entry, a line marked billable or billed, a class, location or customer with no id, an amount that can\'t be read in cents, a transfer or cash back below zero, an exchange rate that isn\'t a number, a currency with no code or none in a multi-currency company, a credit or adjusting mark that isn\'t true or false, a project or custom field on the record or a line, a record with too many lines to reverse in one write, a class, location or customer with an id where its reversal can\'t carry it, a record in another currency with no exchange rate, or a purchase with no account, no lines or a payment type with no row). In QuickBooks, enter the reversing record by hand from the record as it stands.',
    "restore-payee":
      "Stacksbot can't put this payee back: the record's earlier payee wasn't a vendor or customer, which the general tools can't name. In QuickBooks, open the record and set the payee back by hand from the receipt's before-values.",
  }),
  "write:size": Object.freeze({
    "": "The record has more than 100 lines; nothing was sent.",
    receipt: "The receipt would be too large for the ledger to list; nothing was sent.",
  }),
  "write:entity": Object.freeze({ "": "This entity or operation isn't one the server writes; nothing was sent." }),
  "write:field": Object.freeze({ "": "A field isn't one the server writes; nothing was sent.", field: "{field} isn't a field the server writes; nothing was sent." }),
  "write:inactive": Object.freeze({
    "": "The record can't be made inactive; nothing was sent.",
    create: "A new record can't be created inactive; nothing was sent.",
    "not-made": "Stacksbot isn't shown to have made this record, so it can't make it inactive; nothing was sent.",
  }),
  "write:account-balance": Object.freeze({ "": "The record's balance isn't 0, so it can't be made inactive; nothing was sent." }),
  "write:account-type": Object.freeze({ "": "An account's type can't be changed; nothing was sent.", changed: "An account's {field} can't be changed; nothing was sent." }),
  "write:item-accounts": Object.freeze({ "": "An item's accounts can't be changed; nothing was sent.", changed: "An item's {field} can't be changed; nothing was sent." }),
  "write:masked": Object.freeze({
    "": "The stored record carries a masked tax identifier; nothing was sent.",
    masked: "The stored record carries {field}, which QuickBooks answers masked; nothing was sent.",
  }),
  "write:line-parts": Object.freeze({
    "": "The stored lines carry a part a replacement would lose; nothing was sent.",
    line: "The stored lines carry {field}, which a replacement would lose; nothing was sent.",
    detail: "The stored lines carry {field}, which a replacement would lose; nothing was sent.",
  }),
  "write:stacks-synced": Object.freeze({
    "": "Stacks depends on this record as it stands; nothing was sent.",
    reference: "A reference names no id, so what Stacks holds can't be checked; nothing was sent.",
    missing: "QuickBooks has no account or bill of an id this write names; nothing was sent.",
    "not-made": "Stacks finds this record by that field, and Stacksbot isn't shown to have made it; nothing was sent.",
    invoiced: "An invoice names this record, and Stacks finds it by that field; nothing was sent.",
    token: "The notes hold a token Stacks reads; nothing was sent.",
    "company-name": "Another customer has this company name, which Stacks finds customers by; nothing was sent.",
    services: "Stacks falls back to the item named Services; nothing was sent.",
    number: "Stacks finds accounts by their number; nothing was sent.",
    numbered: "The account has a number, which Stacks finds it by; nothing was sent.",
    routed: "A recent Stacks bill uses this account; nothing was sent.",
    "vendor-billed": "A Stacks bill names this vendor; nothing was sent.",
    linked: "The record is linked to an invoice or a payment, which Stacks syncs; nothing was sent.",
    "link-type": "A bill payment's line can link only a bill, a vendor credit or a journal entry; nothing was sent.",
    "linked-bill": "A linked bill is one Stacks made; nothing was sent.",
    "doc-number": "Stacks made this bill, or would take it for its own (DocNumber Stacks_…); nothing was sent.",
    "private-note": "This is an intercompany bill Stacks made, or would be taken for one; nothing was sent.",
    receivable: "A line or the record posts to accounts receivable, which Stacks syncs; nothing was sent.",
    "bad-debt": "A deposit on a bad-debt account is how Stacks writes an invoice off; nothing was sent.",
    "vendor-credit": "The vendor has an open Stacks bill the credit could be applied to; nothing was sent.",
    payable: "The vendor has an open Stacks bill a payable posting could be applied to; nothing was sent.",
    "payable-unnamed": "A posting to accounts payable names no vendor; nothing was sent.",
    overpaid: "The payment is more than its bills, and the vendor has an open Stacks bill; nothing was sent.",
  }),
  // After the capability or the guard refused a recorded intent: 286's text, as categorize answers (results.ts).
  "fork-error": Object.freeze({ "": REASON_TEXT["fork-error"] }),
});

/**
 * A general tool's `write:` error (or `fork-error`): the header block results.ts writes, then the case's text, its `{code}` (QuickBooks'
 * Fault code) or `{field}` (the rule's) filled in. A reason with no text, or a slot not given, is a bug: it throws.
 */
export function generalError(reason: string, kase: string, head: Partial<Head>, slots: { code?: string; field?: string } = {}): CallToolResult {
  const cases = own(TEXTS, reason);
  if (cases === undefined) throw new TypeError(`texts: no text for ${reason}`);
  const form = own(cases, kase) ?? cases[""];
  const free = form.replace(/\{(code|field)\}/g, (_, slot: "code" | "field") => {
    const value = slots[slot];
    if (value === undefined) throw new TypeError(`texts: ${reason} ${kase} needs ${slot}`);
    return value;
  });
  return writeError(reason, head, free);
}

/** General change result's keys but `recorded`, which the outcome's answer gives. */
export type GeneralChange = {
  result: "sent" | "sent-diff";
  receipt: string;
  company: string;
  entity: string;
  op: "create" | "update" | "inactivate" | "restore" | "reverse";
  id: string;
  sync_token: string;
  fields: readonly string[];
  undo_of: string | null;
  settled_by: "read" | null;
  diff: readonly string[] | null;
  note: null;
  writes_off: boolean;
};

/** A sent write: one JSON line, exactly General change result's keys, in its order. */
export function generalChange(item: GeneralChange, head: { recorded: "notion" | "ledger" | "none" }): CallToolResult {
  const line = {
    result: item.result,
    receipt: item.receipt,
    company: item.company, // the call's company, as the path was given it
    entity: item.entity,
    op: item.op,
    id: item.id,
    sync_token: item.sync_token,
    fields: item.fields,
    undo_of: item.undo_of,
    settled_by: item.settled_by,
    diff: item.diff,
    note: item.note,
    writes_off: item.writes_off,
    recorded: head.recorded,
  };
  return { content: [{ type: "text", text: JSON.stringify(line) }] };
}
