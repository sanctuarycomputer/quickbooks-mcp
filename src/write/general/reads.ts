// Sanctuary Computer (quickbooks-mcp-433): the reads before a general write, contract 1.4 §24 General order steps 3 to 5 (docs/contracts/
// quickbooks.md in Stacksbot): each through the guarded client in the call. A read that fails answers the reason the call recorded for it,
// never an empty list or an absent record; only the guard's query limit is thrown on, for the path to answer.
import { clearFailure, currentCall, type Failure } from "../../clients/call-context.js";
import { GuardRefusedError } from "../../http-guard.js";
import { fetchGeneral, fetchPreferences, queryPage, type Answer } from "../client.js";
import { askCreated, type GeneralEntity as EntityName, type ReceiptDoor } from "../general-receipt.js";
import type { Refusal } from "../pre-send.js";
import { isId, isRecord, prop } from "../rules.js";
import { CONTRACT_ENTITIES, lineKeysOf, type ById, type GeneralEntityDef, type Prefs } from "./family.js";
import { byId, missingReads, type GeneralWrite, type Reads, type Rec } from "./rules/index.js";
import { isStacksBill } from "./rules/holds-money.js";
import { listOf, text } from "./rules/record.js";

const FORK_ERROR: Failure = Object.freeze({ reason: "fork-error" });
const refusal = (failure: Failure): Refusal => ({ ok: false, ...failure });

/** Contract 1.4 gives an id no canonical form; QuickBooks' own has no leading zero. */
export const canonicalId = (id: string): string => id.replace(/^0+(?=.)/, "");
/** A stored record's version, as the receipt command takes one. */
export const isSyncToken = (value: unknown): value is string => isId(value);

/** One GET: its answer and whether it is a 2xx with no Fault, or null when none came. The failure the call holds after it is this GET's
 * own: the interceptors clear it on an answer and set it on an error. */
async function ask(get: () => Promise<Answer>): Promise<(Answer & { ok: boolean }) | null> {
  try {
    const answer = await get();
    return { ...answer, ok: answer.status >= 200 && answer.status <= 299 && isRecord(answer.data) && !Object.keys(answer.data).includes("Fault") };
  } catch (e) {
    if (e instanceof GuardRefusedError && e.rule === "query-limit") throw e;
    return null;
  }
}
/** What the call recorded for the GET just made; fork-error when that is nothing, as for a 2xx that isn't what was asked. */
const recorded = (): Failure => currentCall()?.failure ?? FORK_ERROR;

const faultCode = (data: unknown): unknown => {
  const errors = prop(prop(data, "Fault"), "Error");
  return Array.isArray(errors) ? prop(errors[0], "code") : undefined;
};
/** The key a by-id answer holds its record under, by the path asked. */
const KEYS: ReadonlyMap<string, string> = new Map([...CONTRACT_ENTITIES, "Invoice"].map((entity) => [entity.toLowerCase(), entity]));

export const readById: ById = async (path, id) => {
  const answer = await ask(() => fetchGeneral(path, id));
  const given = prop(answer?.data, KEYS.get(path) as string);
  // A settle takes an update off the pending list on this, so a server's error, or an answer that holds a record too, isn't one.
  if (answer !== null && faultCode(answer.data) === "610" && answer.status < 500 && given === undefined) {
    // An answer, not a failure of the call.
    clearFailure();
    return { kind: "missing" };
  }
  const record = answer?.ok === true ? given : undefined;
  if (!isRecord(record) || !isId(record.Id) || canonicalId(record.Id) !== canonicalId(id) || !isSyncToken(record.SyncToken)) return { kind: "failed", failure: recorded() };
  return { kind: "found", record };
};

