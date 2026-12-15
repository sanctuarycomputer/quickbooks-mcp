// Sanctuary Computer (quickbooks-mcp-444): which stored record a lost create made, contract 1.4 §26 General create settling step 4
// (docs/contracts/quickbooks.md in Stacksbot; spec D3). Only what the body carried is compared, and loosely: the compare that follows is
// strict, so a record that landed a little differently is sent-diff, never failed, which would tell a person to write it again. Pure.
import { isRecord, prop } from "../../rules.js";
import { own, refKey } from "../rules/record.js";
import type { Rec } from "../rules/types.js";

export type Identity =
  | { kind: "name"; field: string; name: string }
  | { kind: "money"; date: string; total: number; cents: number; payee: { field: string; id: string } | null; headers: Readonly<Record<string, string>>; lines: readonly string[] };

const NAMED: Readonly<Record<string, string>> = Object.freeze({ Vendor: "DisplayName", Customer: "DisplayName", Account: "Name", Class: "Name", Item: "Name" });
const PAYEE: Readonly<Record<string, string>> = Object.freeze({ Purchase: "EntityRef", Bill: "VendorRef", BillPayment: "VendorRef", VendorCredit: "VendorRef" });
const MONEY: readonly string[] = Object.freeze(["Purchase", "Bill", "BillPayment", "JournalEntry", "Transfer", "Deposit", "VendorCredit"]);
/** The header accounts, by their path. */
const HEADERS: readonly (readonly string[])[] = Object.freeze([
  ["AccountRef"],
  ["APAccountRef"],
  ["CheckPayment", "BankAccountRef"],
  ["CreditCardPayment", "CCAccountRef"],
  ["FromAccountRef"],
  ["ToAccountRef"],
  ["DepositToAccountRef"],
]);
const DELETED = " (deleted)";
/** The one date form QuickBooks stores: another the body sent might be stored otherwise, so it identifies nothing. */
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
/** An amount in whole cents, so a large total compares exactly. */
const cents = (amount: number): number => Math.round(amount * 100);

/** A name as it is matched: trimmed, each run of white space one space, in lower case. */
const fold = (name: string): string => name.trim().replace(/\s+/g, " ").toLowerCase();
const at = (record: Rec, path: readonly string[]): unknown => path.reduce<unknown>((value, key) => prop(value, key), record);
const linesOf = (record: Rec): unknown[] | undefined => (Array.isArray(record.Line) ? record.Line : undefined);
const isAmount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** The record's total: a Bill Payment's `TotalAmt`, a Transfer's `Amount`, else its lines' amounts added; undefined when any part is no number. */
function totalOf(entity: string, record: Rec): number | undefined {
  if (entity === "BillPayment" || entity === "Transfer") {
    const total = entity === "BillPayment" ? record.TotalAmt : record.Amount;
    return isAmount(total) ? total : undefined;
  }
  const amounts = (linesOf(record) ?? []).map((line) => prop(line, "Amount"));
  return amounts.length > 0 && amounts.every(isAmount) ? amounts.reduce((sum, amount) => sum + amount, 0) : undefined;
}

/** Each line's account ids: the `AccountRef` in each of its detail objects. */
const lineAccounts = (record: Rec): string[] =>
  (linesOf(record) ?? [])
    .filter(isRecord)
    .flatMap((line) => Object.entries(line).flatMap(([key, detail]) => (key.endsWith("Detail") ? [refKey(prop(detail, "AccountRef"))] : [])))
    .filter((id) => id !== "");

/** What the body carried that says which record it made, or null when that is too little to tell one apart. */
export function identityOf(entity: string, after: Rec): Identity | null {
  const field = own(NAMED, entity);
  if (field !== undefined) {
    const name = after[field];
    return typeof name === "string" && fold(name) !== "" ? { kind: "name", field, name: fold(name) } : null;
  }
  if (!MONEY.includes(entity)) return null;
  const date = after.TxnDate;
  const total = totalOf(entity, after);
  if (typeof date !== "string" || !DATE.test(date) || total === undefined) return null;
  const payeeField = own(PAYEE, entity);
  const payeeId = payeeField === undefined ? "" : refKey(after[payeeField]);
  const payee = payeeField === undefined || payeeId === "" ? null : { field: payeeField, id: payeeId };
  const headers = Object.fromEntries(HEADERS.map((path) => [path.join("."), refKey(at(after, path))]).filter(([, id]) => id !== ""));
  const lines = lineAccounts(after);
  if (payee === null && Object.keys(headers).length === 0 && lines.length === 0) return null;
  return { kind: "money", date, total, cents: Math.max(1, linesOf(after)?.length ?? 0), payee, headers, lines };
}

/** Whether each of `wanted` is among `held`, as often as it is wanted. */
function within(wanted: readonly string[], held: readonly string[]): boolean {
  const left = [...held];
  return wanted.every((id) => {
    const i = left.indexOf(id);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

/** Whether `stored`, a record of `entity`, could be the one a body of this identity made. */
export function isMatch(identity: Identity, entity: string, stored: Rec): boolean {
  if (identity.kind === "name") {
    const name = stored[identity.field];
    if (typeof name !== "string") return false;
    const held = fold(name);
    // QuickBooks renames a list record it makes inactive.
    return held === identity.name || (stored.Active === false && held === identity.name + DELETED);
  }
  const total = totalOf(entity, stored);
  if (stored.TxnDate !== identity.date || total === undefined || Math.abs(cents(total) - cents(identity.total)) > identity.cents) return false;
  if (identity.payee !== null && refKey(stored[identity.payee.field]) !== identity.payee.id) return false;
  if (!Object.entries(identity.headers).every(([path, id]) => refKey(at(stored, path.split("."))) === id)) return false;
  return within(identity.lines, lineAccounts(stored));
}
