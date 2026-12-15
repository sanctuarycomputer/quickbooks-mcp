// Sanctuary Computer (quickbooks-mcp-444): which record a create or a reversal with no answer made, contract 1.4 §26 General create
// settling steps 1 to 5 (docs/contracts/quickbooks.md in Stacksbot; spec "Settling a create or a reversal"). It reads, and asks the receipt
// command which records an attempt holds; it never sends or records. Null decides nothing: the attempt stays pending.
import { canonicalJson } from "../../canonical.js";
import { askCreated, type GeneralAttempt, type ReceiptDoor } from "../../general-receipt.js";
import { sha256Hex } from "../../guard-rules.js";
import { compareStored, type CompareRow } from "../compare/compare.js";
import { canonicalId, isSyncToken, queryAll } from "../reads.js";
import { isId } from "../../rules.js";
import { own } from "../rules/record.js";
import type { Rec } from "../rules/types.js";
import { identityOf, isMatch } from "./identity.js";

const MINUTE = 60_000;
/** The list entities: QuickBooks finds an inactive one only when asked for it. */
const LISTS: readonly string[] = Object.freeze(["Vendor", "Customer", "Account", "Class", "Item"]);

/** A time as Intuit's query takes one, in UTC to the minute. */
const minuteOf = (time: number): string => `${new Date(time).toISOString().slice(0, 16)}:00Z`;

/** The creation times searched: from 5 minutes before `at`, down to the minute, to 15 after, up to it; `closes` is the latter in ms. */
export function windowOf(at: string): { from: string; to: string; closes: number } {
  const time = Date.parse(at);
  const closes = Math.ceil((time + 15 * MINUTE) / MINUTE) * MINUTE;
  return { from: minuteOf(Math.floor((time - 5 * MINUTE) / MINUTE) * MINUTE), to: minuteOf(closes), closes };
}

/** The query's `where`, for an attempt of `entity` made at `at`. */
export function whereOf(entity: string, at: string): string {
  const { from, to } = windowOf(at);
  return `${LISTS.includes(entity) ? "Active IN (true, false) and " : ""}MetaData.CreateTime >= '${from}' and MetaData.CreateTime <= '${to}'`;
}

export type Found = { result: "failed" | "unsettled" } | { result: "sent" | "sent-diff"; id: string; token: string; fields: readonly string[] };
type FindContext = { company: string; door: ReceiptDoor; wall: () => number; row: CompareRow | undefined };

/** Where `record` isn't what the attempt asked: by its digests, then, past those, as General compare reads a create. */
function differences({ intent }: GeneralAttempt, record: Rec, row: CompareRow | undefined): readonly string[] {
  const { fields, after, digests, op } = intent;
  const hashed = fields.filter((field) => sha256Hex(canonicalJson(own(record, field) ?? null)) !== digests[field]);
  if (hashed.length === 0 || row === undefined) return hashed;
  const compared = compareStored({ op: op === "reverse" ? "reverse" : "create", body: after }, record, row);
  return compared.same ? [] : compared.fields;
}

/**
 * Steps 1 to 5: the record the attempt made, as far as a read can tell. A failed page decides nothing; the guard's query limit is thrown
 * on, for the caller to wait. The clock is read once, before the query, so a query that ends past the window decides nothing either.
 */
export async function findMade(attempt: GeneralAttempt, { company, door, wall, row }: FindContext): Promise<Found | null> {
  const { entity, after, at } = attempt.intent;
  const identity = identityOf(entity, after);
  if (identity === null) return { result: "unsettled" };
  const now = wall();
  const got = await queryAll(entity, whereOf(entity, at));
  if (!got.ok) return null;
  const matches = got.rows.filter((record) => isMatch(identity, entity, record));
  // An Id that is no id is no answer QuickBooks gives: nothing can be asked of it.
  if (!matches.every((record) => isId(record.Id))) return null;
  const left: Rec[] = [];
  for (const record of matches) {
    const held = await askCreated(door, company, entity, canonicalId(record.Id as string));
    if (!held.ok) return null;
    if (!held.created) left.push(record);
  }
  if (left.length > 1) return { result: "unsettled" };
  if (left.length === 0) return now > windowOf(at).closes ? { result: "failed" } : null;
  const [record] = left;
  if (!isSyncToken(record.SyncToken)) return null;
  const fields = differences(attempt, record, row);
  return { result: fields.length === 0 ? "sent" : "sent-diff", id: canonicalId(record.Id as string), token: record.SyncToken, fields };
}