export async function readPrefs(): Promise<{ ok: true; prefs: Prefs; accountingInfoPrefs: Rec } | Refusal> {
  const answer = await ask(fetchPreferences);
  const all = answer?.ok === true ? prop(answer.data, "Preferences") : undefined;
  const accountingInfoPrefs = prop(all, "AccountingInfoPrefs");
  // Without it the close date isn't known, which is not the same as none.
  if (!isRecord(accountingInfoPrefs)) return refusal(recorded());
  const currency = prop(all, "CurrencyPrefs");
  const home = prop(prop(currency, "HomeCurrency"), "value");
  const prefs = { multiCurrency: prop(currency, "MultiCurrencyEnabled") === true, homeCurrency: typeof home === "string" && home.trim() !== "" ? home : null, bookCloseDate: accountingInfoPrefs.BookCloseDate };
  return { ok: true, prefs, accountingInfoPrefs };
}

const PAGE = 1000;
/** Every row `where` finds, or the failure of any page. The guard bounds the pages. */
export async function queryAll(entity: string, where: string): Promise<{ ok: true; rows: Rec[] } | Refusal> {
  const rows: Rec[] = [];
  for (;;) {
    const answer = await ask(() => queryPage(`select * from ${entity} where ${where} startposition ${rows.length + 1} maxresults ${PAGE}`));
    const response = answer?.ok === true ? prop(answer.data, "QueryResponse") : undefined;
    const page = isRecord(response) ? (response[entity] === undefined ? [] : response[entity]) : undefined;
    if (!Array.isArray(page) || !page.every(isRecord)) return refusal(recorded());
    rows.push(...page);
    if (page.length < PAGE) return { ok: true, rows };
  }
}

const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
/** `YYYY-MM-DD` in New York. */
const dateAt = (time: number): string => NEW_YORK.format(time);
/** The same day two years before; the 28th for a leap day. */
const twoYearsBefore = (date: string): string => `${Number(date.slice(0, 4)) - 2}${date.slice(4).replace("-02-29", "-02-28")}`;

/** An ISO time as QuickBooks writes one, so it can stand in a query. */
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,16}(?:Z|[+-][0-9]{2}:[0-9]{2})$/;

/** What the reads are made with. `wall` is the kit's clock, `entity` the write's own. */
export type ReadContext = { company: string; door: ReceiptDoor; wall: () => number; entity: GeneralEntityDef };
type Got = { ok: true; reads: Partial<Reads> } | Refusal;

/** By-id reads: an id with no record is held as null, for the judge to decide. */
async function readRecords(path: "account" | "bill", ids: readonly string[]): Promise<{ ok: true; held: Map<string, Rec | null> } | Refusal> {
  const found: Rec[] = [];
  for (const id of ids) {
    const got = await readById(path, id);
    if (got.kind === "failed") return refusal(got.failure);
    if (got.kind === "missing") continue;
    // The judges read an account by both, and take one without them for an ordinary account.
    if (path === "account" && (typeof got.record.AccountType !== "string" || typeof got.record.AccountSubType !== "string")) return refusal(FORK_ERROR);
    found.push(got.record);
  }
  return { ok: true, held: byId(ids, found) };
}

const invoicesOf = ({ entity, fetched }: GeneralWrite): string | null => {
  if (entity === "Customer") return isId(fetched?.Id) ? `CustomerRef = '${canonicalId(fetched.Id)}'` : null;
  const made = prop(fetched?.MetaData, "CreateTime");
  return typeof made === "string" && TIME.test(made) ? `MetaData.LastUpdatedTime >= '${made}'` : null;
};

