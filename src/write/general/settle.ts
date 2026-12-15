// Sanctuary Computer (quickbooks-mcp-433): settling a general update that had no answer, contract 1.4 §26 General update settling (docs/
// contracts/quickbooks.md in Stacksbot), and turning both switches off. A settle reads the record and records what came of the write; it
// never sends one.
// Changed by Sanctuary Computer (quickbooks-mcp-444): creates and reversals settle too, by General create settling (settle/create.ts),
// oldest first among the updates; one whose query meets the guard's limit, and every later one, waits for a later call.
import type { WriteConfig } from "../../clients/config.js";
import { clearFailure } from "../../clients/call-context.js";
import { GuardRefusedError } from "../../http-guard.js";
import { canonicalJson } from "../canonical.js";
import { notDeleted } from "../change.js";
import { askLookup, askOutcome, askPending, type GeneralAttempt, type GeneralOutcome, type ReceiptDoor } from "../general-receipt.js";
import { sha256Hex } from "../guard-rules.js";
import type { WriteKit } from "../kit.js";
import type { Refusal } from "../pre-send.js";
import { SWITCH_TAIL } from "../results.js";
import type { Switch } from "../switch.js";
import { compareStored, type CompareRow } from "./compare/compare.js";
import { CLEAR, sameAsCurrent } from "./compare/record.js";
import { pathOf, type ById, type GeneralEntityDef } from "./family.js";
import { canonicalId, isSyncToken, readById } from "./reads.js";
import { own, text } from "./rules/record.js";
import { findMade } from "./settle/create.js";
import { isSound } from "./settle/depth.js";

const DIFF_NAME = /^[A-Za-z0-9_:.-]{1,64}$/;
/** A diff's names as the receipt command takes them, sorted: one it wouldn't take gives its first segment, or `field`, and `diff:cut` says so. */
export function cutDiff(names: readonly string[]): string[] {
  const fits = (name: string): boolean => DIFF_NAME.test(name);
  const cut = names.map((name) => (fits(name) ? name : ([name.split(".")[0]].find(fits) ?? "field")));
  return [...new Set([...cut, ...(names.every(fits) ? [] : ["diff:cut"])])].sort();
}

/** A failed read's own reason isn't looked at: a settle that can't read records `unknown`, and the call goes on. */
type Read = { kind: "found"; record: Record<string, unknown> } | { kind: "missing" } | { kind: "failed" };

/** The five rows, in order. With no `row`, for an entity no family holds, a field is as asked by its digest alone. */
export function settleRow({ intent }: GeneralAttempt, read: Read, row: CompareRow | undefined): GeneralOutcome {
  const outcome = (result: GeneralOutcome["result"], over: Partial<GeneralOutcome> = {}): GeneralOutcome => ({
    result,
    id_after: null,
    sync_token_after: null,
    settled_by: null,
    diff: null,
    error: null,
    note: null,
    ...over,
  });
  if (read.kind === "missing") return outcome("unsettled", { note: "deleted" });
  if (read.kind === "failed") return outcome("unknown");
  const { record } = read;
  const { SyncToken: token } = record;
  if (canonicalId(text(record.Id)) !== canonicalId(text(intent.id)) || !isSyncToken(token)) return outcome("unknown");

  const { fields, before, digests } = intent;
  const json = (of: Record<string, unknown>, field: string): string => canonicalJson(own(of, field) ?? null);
  // QuickBooks moves it on every write it stores, so one that hasn't moved stored none (spec D6).
  const moved = token !== intent.sync_token;
  // A reference's name is QuickBooks' own: what it names can be renamed, and no version moves.
  const unchanged = (field: string): boolean => json(record, field) === json(before, field) || sameAsCurrent(own(before, field), own(record, field), field);
  if (!moved && fields.every(unchanged)) return outcome("failed", { sync_token_after: token });

  const hashed = fields.filter((field) => sha256Hex(json(record, field)) !== digests[field]);
  const diff = row === undefined ? hashed : relaxed(intent, record, row).filter((name) => hashed.includes(name.split(".")[0]));
  if (moved && diff.length === 0) return outcome("sent", { sync_token_after: token });
  return outcome("sent-diff", { sync_token_after: token, diff: cutDiff(moved ? diff : [...diff, "SyncToken"]) });
}

/** Where the record's own copy of the intent's fields isn't what was asked, past what QuickBooks adds itself. */
function relaxed({ fields, after }: GeneralAttempt["intent"], record: Record<string, unknown>, row: CompareRow): readonly string[] {
  const held = Object.fromEntries(fields.flatMap((field) => (own(record, field) === undefined ? [] : [[field, record[field]]])));
  const changes = Object.fromEntries(fields.map((field) => [field, own(after, field) === undefined ? CLEAR : after[field]]));
  const compared = compareStored({ op: "update", fetched: {}, changes }, held, row);
  return compared.same ? [] : compared.fields;
}

