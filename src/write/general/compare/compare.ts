// Sanctuary Computer (quickbooks-mcp-446): the compare of QuickBooks' stored record with the expected one, contract 1.4 §24
// "General compare" (design §6.2 step 10; docs/contracts/quickbooks.md in Stacksbot). Pure: no network, no state. A stored
// copy of any JSON shape is read without throwing.
import { CLEAR, difference, has, isChanged, isRecord, isReference, type Changes, type Difference, type GeneralRecord } from "./record.js";

/** An entity's row of General compare, as `entities.json` holds it: dotted paths, a list's items sharing their list's path. */
export type CompareRow = { readonly derived: readonly string[]; readonly filled: readonly string[]; readonly moves: readonly string[] };
/** A create or a reversal sends a whole new record; an update, an inactivate or a restore changes a fetched one. */
export type Sent =
  | { op: "create" | "reverse"; body: GeneralRecord }
  | { op: "update" | "inactivate" | "restore"; fetched: GeneralRecord; changes: Changes };

/** One side of a pair: a value, or nothing there. */
type Side = { value: unknown } | undefined;
const side = (record: GeneralRecord, key: string): Side => (has(record, key) ? { value: record[key] } : undefined);

const NAMES: readonly string[] = ["DisplayName", "Name"];
const DELETED = " (deleted)";

/** Names each path where the stored record isn't what the write should have left, the row's allowances aside. */
export function compareStored(sent: Sent, stored: unknown, row: CompareRow): Difference {
  const names = new Set<string>();
  const created = "body" in sent;
  const changes: Changes = created ? sent.body : sent.changes;

  // A row's path holds no key with a dot in it, so one QuickBooks might store can't pass for a path.
  const listed = (paths: readonly string[], path: readonly string[]): boolean => !path.some((key) => key.includes(".")) && paths.includes(path.join("."));
  /** A path an update may move as a consequence of what it changed: never on a create. */
  const moves = (path: readonly string[]): boolean => !created && listed(row.moves, path);
  const isName = (path: readonly string[]): boolean => NAMES.includes(path.join("."));
  /** A list record's name, sent or not, moves only by the suffix QuickBooks adds, and only on a write setting `Active` false. */
  const renamed = (path: readonly string[], before: Side, after: Side): boolean =>
    moves(path) && isName(path) && changes.Active === false && typeof before?.value === "string" && after?.value === before.value + DELETED;

  /** `within`: the write sent the field this path is in. `said`: it sent this very path, which is then always compared, the suffix aside. `item`: this is a list's item, which is no reference. */
  const walk = (path: readonly string[], expected: Side, after: Side, within: boolean, said: boolean, item = false): void => {
    if (renamed(path, expected, after)) return;
    if (!said) {
      if (listed(row.derived, path) || (moves(path) && !isName(path))) return;
      // What a create, or a field it sent, leaves out, QuickBooks fills; an unsent field of an update keeps its value.
      if ((created || within) && listed(row.filled, path)) return;
    }
    const [a, b] = [expected?.value, after?.value];
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      a.forEach((item, i) => walk(path, { value: item }, { value: b[i] }, within, said, true));
    } else if (isRecord(a) && isRecord(b)) {
      const unnamed = within && isReference(path[path.length - 1], a) && !item;
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (!(unnamed && key === "name")) walk([...path, key], side(a, key), side(b, key), within, within && has(a, key));
      }
    } else if (!expected || !after || a !== b) names.add(path.join("."));
  };

  const before: GeneralRecord = created ? {} : sent.fetched;
  const after: GeneralRecord = isRecord(stored) ? stored : {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(changes), ...Object.keys(after)])) {
    const given = isChanged(changes, key);
    const expected = !given ? side(before, key) : changes[key] === CLEAR ? undefined : side(changes, key);
    const now = side(after, key);
    if (expected || now) walk([key], expected, now, given, given);
  }
  return difference(names);
}