/** One of `missingReads`' list, read. What isn't this function's to read, such as the preferences step 4 gives, is fork-error. */
async function readOne(write: GeneralWrite, held: Reads, ctx: ReadContext, read: keyof Reads, ids: readonly string[]): Promise<Got> {
  const rowsOf = async (entity: string, where: string, as: (rows: Rec[]) => Partial<Reads>): Promise<Got> => {
    const got = await queryAll(entity, where);
    return got.ok ? { ok: true, reads: as(got.rows) } : got;
  };
  if (read === "accounts" || read === "linkedBills") {
    const got = await readRecords(read === "accounts" ? "account" : "bill", ids);
    return got.ok ? { ok: true, reads: { [read]: new Map([...(held[read] ?? []), ...got.held]) } } : got;
  }
  if (read === "stacksBills") {
    const bills = new Map(held.stacksBills);
    for (const id of ids) {
      const got = await queryAll("Bill", `VendorRef = '${id}'`);
      if (!got.ok) return got;
      bills.set(id, got.rows.filter(isStacksBill));
    }
    return { ok: true, reads: { stacksBills: bills } };
  }
  if (read === "recentStacksBills") return rowsOf("Bill", `TxnDate >= '${twoYearsBefore(dateAt(ctx.wall()))}'`, (rows) => ({ recentStacksBills: rows.filter(isStacksBill) }));
  if (read === "customers") return rowsOf("Customer", "Active IN (true, false)", (customers) => ({ customers }));
  if (read === "invoices") {
    const where = invoicesOf(write);
    return where === null ? refusal(FORK_ERROR) : rowsOf("Invoice", where, (invoices) => ({ invoices }));
  }
  if (read === "created") {
    const got = await askCreated(ctx.door, ctx.company, ctx.entity.entity as EntityName, canonicalId(text(write.fetched?.Id)));
    return got.ok ? { ok: true, reads: { created: { created: got.created, settled_by: got.settled_by } } } : { ok: false, reason: "write:receipt-failed", detail: {} };
  }
  if (read === "today") return { ok: true, reads: { today: dateAt(ctx.wall()) } };
  const lineKeys = read === "lineKeys" ? lineKeysOf(ctx.entity.schema) : null;
  return lineKeys === null ? refusal(FORK_ERROR) : { ok: true, reads: { lineKeys } };
}

/**
 * Every read the rules still need, over `base`, round by round until they list none. A round that lists only reads made already is
 * fork-error: by-id GETs have no limit of the guard's, so nothing else would end it. `missing` is a test's seam.
 */
export async function gatherReads(write: GeneralWrite, base: Reads, ctx: ReadContext, missing: typeof missingReads = missingReads): Promise<{ ok: true; reads: Reads } | Refusal> {
  let reads = base;
  const made = new Set<string>();
  for (let list = missing(write, reads); list.length > 0; list = missing(write, reads)) {
    const before = made.size;
    for (const { read, ids } of list) {
      const asks = ids.length === 0 ? [`${read}:`] : ids.map((id) => `${read}:${id}`);
      const fresh = asks.filter((ask) => !made.has(ask));
      if (fresh.length === 0) continue;
      fresh.forEach((ask) => made.add(ask));
      const got = await readOne(write, reads, ctx, read, ids.filter((id) => fresh.includes(`${read}:${id}`)));
      if (!got.ok) return got;
      reads = { ...reads, ...got.reads };
    }
    if (made.size === before) return refusal(FORK_ERROR);
  }
  return { ok: true, reads };
}

/** The link types read here: the rest are the rules' own (spec D10). */
const LINKED = ["vendorcredit", "journalentry"] as const;
const NOT_LINKED: Refusal = { ok: false, reason: "write:not-found", detail: { case: "linked" } };

/** After the rules: each vendor credit and journal entry a payment's lines link must be one QuickBooks has. Null when they are. */
export async function readLinked(fields: Rec): Promise<null | Refusal> {
  for (const { TxnId, TxnType } of listOf(fields.Line).flatMap((line) => listOf(line.LinkedTxn))) {
    const path = LINKED.find((type) => type === text(TxnType).toLowerCase().trim());
    if (path === undefined) continue;
    if (!isId(TxnId)) return NOT_LINKED;
    const got = await readById(path, canonicalId(TxnId));
    if (got.kind === "missing") return NOT_LINKED;
    if (got.kind === "failed") return refusal(got.failure);
  }
  return null;
}
