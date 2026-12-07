// Sanctuary Computer (quickbooks-mcp-286): the input normalizer (spec A5.1-A5.3, A5.13, A6.3, A6.4; D6, D8, D9). Every
// search handler calls normalizeSearch on the criteria it is about to hand `find*`, and every report handler calls
// normalizeReport on its options before `report*`: a refusal records a `fork-error` with D6's sentence and sends nothing.
// The patterns are the fork review's §Allowlist (query and reports/<Name> rows), transcribed by contract §6.
// Changed by Sanctuary Computer (quickbooks-mcp-404): an own __proto__ key crosses zod under OWN_PROTO (keepOwnProto), so it is refused or warned about as any other unknown key.
import QuickBooks from "node-quickbooks";
import { z } from "zod";
import { recordFailure, type Failure } from "../clients/call-context.js";
import type { ToolResponse } from "../types/tool-response.js";
import { buildQuickbooksSearchCriteria } from "./build-quickbooks-search-criteria.js";

// node-quickbooks' own operator list (index.js:24): an operator outside it never reaches the statement.
const QUERY_OPERATORS: readonly string[] = (QuickBooks as unknown as { QUERY_OPERATORS: string[] }).QUERY_OPERATORS;

const NAME = /^[A-Za-z][A-Za-z0-9.]{0,63}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const IDS = /^[0-9]{1,20}(,[0-9]{1,20})*$/;
const SORT_BY = /^[A-Za-z_]{1,64}$/;
/**
 * A C0 or C1 control character or DEL (U+0000-U+001F, U+007F-U+009F), read per UTF-16 code unit (no-control-regex).
 * Exported for its bounds table: U+00A0 is refused earlier, as a separator, so only a direct case decides the top bound.
 */
