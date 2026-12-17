// Sanctuary Computer (quickbooks-mcp-443): an update's undo, contract 1.4 §27 General undo (docs/contracts/quickbooks.md in Stacksbot): the
// receipt's before-values, once the record still holds what the update left there. It decides; path.ts checks, sends and receipts. Pure.
import { compareStored, type CompareRow } from "../compare/compare.js";
import { CLEAR } from "../compare/record.js";
import type { Rec } from "../family.js";
import type { UndoGiven, UndoPlan } from "../path.js";
import { listOf, own } from "../rules/record.js";

type Planned = Awaited<ReturnType<UndoPlan>>;

/** The types a payee may have in what the general tools send (contract 1.4 §22). */
const PAYEES: readonly unknown[] = Object.freeze(["Vendor", "Customer"]);
/** Whether `before` names a payee of another type, or of none told: the build step could name neither. */
function foreignPayee(entity: string, before: Rec): boolean {
  if (entity === "Purchase") return listOf(before.EntityRef).some(({ type }) => !PAYEES.includes(type));
  if (entity !== "JournalEntry") return false;
  return listOf(before.Line)
    .flatMap(({ JournalEntryLineDetail: detail }) => listOf(detail))
    .flatMap(({ Entity: payee }) => listOf(payee))
    .some(({ Type: type }) => !PAYEES.includes(type));
}

/** A line as a new one: its stored `Id` names one the update replaced. */
const unnumbered = ({ Id: _id, ...rest }: Rec): Rec => rest;

export function planRestore({ attempt: { intent }, stored }: Pick<UndoGiven, "attempt" | "stored">, row: CompareRow): Planned {
  const { entity, fields, before, after } = intent;
  const value = (of: Rec, field: string): unknown => own(of, field) ?? CLEAR;
  // As settling judges it: past what QuickBooks adds itself, each field is as the update left it.
  const changes = Object.fromEntries(fields.map((field) => [field, value(after, field)]));
  const held = Object.fromEntries(fields.flatMap((field) => (own(stored, field) === undefined ? [] : [[field, stored[field]]])));
  if (!compareStored({ op: "update", fetched: {}, changes }, held, row).same) return { ok: false, reason: "write:changed-since" };
  if (foreignPayee(entity, before)) return { ok: false, reason: "write:no-reversal", detail: { case: "restore-payee" } };
  const values = Object.fromEntries(fields.map((field) => [field, value(before, field)]));
  if (values.Line === undefined || values.Line === CLEAR) return { ok: true, fields: values };
  const lines = listOf(values.Line);
  // A `Line` that is no list, or a line that is no object, is a malformed ledger: it is never sent, nor left out.
  if (!Array.isArray(values.Line) || lines.length !== values.Line.length) return { ok: false, reason: "fork-error" };
  return { ok: true, fields: { ...values, Line: lines.map(unnumbered) } };
}