const MADE_OPS: readonly string[] = ["create", "reverse"];
const OLD_MS = 10 * 60_000;
/** Whether an attempt has waited long enough to be settled: a send still on its way could land before that. */
export const isOld = ({ intent }: GeneralAttempt, wall: () => number): boolean => wall() - Date.parse(intent.at) >= OLD_MS;

export type SettleContext = {
  company: string;
  door: ReceiptDoor;
  wall: () => number;
  entities: ReadonlyMap<string, GeneralEntityDef>;
  turnOffBoth: () => Promise<Switches>;
};
export type Switches = { off: boolean; tail: string | undefined };

/** An update's, an inactivate's or a restore's outcome, by a read of its record. */
async function settleChanged(attempt: GeneralAttempt, { entities }: SettleContext): Promise<GeneralOutcome> {
  const { entity, id } = attempt.intent;
  const read: Awaited<ReturnType<ById>> = await readById(pathOf(entity), canonicalId(id as string));
  // Whatever failed is this settle's, never the reason of the call's own answer.
  clearFailure();
  return settleRow(attempt, read, entities.get(entity)?.compare);
}

/** A create's or a reversal's outcome, by General create settling; null while a read can't decide it, or another settler has. */
async function settleMadeOne(attempt: GeneralAttempt, { company, door, wall, entities }: SettleContext): Promise<GeneralOutcome | null> {
  const found = await findMade(attempt, { company, door, wall, row: entities.get(attempt.intent.entity)?.compare });
  // A failed page is this settle's too.
  clearFailure();
  if (found === null) return null;
  // Step 6: settled since by another settler, it is theirs.
  const own = await askLookup(door, company, attempt.intent.key);
  if (!own.ok || (own.result !== null && own.result !== "unknown")) return null;
  const made = "id" in found;
  return {
    result: found.result,
    id_after: made ? found.id : null,
    sync_token_after: made ? found.token : null,
    settled_by: "read",
    diff: found.result === "sent-diff" ? cutDiff(found.fields) : null,
    error: null,
    note: null,
  };
}

/**
 * Settles one attempt, whatever its age: records its outcome, and turns both switches off on sent-diff. Null when no switch was touched.
 * The guard's query limit, met in a create's query, is thrown on.
 */
export async function settleOne(attempt: GeneralAttempt, ctx: SettleContext): Promise<Switches | null> {
  const { company, door, turnOffBoth } = ctx;
  const outcome = MADE_OPS.includes(attempt.intent.op) ? await settleMadeOne(attempt, ctx) : await settleChanged(attempt, ctx);
  if (outcome === null) return null;
  const switches = outcome.result === "sent-diff" ? await turnOffBoth() : null;
  // Not recorded, it stays pending for a later settle.
  await askOutcome(door, company, attempt.intent.key, outcome);
  return switches;
}

/**
 * Settles the company's pending attempts, the oldest first, each at least 10 minutes old. `off` and `tail` are the last sent-diff's. A
 * create whose query meets the guard's limit, and every create after it, waits for a later call; updates still settle.
 */
export async function settlePending(ctx: SettleContext): Promise<({ ok: true } & Switches) | Refusal> {
  const { company, door, wall } = ctx;
  const pending = await askPending(door, company);
  // A line nested past the command's bound is a malformed ledger: nothing is read or recorded from it.
  if (!pending.ok || !pending.intents.every(isSound)) return { ok: false, reason: "write:receipt-failed", detail: { case: "pending" } };
  let switches: Switches = { off: false, tail: undefined };
  let limited = false;
  for (const attempt of pending.intents) {
    const made = MADE_OPS.includes(attempt.intent.op);
    if ((made && limited) || !isOld(attempt, wall)) continue;
    let settled: Switches | null;
    try {
      settled = await settleOne(attempt, ctx);
    } catch (e) {
      // Only the limit, only in a create's query, means wait: anything else is a bug, and goes on up.
      if (!(made && e instanceof GuardRefusedError && e.rule === "query-limit")) throw e;
      clearFailure();
      limited = true;
      continue;
    }
    if (settled !== null) switches = settled;
  }
  return { ok: true, ...switches };
}

/** Turns off general writes and categorize, whatever comes of either: `off` when both files are gone, else `tail`, what to tell a person. */
export async function turnOffBoth(sw: Switch, kit: Pick<WriteKit, "fs">, cfg: WriteConfig): Promise<{ off: boolean; tail: string | undefined }> {
  let stuck = false;
  for (const path of [cfg.writeSwitch, cfg.generalWriteSwitch]) {
    if (path !== null && !(await sw.turnOff(path)) && (await notDeleted(kit.fs, path)) !== undefined) stuck = true;
  }
  return { off: !stuck, tail: stuck ? SWITCH_TAIL.stuck : undefined };
}