export function hasControl(v: string): boolean {
  for (let i = 0; i < v.length; i++) {
    const c = v.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}
/** `\p{Zs}` other than U+0020, and U+0085, U+2028, U+2029 (contract §6's `query` rule at 66cd209c). */
const SEPARATOR = /(?! )\p{Zs}|[\u0085\u2028\u2029]/u;
/** `from` as a word: no letter, digit or `_` on either side, any case (contract §6's `query` rule). */
const FROM_WORD = /(?<![A-Za-z0-9_])from(?![A-Za-z0-9_])/i;
const MAX_STRING = 200;
const MAX_LIMIT = 1000;

/** The three whose upstream tool files have the count form (D9): only there is a lone `count: true` accepted. */
const COUNT_TOOLS: readonly string[] = ["search_bills", "search_customers", "search_vendors"];
/** The three that take their page keys only inside `criteria`, so their next offset is passed there (A5.11). */
export const CRITERIA_ONLY_TOOLS: readonly string[] = ["search_accounts", "search_invoices", "search_items"];

/** The keys of one `{field, value, operator?}` criterion, and the refusal of any other key on one. */
const ENTRY_KEYS: readonly string[] = ["field", "value", "operator"];
const EXTRA_KEY = "a criterion has a key other than field, value and operator";

type PageKey = "limit" | "offset" | "asc" | "desc";
const PAGE_KEYS: readonly PageKey[] = ["limit", "offset", "asc", "desc"];

export type SearchTop = { limit?: unknown; offset?: unknown; count?: unknown };
export type SearchNormalized =
  | { ok: true; criteria: object | unknown[]; usedOffset: number; count: boolean; criteriaOffset: boolean }
  | { ok: false; failure: Failure };
export type ReportNormalized = { ok: true; options: object } | { ok: false; failure: Failure };

/** D6's criteria refusal. */
export function searchRefusalText(what: string): string {
  return `The search was refused before reaching QuickBooks: ${what}. Use limit up to 1000 and page with offset.`;
}

/** D6's report-option refusal. */
export function reportRefusalText(option: string): string {
  return `The report was refused before reaching QuickBooks: ${option} isn't a valid value.`;
}

/** Records the refusal on the call (a no-op outside one) and answers the handler's error path; no request was made. */
export function refusal(failure: Failure): ToolResponse<never> {
  recordFailure(failure);
  return { result: null, isError: true, error: failure.text as string };
}

class Refused extends Error {
  constructor(readonly what: string) {
    super(what);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * zod's loose and passthrough objects drop a key named __proto__ by name, so an own __proto__ key is carried across zod
 * under OWN_PROTO. A key already starting with OWN_PROTO is escaped (prefixed again), so the renaming is one-to-one;
 * sentKey names a key as sent.
 */
export const OWN_PROTO = "__proto__ (own key)";
const carried = (k: string): boolean => k === "__proto__" || k.startsWith(OWN_PROTO);
const escapeKey = (k: string): string => (k.startsWith(OWN_PROTO) ? OWN_PROTO + k : k);
export function renameOwnProto(raw: unknown): unknown {
  if (!isRecord(raw) || !Object.keys(raw).some(carried)) return raw;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) out[k === "__proto__" ? OWN_PROTO : escapeKey(k)] = v;
  return out;
}
export const keepOwnProto = <T extends z.ZodType>(schema: T) => z.preprocess(renameOwnProto, schema);
export const sentKey = (k: string): string => (k === OWN_PROTO ? "__proto__" : k.startsWith(OWN_PROTO) ? k.slice(OWN_PROTO.length) : k);

/** An integer from `lo` to `hi`; never a string, so `"2"` is refused. */
const wholeIn = (v: unknown, lo: number, hi: number): boolean => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

function checkName(name: unknown, what: string): string {
  if (typeof name !== "string" || !NAME.test(name) || FROM_WORD.test(name)) throw new Refused(what);
  return name;
}

function checkScalar(v: unknown, field: string): void {
  if (typeof v === "boolean") return;
  if (Number.isFinite(v)) return;
  if (typeof v === "string") {
    if (SEPARATOR.test(v)) throw new Refused(`the value for ${field} holds a space other than a plain space`);
    if (v.length > MAX_STRING || v.includes("\\") || hasControl(v)) throw new Refused(`the value for ${field} isn't valid`);
    if (FROM_WORD.test(v)) throw new Refused(`the value for ${field} holds the word from`);
    return;
  }
  throw new Refused(`the value for ${field} isn't valid`);
}

function checkValue(v: unknown, field: string): void {
  // An array (for IN) of scalars: checkScalar refuses a nested array, as anything that isn't one.
  if (Array.isArray(v)) {
    for (const e of v) checkScalar(e, field);
    return;
  }
  checkScalar(v, field);
}

function checkPageValue(key: PageKey, v: unknown): void {
  if (key === "limit") {
    if (!wholeIn(v, 1, MAX_LIMIT)) throw new Refused("limit must be a whole number from 1 to 1000");
  } else if (key === "offset") {
    if (!wholeIn(v, 1, Infinity)) throw new Refused("offset must be a whole number of at least 1");
  } else {
    checkName(v, `${key} must name a field`);
  }
}

/** One walk over every shape the criteria arrive in, keys compared case-insensitively (fork review §Page size). */
class Walk {
  readonly page = new Map<PageKey, unknown>();
  /** Each `count` seen; `inArray` when it came from inside an array (an entry or a record), never the count form. */
  readonly counts: { value: unknown; inArray: boolean }[] = [];
  filters = 0;

  /** A key or `{field}` name that isn't a filter: true when it was taken as a page key or `count`. */
  private special(name: string, value: unknown, inArray: boolean): boolean {
    const lower = name.toLowerCase();
    if (lower === "fetchall") throw new Refused("fetchAll isn't supported");
    if (lower === "count") {
      this.counts.push({ value, inArray });
      return true;
    }
    const key = PAGE_KEYS.find((k) => k === lower);
    if (key === undefined) return false;
    if (this.page.has(key)) throw new Refused(`${key} is given more than once`);
    checkPageValue(key, value);
    this.page.set(key, value);
    return true;
  }

  /** A plain record's keys (the whole criteria object, or one record in an array): each key a field, its value `=` or `IN`. */
  record(rec: Record<string, unknown>, inArray: boolean): Record<string, unknown> {
    const kept: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (v === undefined || this.special(k, v, inArray)) continue;
      checkName(k, "a field name isn't valid");
      checkValue(v, k);
      kept[k] = v;
      this.filters++;
    }
    return kept;
  }

  /** A `{field, value, operator?}` entry, as node-quickbooks' toCriterion reads one. */
  entry(e: Record<string, unknown>): Record<string, unknown> | null {
    if (Object.keys(e).some((k) => !ENTRY_KEYS.includes(k))) throw new Refused(EXTRA_KEY);
    const field = checkName(e.field, "a field name isn't valid");
    if (this.special(field, e.value, true)) return null;
    if (e.operator !== undefined && !QUERY_OPERATORS.includes(e.operator as string)) throw new Refused(`the operator isn't one of ${QUERY_OPERATORS.join(" ")}`);
    checkValue(e.value, field);
    this.filters++;
    return e.operator === undefined ? { field, value: e.value } : { field, value: e.value, operator: e.operator };
  }

  /**
   * An object holding both `field` and `value`: node-quickbooks' toCriterion reads it as one criterion and ignores every
   * other key, so each other key is a page key (or count/fetchAll, refused as anywhere), or refused, never lost.
   */
  objectEntry(rec: Record<string, unknown>): Record<string, unknown>[] {
    const own: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (ENTRY_KEYS.includes(k)) own[k] = v;
      else if (v !== undefined && !this.special(k, v, false)) throw new Refused(EXTRA_KEY);
    }
    const e = this.entry(own);
    return e === null ? [] : [e];
  }

  top(top: SearchTop): void {
    for (const key of ["limit", "offset", "count"] as const) {
      if (top[key] !== undefined) this.special(key, top[key], false);
    }
  }
}

