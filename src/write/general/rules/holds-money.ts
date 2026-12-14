// Sanctuary Computer (quickbooks-mcp-442): the Stacks holds on money records, contract 1.4 §24 Stacks holds, each `write:stacks-synced`.
import { prop, type RuleAnswer } from "../../rules.js";
import { isMoney, listOf, look, own, records, refKey, refuse, text } from "./record.js";
import type { GeneralWrite, Reads, Rec } from "./types.js";

const HELD = "write:stacks-synced";
const held = (name: string): RuleAnswer => refuse(HELD, { case: name });

/** Contract §24: a Stacks bill's `DocNumber` starts `Stacks_` (spaces around it ignored, plan P9). */
export const isStacksBill = (bill: Rec): boolean => text(bill.DocNumber).trim().startsWith("Stacks_");
/** A held bill: a Stacks bill, or one whose `PrivateNote` starts `garden3d invoice`. */
const isGardenBill = (bill: Rec): boolean => text(bill.PrivateNote).trim().startsWith("garden3d invoice");
const isHeldBill = (bill: Rec): boolean => isStacksBill(bill) || isGardenBill(bill);

/** A reference standing there: absent and `null` name nothing to look up (spec Refusals: a Deposit line with no `AccountRef`). */
const present = (ref: unknown): boolean => ref !== undefined && ref !== null;

/** Plan P5: the `AccountRef` of every object standing directly on a line, whatever its name, so an unknown detail can't hide one. */
export function lineAccounts(record: Rec): { ref: unknown; detail: Rec }[] {
  return listOf(record.Line).flatMap((line) =>
    Object.values(line).flatMap((part) => listOf(part).flatMap((detail) => (present(detail.AccountRef) ? [{ ref: detail.AccountRef, detail }] : []))),
  );
}

/** Each record's header accounts, by path (spec D8: a Deposit's `CashBack` is one). */
const HEADERS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  Purchase: [["AccountRef"]],
  Deposit: [["DepositToAccountRef"], ["CashBack", "AccountRef"]],
  BillPayment: [
    ["CheckPayment", "BankAccountRef"],
    ["CreditCardPayment", "CCAccountRef"],
  ],
  Transfer: [["FromAccountRef"], ["ToAccountRef"]],
};
const at = (record: Rec, path: readonly string[]): unknown => path.reduce<unknown>((value, key) => prop(value, key), record);

interface Posted {
  ref: unknown;
  /** The line's detail the account stands in, or null for a header account. */
  detail: Rec | null;
  record: Rec;
}
/** Spec, Posted accounts: each line's `AccountRef` and the header accounts, of every record judged. */
function posted(write: GeneralWrite): Posted[] {
  return records(write).flatMap((record) => [
    ...(own(HEADERS, write.entity) ?? []).map((path) => ({ ref: at(record, path), detail: null, record })).filter(({ ref }) => present(ref)),
    ...lineAccounts(record).map(({ ref, detail }) => ({ ref, detail, record })),
  ]);
}

/** Plan P10: a link's type, a payee's kind, compared without regard to case. */
const kind = (value: unknown): string => text(value).toLowerCase();

interface Link {
  type: unknown;
  ref: { value: unknown };
}
const linksIn = (holder: Rec): Link[] => listOf(holder.LinkedTxn).map((link) => ({ type: link.TxnType, ref: { value: link.TxnId } }));
/** Every link, on the record or on a line (plan P4). */
const linksOf = (record: Rec): Link[] => [...linksIn(record), ...listOf(record.Line).flatMap(linksIn)];
const isBillLink = (link: Link): boolean => kind(link.type).trim() === "bill";
/** The account read's record for a reference `look` has passed. */
const recordOf = (reads: Reads, read: "accounts" | "linkedBills", ref: unknown): Rec => reads[read]?.get(refKey(ref)) as Rec;

const LINE_TYPES: readonly string[] = ["bill", "vendorcredit", "journalentry"];

/** Stacks' invoices and payments, and its bills, are touched by no write here. */
export function holdMoney(write: GeneralWrite, reads: Reads): RuleAnswer {
  if (!isMoney(write.entity)) return null;
  const links = records(write).flatMap(linksOf);
  if (links.some((link) => ["invoice", "payment"].includes(kind(link.type).trim()))) return held("linked");
  // Spec D10: only a line the call gives is held to the three; a stored link keeps QuickBooks' own name.
  if (write.entity === "BillPayment" && linksOf({ Line: write.fields.Line }).some((link) => !LINE_TYPES.includes(kind(link.type)))) return held("link-type");
  const accounts = posted(write).map(({ ref }) => ref);
  const unknown = look(reads, "accounts", HELD, accounts);
  if (unknown !== null) return unknown;
  if (accounts.some((ref) => recordOf(reads, "accounts", ref).AccountType === "Accounts Receivable")) return held("receivable");
  const bills = links.filter(isBillLink).map(({ ref }) => ref);
  const unread = look(reads, "linkedBills", HELD, bills);
  if (unread !== null) return unread;
  return bills.some((ref) => isHeldBill(recordOf(reads, "linkedBills", ref))) ? held("linked-bill") : null;
}

/** Stacks' cleanup deletes a Stacks bill, and garden3d's are its invoices' other half. */
export function holdBill(write: GeneralWrite): RuleAnswer {
  if (write.entity !== "Bill") return null;
  const both = records(write);
  if (both.some(isStacksBill)) return held("doc-number");
  return both.some(isGardenBill) ? held("private-note") : null;
}

