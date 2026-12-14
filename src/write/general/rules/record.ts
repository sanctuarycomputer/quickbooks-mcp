// Sanctuary Computer (quickbooks-mcp-442): how the judges read a write and its reads, contract 1.4 §24
// (docs/contracts/quickbooks.md in Stacksbot). Pure: nothing given is changed.
import { isId, isRecord, prop, type RuleAnswer } from "../../rules.js";
import type { GeneralWrite, MapRead, Reads, Rec } from "./types.js";

export const refuse = (reason: string, detail: Record<string, string>): RuleAnswer => ({ reason, detail });

/** A read the judge needs and wasn't given, or the ids of it: what `missingReads` collects. A pass would hide a wiring mistake. */
export const unread = (reason: string, read: keyof Reads, ids: readonly string[] = []): RuleAnswer =>
  refuse(reason, { case: "unread", read, ...(ids.length > 0 ? { ids: ids.join(",") } : {}) });

/** A value as it is compared: absent, null and empty are one. */
export const text = (value: unknown): string => (value === undefined || value === null ? "" : String(value));

/** A list's objects. One object stands for a list of it, so a shape QuickBooks might send can't hide a line or a link. */
export const listOf = (value: unknown): Rec[] => (Array.isArray(value) ? value : [value]).filter(isRecord);

/** Contract 1.4 gives an id no canonical form, so `032` and `32` are one. */
const idKey = (id: string): string => id.replace(/^0+(?=.)/, "");
/** A reference's id as it is compared; `""` for none. */
export const refKey = (ref: unknown): string => idKey(text(prop(ref, "value")));

/**
 * Whether the read holds every id these references name; null when it does. A reference that names no id, and an id QuickBooks doesn't
 * have, refuse first: reading more can't cure them, so nothing more is asked for.
 */
export function look(reads: Reads, read: MapRead, reason: string, refs: readonly unknown[]): RuleAnswer {
  if (!refs.every((ref) => isId(prop(ref, "value")))) return refuse(reason, { case: "reference" });
  const held: ReadonlyMap<string, unknown> | undefined = reads[read];
  const ids = [...new Set(refs.map(refKey))];
  if (ids.some((id) => held?.get(id) === null)) return refuse(reason, { case: "missing" });
  const absent = ids.filter((id) => !held?.has(id));
  return absent.length > 0 ? unread(reason, read, absent) : null;
}

/** A field as `changed` compares it: a reference by its id, and a flag given false as one never set. */
const compared = (value: unknown): string => (isRecord(value) ? refKey(value) : value === false ? "" : text(value));
/** Whether the write changes this field of the stored record. */
export const changed = (write: GeneralWrite, key: string): boolean =>
  write.fetched !== null && compared(write.after[key]) !== compared(write.fetched[key]);

export const setsInactive = (write: GeneralWrite): boolean => write.fields.Active === false;

/**
 * Whether Stacksbot made the record (§24, Made by Stacksbot), undefined when `created` wasn't read. A create settled by a read is made
 * only on the undo that confirmed its id, and a confirm never makes a record `created` doesn't show.
 */
export function made({ created, confirmed }: Reads): boolean | undefined {
  if (created === undefined) return undefined;
  return created.created && (created.settled_by === null || confirmed === true);
}

const MONEY: readonly string[] = ["Purchase", "Bill", "BillPayment", "JournalEntry", "Transfer", "Deposit", "VendorCredit"];
export const isMoney = (entity: string): boolean => MONEY.includes(entity);

/** The records a rule judges: the one after the write, and the stored one. */
export const records = ({ after, fetched }: GeneralWrite): Rec[] => (fetched === null ? [after] : [after, fetched]);

/** The record as it would be after the write: the stored one, the fields over it, the cleared keys gone. */
export const afterWrite = (fetched: Rec | null, fields: Rec, clears: readonly string[]): Rec =>
  Object.fromEntries(Object.entries({ ...fetched, ...fields }).filter(([key]) => !clears.includes(key)));

/** A read by id: each id asked for, null where no record has it, so a judge tells a record QuickBooks has none of apart from one not yet asked for. */
export const byId = (ids: readonly string[], found: readonly Rec[]): Map<string, Rec | null> =>
  new Map(ids.map((id) => [idKey(id), found.find((record) => idKey(text(record.Id)) === idKey(id)) ?? null]));

/** A table's own entry for a key, never one every object inherits, such as `constructor`. */
export const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);