/** The count form (D9): accepted only on the three, as a lone `count: true` key with no criterion and no page key. */
function countForm(tool: string, w: Walk): boolean {
  if (w.counts.length === 0) return false;
  if (!COUNT_TOOLS.includes(tool)) throw new Refused("count isn't supported by this tool");
  const [c] = w.counts;
  if (w.counts.length > 1 || c.inArray || c.value !== true || w.filters > 0 || w.page.size > 0) {
    throw new Refused("count is supported only as count: true with no other criterion and no page key");
  }
  return true;
}

function pageEntries(w: Walk): { field: string; value: unknown }[] {
  const out = PAGE_KEYS.filter((k) => w.page.has(k)).map((k) => ({ field: k, value: w.page.get(k) }));
  if (!w.page.has("limit")) out.push({ field: "limit", value: MAX_LIMIT });
  return out;
}

/**
 * Checks the criteria a search handler is about to pass `find*`, with the tool's own top-level page keys in `top`, and
 * gives them back with the page keys under their exact names and `limit` 1000 when none is given: an array stays an
 * array, a plain object of field keys stays an object, and an object holding both `field` and `value` (one criterion,
 * as node-quickbooks' toCriterion reads it) comes back as an array of that one entry with the page entries after it, so
 * node-quickbooks reads each as before. `usedOffset` is the `startposition` the
 * request carries (`1` when no offset is given); `criteriaOffset` is true for the three tools whose offset goes inside
 * `criteria`.
 */
export function normalizeSearch(tool: string, criteria: unknown, top: SearchTop = {}): SearchNormalized {
  try {
    const w = new Walk();
    w.top(top);
    let out: object | unknown[];
    if (criteria === undefined || criteria === null) {
      out = {};
    } else if (Array.isArray(criteria)) {
      const kept: unknown[] = [];
      for (const el of criteria) {
        if (!isRecord(el)) throw new Refused("each criterion must be an object");
        if ("field" in el && "value" in el) {
          const e = w.entry(el);
          if (e !== null) kept.push(e);
        } else {
          const r = w.record(el, true);
          if (Object.keys(r).length > 0) kept.push(r);
        }
      }
      out = kept;
    } else if (isRecord(criteria) && "field" in criteria && "value" in criteria) {
      out = w.objectEntry(criteria);
    } else if (isRecord(criteria)) {
      out = w.record(criteria, false);
    } else {
      throw new Refused("criteria must be an object or an array");
    }
    if (countForm(tool, w)) {
      return { ok: true, criteria: { count: true }, usedOffset: 1, count: true, criteriaOffset: false };
    }
    const page = pageEntries(w);
    const criteriaOut = Array.isArray(out) ? [...out, ...page] : { ...out, ...Object.fromEntries(page.map((p) => [p.field, p.value])) };
    const usedOffset = (w.page.get("offset") as number | undefined) ?? 1;
    return { ok: true, criteria: criteriaOut, usedOffset, count: false, criteriaOffset: CRITERIA_ONLY_TOOLS.includes(tool) };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return refusedSearch(e.what);
  }
}

