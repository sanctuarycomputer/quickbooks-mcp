// Sanctuary Computer (quickbooks-mcp-445): the general family's receipt requests, the one door they go through (contract 1.4 §28 General
// receipt requests, docs/contracts/quickbooks.md in Stacksbot; design §5a). Six requests, each naming its company first and the general
// family, run by the receipt command's runner and read strictly: an answer that isn't exactly its row's, about this request, is
// `write:receipt-failed`, so a command that answers fast but wrong never lets a send, an undo or a settle through. Nothing here sends
// anything to QuickBooks. Categorize's requests and readers (answers.ts) are their own.
import type { WriteConfig } from "../clients/config.js";
import type { WriteKit } from "./kit.js";
import { runReceipt } from "./receipt-cmd.js";
import { isId, isRecord } from "./rules.js";
import { isIsoAt } from "./sweep.js";

const ENTITIES = [
  "Vendor",
  "Customer",
  "Account",
  "Class",
  "Item",
  "Purchase",
  "Bill",
  "BillPayment",
  "JournalEntry",
  "Transfer",
  "Deposit",
  "VendorCredit",
] as const;
const OPS = ["create", "update", "inactivate", "reverse", "restore"] as const;
const RESULTS = ["sent", "sent-diff", "stale", "failed", "unknown", "unsettled", "refused"] as const;
/** The results that made what a create or a reversal asked for, so its new record's Id is known (home's LANDED). */
const LANDED = ["sent", "sent-diff"] as const;

export type GeneralEntity = (typeof ENTITIES)[number];
export type GeneralOp = (typeof OPS)[number];
export type GeneralResult = (typeof RESULTS)[number];
type Values = Record<string, unknown>;

/** What the `intent` request says of the write it is asked for (§28): `id` and `sync_token` null on a create and a reversal. */
export type GeneralIntent = {
  entity: GeneralEntity;
  op: GeneralOp;
  id: string | null;
  sync_token: string | null;
  /** The changed field names, sorted by code unit. */
  fields: string[];
  /** Those fields' values before and after, a field absent on one side absent there. */
  before: Values;
  after: Values;
  /** Each field's digest, its keys in code-unit order; the command refuses any other order. */
  digests: Record<string, string>;
  reason: string;
  undo_of: string | null;
};
/** §28's General intent line. */
export type GeneralIntentLine = GeneralIntent & { v: "1.4"; kind: "intent"; family: "general"; key: string; n: number; at: string; company: string };
/** An attempt as `pending` and `lookup` answer it: its whole intent line, and its latest outcome's four, each null when it has none. */
export type GeneralAttempt = {
  intent: GeneralIntentLine;
  result: GeneralResult | null;
  id_after: string | null;
  sync_token_after: string | null;
  settled_by: "read" | null;
};
/** What the `outcome` request records (§28's General outcome line). */
export type GeneralOutcome = {
  result: GeneralResult;
  id_after: string | null;
  sync_token_after: string | null;
  settled_by: "read" | null;
  diff: string[] | null;
  error: { code: string; intuit_tid: string | null } | null;
  note: "id-mismatch" | "edited-since" | "deleted" | null;
};

type Cause = "ledger-dir" | "lock" | "ledger" | "notion" | "not-found" | "bad-request" | "already-undone" | "busy" | "cap" | "command";
/**
 * Not ok: `reason` the `write:` code the tool answers, `cause` the command's own (§20 Receipt causes), or `command` when it couldn't be
 * run, or its answer wasn't its row's. `key` only on an intent whose line was appended before it failed.
 */
export type NotOk = {
  ok: false;
  reason: "write:cap" | "write:already-undone" | "write:busy" | "write:receipt-failed";
  cause: Cause;
  key?: string;
};

/** What a request needs of the write server: its config, and the kit's spawn. */
export type ReceiptDoor = { readonly cfg: WriteConfig; readonly kit: Pick<WriteKit, "spawn"> };

/** §28's attempt key. */
const ATTEMPT =
  /^quickbooks-write:(sanctuary-computer|garden3d|index-space|usb-club):g:(vendor|customer|account|class|item|purchase|bill|billpayment|journalentry|transfer|deposit|vendorcredit):(new:0|[0-9]{1,20}:[0-9]{1,20}):[1-9][0-9]{0,5}$/;
