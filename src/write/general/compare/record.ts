// Sanctuary Computer (quickbooks-mcp-446): the shapes the general forms, the self-check and the compare share (contract 1.4
// §24, docs/contracts/quickbooks.md in Stacksbot), and how two JSON values are told apart. Pure: no network, no state.

/** A QuickBooks record as its JSON, out of its envelope. */
export type GeneralRecord = Readonly<Record<string, unknown>>;

/** A change that takes its field away: an undo's field that was absent before. A value no JSON holds, so no caller's params can be it. */
export const CLEAR: unique symbol = Symbol("clear");
/** The fields a write changes, each with its new value or `CLEAR`. An `undefined` value is no change, as JSON has none. */
export type Changes = Readonly<Record<string, unknown>>;

/** §22 "General entities": an entity's update form. */
export type UpdateForm = "sparse" | "full-record";

/** The same outcome as 1.1's compare: the names of what differs, sorted by code unit. */
export type Difference = { same: true } | { same: false; fields: string[] };
export const difference = (names: ReadonlySet<string>): Difference => (names.size === 0 ? { same: true } : { same: false, fields: [...names].sort() });

export const isRecord = (value: unknown): value is GeneralRecord => typeof value === "object" && value !== null && !Array.isArray(value);
/** An own key only, so a key named as one of Object's own methods reads as absent. */
export const has = (record: GeneralRecord, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

/** Whether the changes name a field at all: an `undefined` value names none. */
export const isChanged = (changes: Changes, key: string): boolean => has(changes, key) && changes[key] !== undefined;

/** Whether a sent object is a reference (`…Ref`) with its `value`: the value says which record it is, and the `name` is QuickBooks' own. */
export const isReference = (key: string | undefined, sent: GeneralRecord): boolean => key !== undefined && key.endsWith("Ref") && typeof sent.value === "string";

/** Two JSON values equal at every depth, whatever the order of their keys. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return a === b;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => has(b, key) && sameJson(a[key], b[key]));
}

/** Whether sending `sent` would leave `current` as it is: equal, a reference's `name` aside. */
export function sameAsCurrent(sent: unknown, current: unknown, key?: string): boolean {
  if (Array.isArray(sent) && Array.isArray(current)) return sent.length === current.length && sent.every((item, i) => sameAsCurrent(item, current[i]));
  if (!isRecord(sent) || !isRecord(current)) return sent === current;
  const unnamed = isReference(key, sent);
  const keysOf = (record: GeneralRecord): string[] => Object.keys(record).filter((k) => !(unnamed && k === "name"));
  const keys = keysOf(current);
  return keys.length === keysOf(sent).length && keys.every((k) => has(sent, k) && sameAsCurrent(sent[k], current[k], k));
}