/**
 * For the seven handlers that build their criteria with buildQuickbooksSearchCriteria: checks every value the builder
 * dereferences before it runs (its `filters` or `criteria` list must be an array of objects whose keys are field,
 * value and operator only, and only one of the two may be given, since the builder would drop the other), then builds
 * and normalizes. The builder walk (fix round 2) is in the task-8 report: every key it reads, drops or passes is seen
 * here or by normalizeSearch first.
 */
export function normalizeBuiltSearch(tool: string, input: unknown): SearchNormalized {
  if (isRecord(input)) {
    const lists = (["filters", "criteria"] as const).filter((k) => input[k] !== undefined && input[k] !== null);
    if (lists.length > 1) return refusedSearch("give filters or criteria, not both");
    for (const key of lists) {
      const list = input[key];
      if (!Array.isArray(list)) return refusedSearch(`${key} must be an array`);
      if (!list.every(isRecord)) return refusedSearch("each criterion must be an object");
      // The builder copies only field, value and operator of each element: any other key would be lost (TB8-1).
      if (list.some((el) => Object.keys(el).some((k) => !ENTRY_KEYS.includes(k)))) return refusedSearch(EXTRA_KEY);
    }
    // An object with both field and value is one criterion (TB8-2): normalizeSearch reads it, page keys beside it
    // included, as node-quickbooks does; the builder would turn its three keys into three filters. A filters or
    // criteria list beside it would be lost, and objectEntry refuses that key like any other non-page key.
    if ("field" in input && "value" in input) return normalizeSearch(tool, input);
  }
  return normalizeSearch(tool, buildQuickbooksSearchCriteria(input as Record<string, unknown>));
}

const refusedSearch = (what: string): SearchNormalized => ({ ok: false, failure: { reason: "fork-error", text: searchRefusalText(what) } });

const MIXED = "give every criterion as {field, value} or every one as {key, value}, not both";
const KEY_EXTRA = "a criterion given as {key, value} has a key other than key and value";

export type CountToolCriteria = { ok: true; criteria: object | unknown[] } | { ok: false; failure: Failure };

/**
 * The three count tools (search_bills, search_customers, search_vendors) take a `criteria` list in one of two forms
 * beside their top-level options, and fold it into what their handler hands normalizeSearch. This reads the list as
 * sent (the tool schemas keep unknown keys, TC12-2), so nothing the caller gave is lost in the fold:
 * - a list that mixes the forms, or an element holding both `field` and `key`, is refused (fix 1b);
 * - the `{field, value, operator?}` form goes on as a list with the top-level options as entries after it, where
 *   normalizeSearch refuses any other key on an entry and a page key or count given twice (TC12-1, TC12-2);
 * - the `{key, value}` form is folded into one record over the top-level options, so each key is checked here first: a
 *   key other than key and value is refused (an `operator` would be lost), and so is a key given twice in the list, or
 *   given in the list and at the top level, compared case-insensitively (one would replace the other) (TC12-1, TC12-2);
 *   a key spelled exactly field, value or operator is refused too, after the element's own keys and before a key given
 *   twice, since the folded record would read as one {field, value, operator} entry (394, QB2); and each key is kept as
 *   an own key of the record, __proto__ included, so normalizeSearch checks its name (394, QA1, QB1).
 */
export function countToolCriteria(criteria: unknown[], options: Record<string, unknown>): CountToolCriteria {
  if (criteria.length === 0) return { ok: true, criteria: { ...options } };
  const isField = (c: unknown): boolean => isRecord(c) && "field" in c;
  if (criteria.some((c) => isField(c) && "key" in (c as object)) || (criteria.some(isField) && !criteria.every(isField))) {
    return refusedSearch(MIXED);
  }
  if (isField(criteria[0])) {
    return { ok: true, criteria: [...criteria, ...Object.entries(options).map(([field, value]) => ({ field, value }))] };
  }
  // Each key by its lower case, to the spelling it was first given in (the top level first), which the refusal names.
  const seen = new Map(Object.keys(options).map((k) => [k.toLowerCase(), k]));
  const out: Record<string, unknown> = { ...options };
  for (const c of criteria as Record<string, unknown>[]) {
    if (Object.keys(c).some((k) => k !== "key" && k !== "value")) return refusedSearch(KEY_EXTRA);
    const key = String(c.key);
    // 394 (286's QB2): normalizeSearch reads a record holding these exact keys as one entry, so they can't be fold keys.
    if (ENTRY_KEYS.includes(key)) return refusedSearch(`${key} can't be the key of a {key, value} criterion`);
    const first = seen.get(key.toLowerCase());
    if (first !== undefined) return refusedSearch(`${first} is given more than once`);
    seen.set(key.toLowerCase(), key);
    // A null value is skipped as upstream's fold did (the tool schemas refuse null, so only a direct call sends one).
    // 394 (286's QA1, QB1): each key is defined as an own property, never assigned, so __proto__ stays a key (an
    // assignment would hit the prototype setter and drop it) and normalizeSearch refuses its name as every form does.
    if (c.value !== undefined && c.value !== null) {
      Object.defineProperty(out, key, { value: c.value, enumerable: true, writable: true, configurable: true });
    }
  }
  return { ok: true, criteria: out };
}