const DIGEST = /^[0-9a-f]{64}$/;
/** A field's name, as home's command holds it (FIELD_NAME): it reaches Audit rows. */
const FIELD_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const MAX_FIELDS = 100;
const MAX_PENDING = 5;

const FAILED: NotOk = Object.freeze({ ok: false, reason: "write:receipt-failed", cause: "command" });

const LINE = [
  "v",
  "kind",
  "family",
  "key",
  "n",
  "at",
  "company",
  "entity",
  "op",
  "id",
  "sync_token",
  "fields",
  "before",
  "after",
  "digests",
  "reason",
  "undo_of",
];
const LATEST = ["result", "id_after", "sync_token_after", "settled_by"];

/** Exactly these own keys, in any order. */
const keysAre = (value: object, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
const oneOf = <T>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
const has = (value: object, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);
const isIdOrNull = (value: unknown): boolean => value === null || isId(value);
const isSettledBy = (value: unknown): value is "read" | null => value === null || value === "read";
/** In code-unit order. */
const sorted = (names: string[]): boolean => names.every((name, i) => i === 0 || names[i - 1] <= name);
/** An attempt key of `company`, read from the key's own company segment. */
const isKeyOf = (company: string, value: unknown): value is string => typeof value === "string" && ATTEMPT.test(value) && value.split(":")[1] === company;
/** A create's or a reversal's: a record that doesn't exist yet, so no Id and no SyncToken. */
const makes = (op: unknown): boolean => op === "create" || op === "reverse";
const keyFor = (company: unknown, entity: string, id: unknown, token: unknown, n: unknown): string =>
  `quickbooks-write:${company}:g:${entity.toLowerCase()}:${id ?? "new"}:${token ?? "0"}:${n}`;

/** An attempt key's own `n`. */
const nOf = (key: string): number => Number(key.split(":")[6]);

/** A whole, valid intent line of `company`'s, whose key is the one its own parts make. */
function isLine(line: unknown, company: string): line is GeneralIntentLine {
  if (!isRecord(line) || !keysAre(line, LINE)) return false;
  const { key, n, company: named, entity, op, id, sync_token: token, fields, before, after, digests, undo_of: undoOf } = line;
  if (line.v !== "1.4" || line.kind !== "intent" || line.family !== "general" || !isIsoAt(line.at) || typeof line.reason !== "string") return false;
  if (!oneOf(ENTITIES, entity) || !oneOf(OPS, op) || !Number.isInteger(n)) return false;
  if (makes(op) ? id !== null || token !== null : !isId(id) || !isId(token)) return false;
  // The line's own company is text before its key is made of it: a list of one makes the same key.
  if (typeof named !== "string" || !isKeyOf(company, key) || key !== keyFor(named, entity, id, token, n)) return false;
  if (op === "create" || op === "update" ? undoOf !== null : !isKeyOf(company, undoOf)) return false;
  return areChanges(op, fields, before, after, digests);
}

/**
 * The line's changed fields, as home's fieldsHold holds them: 1 to 100 names in order, each a name and on `before` or `after`, a digest for
 * each, the two sides holding no other field, a create's or reversal's `before` empty.
 */
function areChanges(op: unknown, fields: unknown, before: unknown, after: unknown, digests: unknown): boolean {
  if (!isRecord(before) || !isRecord(after) || !isRecord(digests)) return false;
  const names = Object.keys(digests);
  if (JSON.stringify(fields) !== JSON.stringify(names) || names.length > MAX_FIELDS || !sorted(names)) return false;
  if (![...Object.keys(before), ...Object.keys(after)].every((name) => names.includes(name))) return false;
  if (names.length === 0 || !names.every((name) => FIELD_NAME.test(name) && (has(before, name) || has(after, name)))) return false;
  if (makes(op) && Object.keys(before).length > 0) return false;
  return Object.values(digests).every((digest) => typeof digest === "string" && DIGEST.test(digest));
}

/**
 * An attempt of `company`'s: a valid line and its latest outcome's four, all null when it has none; an Id made only by a create or a
 * reversal, and always by one that landed (home's generalOutcomeHolds).
 */
function isAttempt(value: Record<string, unknown>, company: string): boolean {
  const { intent, result, id_after: idAfter, sync_token_after: token, settled_by: settledBy } = value;
  if (!isLine(intent, company) || !isSettledBy(settledBy) || !isIdOrNull(idAfter) || !isIdOrNull(token)) return false;
  if (result === null) return idAfter === null && token === null && settledBy === null;
  if (makes(intent.op) && idAfter === null && oneOf(LANDED, result)) return false;
  return oneOf(RESULTS, result) && (makes(intent.op) || (idAfter === null && settledBy === null));
}

/** The reasons a not-ok answer gives (§28's Not ok column): for each, the `write:` code it is for the tool and the causes it comes with (§20). */
type Refusals = Readonly<Record<string, { as: NotOk["reason"]; causes: readonly Cause[] }>>;
const COMMAND: readonly Cause[] = ["ledger-dir", "lock", "ledger", "notion"];
const EVERY: Refusals = {
  failed: { as: "write:receipt-failed", causes: COMMAND },
  "bad-request": { as: "write:receipt-failed", causes: ["bad-request"] },
};
const LOOKUP: Refusals = { ...EVERY, "not-found": { as: "write:receipt-failed", causes: ["not-found"] } };
const INTENT: Refusals = {
  "bad-request": EVERY["bad-request"],
  "write:already-undone": { as: "write:already-undone", causes: ["already-undone"] },
  "write:busy": { as: "write:busy", causes: ["busy"] },
  "write:cap": { as: "write:cap", causes: ["cap"] },
  "write:receipt-failed": { as: "write:receipt-failed", causes: COMMAND },
};

/** A not-ok answer: exactly `{ ok: false, reason, cause }`, a reason the request gives with a cause of that reason's; anything else is FAILED. */
function refused(answer: Record<string, unknown>, refusals: Refusals): NotOk {
  const { reason, cause } = answer;
  const row = Object.entries(refusals).find(([raw]) => raw === reason)?.[1];
  if (answer.ok !== false || !keysAre(answer, ["ok", "reason", "cause"]) || row === undefined || !oneOf(row.causes, cause)) return FAILED;
  return { ok: false, reason: row.as, cause };
}

/**
 * Runs one request, its company first and then the family, and reads its answer: `read` gives the ok answer's value, or null when the
 * answer isn't its row's. A run that rejects, and a read that throws, is the command failing too.
 */
async function ask<T>(
  door: ReceiptDoor,
  cmd: string,
  company: string,
  rest: object,
  read: (answer: Record<string, unknown>) => T | null,
  readNotOk: (answer: Record<string, unknown>) => NotOk = (answer) => refused(answer, EVERY),
): Promise<T | NotOk> {
  try {
    // The runner answers one JSON object or its own not-ok one.
    const answer = (await runReceipt(door.cfg, { cmd, company, family: "general", ...rest }, { spawn: door.kit.spawn })) as Record<string, unknown>;
    return answer.ok === true ? (read(answer) ?? FAILED) : readNotOk(answer);
  } catch {
    return FAILED;
  }
}

/** Up to 5 of the company's general attempts with no outcome or a latest `unknown`, oldest first by `at`, then `n`. */
export function askPending(door: ReceiptDoor, company: string): Promise<{ ok: true; intents: GeneralAttempt[] } | NotOk> {
  return ask(door, "pending", company, {}, (answer) => {
    const { intents } = answer;
    if (!keysAre(answer, ["ok", "intents"]) || !Array.isArray(intents) || intents.length > MAX_PENDING) return null;
    if (!intents.every((item) => isRecord(item) && keysAre(item, ["intent", ...LATEST]) && isAttempt(item, company))) return null;
    const listed = intents as GeneralAttempt[];
    if (!listed.every(({ result }) => result === null || result === "unknown")) return null;
    if (new Set(listed.map(({ intent }) => intent.key)).size !== listed.length) return null;
    const isAfter = ({ at, n }: GeneralIntentLine, b: GeneralIntentLine): boolean => at < b.at || (at === b.at && n <= b.n);
    return listed.every(({ intent }, i) => i === 0 || isAfter(listed[i - 1].intent, intent)) ? { ok: true, intents: listed } : null;
  });
}

/** The attempt `key` names, whole. An unknown key, another company's included, is not ok with `cause: "not-found"`. */
export function askLookup(door: ReceiptDoor, company: string, key: string): Promise<({ ok: true } & GeneralAttempt) | NotOk> {
  const read = (answer: Record<string, unknown>) => {
    if (!keysAre(answer, ["ok", "intent", ...LATEST]) || !isAttempt(answer, company)) return null;
    const found = answer as { ok: true } & GeneralAttempt;
    return found.intent.key === key ? found : null;
  };
  return ask(door, "lookup", company, { key }, read, (answer) => refused(answer, LOOKUP));
}

/** Whether a sent general create, or a sent reversal, made this record; `settled_by` "read" when a read settled it. */
export function askCreated(
  door: ReceiptDoor,
  company: string,
  entity: GeneralEntity,
  id: string,
): Promise<{ ok: true; created: boolean; settled_by: "read" | null } | NotOk> {
  return ask(door, "created", company, { entity, id }, (answer) => {
    const { created, settled_by: settledBy } = answer;
    if (!keysAre(answer, ["ok", "created", "settled_by"]) || typeof created !== "boolean" || !isSettledBy(settledBy)) return null;
    return created || settledBy === null ? { ok: true, created, settled_by: settledBy } : null;
  });
}

/**
 * Asks for the attempt before anything is sent: ok only with this attempt's own key and its `n`. A receipt that failed after its line was
 * appended keeps that key, only when it is this attempt's; any other key is the command failing.
 */
export function askIntent(door: ReceiptDoor, company: string, intent: GeneralIntent): Promise<{ ok: true; key: string; n: number } | NotOk> {
  const { entity, op, id, sync_token, fields, before, after, digests, reason, undo_of } = intent;
  const isOwn = (key: unknown): key is string => isKeyOf(company, key) && key === keyFor(company, entity, id, sync_token, nOf(key));
  const read = (answer: Record<string, unknown>) => {
    const { key, n } = answer;
    return keysAre(answer, ["ok", "key", "n"]) && isOwn(key) && n === nOf(key) ? { ok: true as const, key, n } : null;
  };
  const readNotOk = (answer: Record<string, unknown>): NotOk => {
    const { key, ...rest } = answer;
    if (answer.reason !== "write:receipt-failed" || key === undefined) return refused(answer, INTENT);
    const failed = refused(rest, INTENT);
    return failed !== FAILED && isOwn(key) ? { ...failed, key } : FAILED;
  };
  return ask(door, "intent", company, { entity, op, id, sync_token, fields, before, after, digests, reason, undo_of }, read, readNotOk);
}

/** Whether an undo stands: of that attempt, or of that record's create. Never both: an attempt's key is asked alone. */
export function askUndone(
  door: ReceiptDoor,
  company: string,
  of: { key: string } | { entity: GeneralEntity; id: string },
): Promise<{ ok: true; undone: boolean } | NotOk> {
  const named = "key" in of ? { key: of.key } : { entity: of.entity, id: of.id };
  return ask(door, "undone", company, named, (answer) => {
    const { undone } = answer;
    return keysAre(answer, ["ok", "undone"]) && typeof undone === "boolean" ? { ok: true, undone } : null;
  });
}

/** Records the attempt's outcome: `notion` whether its Notion row was written too. */
export function askOutcome(door: ReceiptDoor, company: string, key: string, outcome: GeneralOutcome): Promise<{ ok: true; notion: boolean } | NotOk> {
  const { result, id_after, sync_token_after, settled_by, diff, error, note } = outcome;
  return ask(door, "outcome", company, { key, result, id_after, sync_token_after, settled_by, diff, error, note }, (answer) => {
    const { notion } = answer;
    return keysAre(answer, ["ok", "notion"]) && typeof notion === "boolean" ? { ok: true, notion } : null;
  });
}