/** Spec D4: the vendor an account is posted for, or undefined when none can be named. */
function vendorOf(entity: string, { detail, record }: Posted): unknown {
  if (entity === "JournalEntry" || entity === "Deposit") {
    const payee = detail?.Entity;
    const named = prop(payee, "EntityRef") ?? payee;
    return [prop(payee, "Type"), prop(payee, "type"), prop(named, "type")].some((type) => kind(type).trim() === "vendor") ? named : undefined;
  }
  if (entity === "Purchase") return kind(prop(record.EntityRef, "type")).trim() === "vendor" ? record.EntityRef : undefined;
  return entity === "Transfer" ? undefined : record.VendorRef;
}

/** An amount in cents, or NaN when it is no number or its cents are past a safe integer: such an amount can't be shown to fit. */
const cents = (amount: unknown): number => {
  const whole = typeof amount === "number" ? Math.round(amount * 100) : Number.NaN;
  return Number.isSafeInteger(whole) ? whole : Number.NaN;
};
const sum = (amounts: readonly number[]): number => amounts.reduce((total, amount) => total + amount, 0);

/**
 * Spec D5, plan P6: whether a Bill Payment pays more than its bills, in cents. `stored` is the payment before the write; what its lines
 * gave a bill, the bill can take again.
 */
export function overpays(payment: Rec, stored: Rec | null, bills: Reads["linkedBills"]): boolean {
  const lines = listOf(payment.Line).map((line) => ({ amount: cents(line.Amount), links: linksIn(line) }));
  if (Number.isNaN(cents(payment.TotalAmt)) || lines.some(({ amount }) => Number.isNaN(amount))) return true;
  if (lines.some(({ links }) => links.some(isBillLink) && links.length > 1)) return true;
  const paying = lines.filter(({ links }) => links.some(isBillLink));
  const besides = sum(lines.filter(({ links }) => !links.some(isBillLink)).map(({ amount }) => (amount > 0 ? amount : 0)));
  if (cents(payment.TotalAmt) + besides > sum(paying.map(({ amount }) => amount))) return true;
  // A line gives a bill its amount only when it links that bill alone; a stored line linking more gives it nothing back.
  const given = (from: readonly { amount: number; links: Link[] }[], id: string): number =>
    sum(from.filter(({ links }) => links.length === 1 && isBillLink(links[0]) && refKey(links[0].ref) === id).map(({ amount }) => (Number.isNaN(amount) ? 0 : amount)));
  const before = listOf(stored?.Line).map((line) => ({ amount: cents(line.Amount), links: linksIn(line) }));
  return [...new Set(paying.map(({ links }) => refKey(links[0].ref)))].some((id) => {
    const balance = cents(bills?.get(id)?.Balance);
    return Number.isNaN(balance) || given(paying, id) > balance + given(before, id);
  });
}

/** Plan P7: a vendor has an open Stacks bill when one of its Stacks bills' `Balance` isn't 0, a missing one included. */
function openFor(reads: Reads, vendor: unknown): RuleAnswer | boolean {
  const unread = look(reads, "stacksBills", HELD, [vendor]);
  if (unread !== null) return unread;
  return reads.stacksBills?.get(refKey(vendor))?.every((bill) => bill.Balance === 0) !== true;
}
/** The answer when the vendor has an open Stacks bill: its refusal, the `unread` that comes first, or null. */
function ifOpen(reads: Reads, vendor: unknown, name: string): RuleAnswer {
  const open = openFor(reads, vendor);
  return open === true ? held(name) : open === false ? null : open;
}

/** QuickBooks could apply a credit, or a payment's extra, to a Stacks bill, and Stacks would read it as paid. */
export function holdCredits(write: GeneralWrite, reads: Reads): RuleAnswer {
  const { entity } = write;
  if (!isMoney(entity)) return null;
  if (entity === "VendorCredit") {
    for (const vendor of records(write).map((record) => record.VendorRef)) {
      const answer = ifOpen(reads, vendor, "vendor-credit");
      if (answer !== null) return answer;
    }
  }
  const accounts = posted(write);
  const unknown = look(reads, "accounts", HELD, accounts.map(({ ref }) => ref));
  if (unknown !== null) return unknown;
  for (const account of accounts.filter(({ ref }) => recordOf(reads, "accounts", ref).AccountType === "Accounts Payable")) {
    const vendor = vendorOf(entity, account);
    if (!present(vendor)) return held("payable-unnamed");
    const answer = ifOpen(reads, vendor, "payable");
    if (answer !== null) return answer;
  }
  if (entity !== "BillPayment") return null;
  const bills = look(reads, "linkedBills", HELD, records(write).flatMap(linksOf).filter(isBillLink).map(({ ref }) => ref));
  if (bills !== null) return bills;
  // The stored payment is judged too, for its own vendor: an update that lowers its total or renames its vendor doesn't let it through.
  for (const payment of records(write)) {
    const answer = overpays(payment, write.fetched, reads.linkedBills) ? ifOpen(reads, payment.VendorRef, "overpaid") : null;
    if (answer !== null) return answer;
  }
  return null;
}

/** A Deposit on a bad-debt account is how Stacks writes an invoice off. */
export function holdDeposit(write: GeneralWrite, reads: Reads): RuleAnswer {
  if (write.entity !== "Deposit") return null;
  const accounts = posted(write).map(({ ref }) => ref);
  const unknown = look(reads, "accounts", HELD, accounts);
  if (unknown !== null) return unknown;
  return accounts.some((ref) => recordOf(reads, "accounts", ref).AccountSubType === "BadDebts") ? held("bad-debt") : null;
}
