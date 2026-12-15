// Sanctuary Computer (quickbooks-mcp-433): settling a general update that had no answer, contract 1.4 §26 General update settling (docs/
// contracts/quickbooks.md in Stacksbot), and turning both switches off. A settle reads the record and records what came of the write; it
// never sends one. Creates and reversals are 444's.
import type { WriteConfig } from "../../clients/config.js";
import { clearFailure } from "../../clients/call-context.js";
import { canonicalJson } from "../canonical.js";
import { notDeleted } from "../change.js";
import { askOutcome, askPending, type GeneralAttempt, type GeneralOutcome, type ReceiptDoor } from "../general-receipt.js";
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

const SETTLED_OPS: readonly string[] = ["update", "inactivate", "restore"];
const OLD_MS = 10 * 60_000;

export type SettleContext = {
  company: string;
  door: ReceiptDoor;
  wall: () => number;
  entities: ReadonlyMap<string, GeneralEntityDef>;
  turnOffBoth: () => Promise<{ off: boolean; tail: string | undefined }>;
};

/** Settles the company's pending updates, the oldest first, each at least 10 minutes old. `off` and `tail` are the last sent-diff's. */
export async function settlePending({ company, door, wall, entities, turnOffBoth }: SettleContext): Promise<{ ok: true; off: boolean; tail: string | undefined } | Refusal> {
  const pending = await askPending(door, company);
  // A line nested past the command's bound is a malformed ledger: nothing is read or recorded from it.
  if (!pending.ok || !pending.intents.every(isSound)) return { ok: false, reason: "write:receipt-failed", detail: { case: "pending" } };
  let switches: { off: boolean; tail: string | undefined } = { off: false, tail: undefined };
  for (const attempt of pending.intents) {
    const { op, at, entity, id, key } = attempt.intent;
    if (!SETTLED_OPS.includes(op) || wall() - Date.parse(at) < OLD_MS) continue;
    const read: Awaited<ReturnType<ById>> = await readById(pathOf(entity), canonicalId(id as string));
    // Whatever failed is this settle's, never the reason of the call's own answer.
    clearFailure();
    const outcome = settleRow(attempt, read, entities.get(entity)?.compare);
    if (outcome.result === "sent-diff") switches = await turnOffBoth();
    // Not recorded, it stays pending for a later settle.
    await askOutcome(door, company, key, outcome);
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