type OptionRule = (v: unknown) => boolean;
const matches = (re: RegExp): OptionRule => (v) => typeof v === "string" && re.test(v);
const oneOf = (values: readonly string[]): OptionRule => (v) => values.includes(v as string);
const periods: OptionRule = (v) => wholeIn(v, 1, 999);

// The enums are each tool schema's own (src/tools/get-*.tool.ts); the keys are contract §6's Report query keys.
const METHOD = oneOf(["Cash", "Accrual"]);
const SUMMARIZE = oneOf(["Total", "Month", "Week", "Days"]);
const AGING = oneOf(["Current", "Report_Date"]);
const DATES: Record<string, OptionRule> = { start_date: matches(DATE), end_date: matches(DATE) };
const ID = matches(IDS);
const AGED = { report_date: matches(DATE), aging_method: AGING, days_per_aging_period: periods, num_periods: periods };

const REPORT_RULES = {
  get_aged_payables: { ...AGED, vendor: ID },
  get_aged_receivables: { ...AGED, customer: ID },
  get_balance_sheet: { ...DATES, accounting_method: METHOD, summarize_column_by: SUMMARIZE },
  get_cash_flow: { ...DATES, summarize_column_by: SUMMARIZE },
  get_customer_balance: { report_date: matches(DATE), customer: ID, summarize_column_by: SUMMARIZE },
  get_customer_sales: { ...DATES, customer: ID, summarize_column_by: SUMMARIZE },
  get_general_ledger: { ...DATES, accounting_method: METHOD, account: ID, source_account: ID, sort_by: matches(SORT_BY) },
  get_profit_and_loss: {
    ...DATES,
    accounting_method: METHOD,
    summarize_column_by: oneOf(["Total", "Month", "Week", "Days", "Classes"]),
    customer: ID,
    vendor: ID,
    item: ID,
    department: ID,
    class: ID,
  },
  get_trial_balance: { ...DATES, accounting_method: METHOD },
  get_vendor_balance: { report_date: matches(DATE), vendor: ID, summarize_column_by: SUMMARIZE },
  get_vendor_expenses: { ...DATES, vendor: ID, summarize_column_by: SUMMARIZE, accounting_method: METHOD },
} satisfies Record<string, Record<string, OptionRule>>;

export type ReportTool = keyof typeof REPORT_RULES;

/** The 11 report tools (contract §4's `reports/<Name>` rows): the tools whose result is a QuickBooks report (A5.5). */
export const REPORT_TOOLS: readonly string[] = Object.keys(REPORT_RULES);

/** Checks a report handler's options against its keys' patterns (A6.4); none of them admits `&`, `#`, `=` or `%`. Gives back only those keys. */
export function normalizeReport(tool: ReportTool, options: unknown): ReportNormalized {
  const refuse = (option: string): ReportNormalized => ({ ok: false, failure: { reason: "fork-error", text: reportRefusalText(option) } });
  if (options === undefined || options === null) return { ok: true, options: {} };
  if (!isRecord(options)) return refuse("options");
  const rules: Record<string, OptionRule> = REPORT_RULES[tool];
  // Only the keys checked here are passed on: a key with no rule never reaches the handler (T8-6).
  const checked: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(rules)) {
    const v = options[key];
    if (v === undefined) continue;
    if (!rule(v)) return refuse(key);
    checked[key] = v;
  }
  return { ok: true, options: checked };
}
