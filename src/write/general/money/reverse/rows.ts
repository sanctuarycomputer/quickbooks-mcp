// Sanctuary Computer (quickbooks-mcp-436): the reversal table, contract 1.4 §27 Reversals (docs/contracts/quickbooks.md in Stacksbot): for
// each original that has a row, whether it is inside the row's "Only when", and the one reversing record it makes. Reads accounts, never
// sends: the path checks and sends what it answers.
// Changed by Sanctuary Computer (quickbooks-mcp-537): read strictly. What a row can't read or carry is outside it, never dropped or guessed.
// Changed by Sanctuary Computer (quickbooks-mcp-586): and a reference, project or custom field it can't carry from where it is held, and a
// rate it would leave QuickBooks to pick.
import type { Refusal } from "../../../pre-send.js";
import { isId, isRecord } from "../../../rules.js";
import type { ById, Prefs, Rec } from "../../family.js";
import { listOf } from "../../rules/record.js";

/** The one record that reverses an original: its entity, and its fields but the date and the note. */
export type Reversal = { ok: true; entity: string; fields: Rec };
type Answer = Reversal | Refusal;
export type RowInput = { stored: Rec; prefs: Prefs; readById: ById };

/** A refusal, frozen: the constants below are shared by every answer, so no caller can change one. */
const refuse = (reason: string, kase = ""): Refusal => {
  const detail: Record<string, string> = kase === "" ? {} : { case: kase };
  return Object.freeze({ ok: false, reason, detail: Object.freeze(detail) });
};
/** Outside a row's "Only when" (contract 1.4 By-hand steps `narrowed`). */
export const NARROWED = refuse("write:no-reversal", "narrowed");
/** A cash or check line naming a customer (F2A2, By-hand steps `customer-line`). */
export const CUSTOMER_LINE = refuse("write:no-reversal", "customer-line");
/** Paid, applied or linked since (contract 1.4 By-hand steps `linked`). */
export const LINKED = refuse("write:no-reversal", "linked");
/** What QuickBooks wouldn't store: a line with no account, a posting side of neither kind (Intuit's required fields). */
export const MALFORMED = refuse("fork-error");

/** The two payee types the general tools send (contract 1.4 §22). */
const PAYEES: readonly string[] = Object.freeze(["Vendor", "Customer"]);
const EXPENSE_TYPES: readonly unknown[] = Object.freeze(["Expense", "Other Expense", "Cost of Goods Sold"]);
const PAYABLE_TYPES: readonly unknown[] = Object.freeze(["Accounts Payable", "Accounts Receivable"]);

/** A reference as the reversal sends it: its id alone, the name being QuickBooks'. Undefined for none. */
function refOf(value: unknown): Rec | undefined {
  return isRecord(value) && isId(value.value) ? { value: value.value } : undefined;
}
/** A currency as the original holds it, its code alone; undefined when it holds none. */
function currencyOf(value: unknown): Rec | undefined {
  return isRecord(value) && typeof value.value === "string" && value.value !== "" ? { value: value.value } : undefined;
}
/** The rate as the original holds it; undefined when it holds none. */
const rateOf = ({ ExchangeRate: rate }: Rec): number | undefined => (typeof rate === "number" && Number.isFinite(rate) ? rate : undefined);
/** `fields` without the names whose value is undefined: a part the original doesn't hold isn't sent. */
const defined = (fields: Rec): Rec => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));

/** An amount in cents, or undefined when it is no number or too large for whole cents: a text is none, whatever it spells. */
function centsOf(amount: unknown): number | undefined {
  const cents = typeof amount === "number" ? Math.round(amount * 100) : undefined;
  return Number.isSafeInteger(cents) ? cents : undefined;
}
/** A `CashBack.Amount` as a number: the one amount QuickBooks holds as text (contract 1.4's entities), read when it is plain decimal digits. */
const cashBackAmount = (amount: unknown): unknown => (typeof amount === "string" && /^[0-9]+(\.[0-9]+)?$/.test(amount) ? Number(amount) : amount);
/** An amount no row gives a meaning below zero, a Transfer's or a `CashBack`'s, in cents; undefined when it is none. */
function unsignedCents(amount: unknown): number | undefined {
  const cents = centsOf(amount);
  return cents !== undefined && cents >= 0 ? cents : undefined;
}
/**
 * Whether an amount holds a fraction of a cent, which a journal line in cents can't reverse exactly (spec D5). Exact at any size: a whole-cent
 * amount is the double nearest its cents over 100, and dividing the rounded cents by 100 gives that same double.
 */
function subCent(amount: unknown): boolean {
  return typeof amount === "number" && Math.round(amount * 100) / 100 !== amount;
}
/** Whether any amount of the original holds a fraction of a cent: its lines', its `CashBack`'s, a Transfer's. */
export function hasSubCent(stored: Rec): boolean {
  const back = isRecord(stored.CashBack) ? cashBackAmount(stored.CashBack.Amount) : undefined;
  return [stored.Amount, back, ...listOf(stored.Line).map((line) => line.Amount)].some(subCent);
}

/** Whether a part is there: a `null` is JSON's own "none", as a part left out is. */
const isHeld = (part: unknown): boolean => part !== undefined && part !== null;
/** The references a record, a line or its detail may hold, which a row carries by id. */
const CARRIED_REFS: readonly string[] = Object.freeze(["ClassRef", "DepartmentRef", "CustomerRef"]);
const holdsUnreadRef = (part: Rec): boolean => CARRIED_REFS.some((name) => isHeld(part[name]) && refOf(part[name]) === undefined);
/** A project or a custom field, which no row carries; an empty list of fields holds none. */
const holdsUncarried = ({ ProjectRef: project, CustomExtensions: custom }: Rec): boolean => isHeld(project) || (isHeld(custom) && !(Array.isArray(custom) && custom.length === 0));
const isUnreadMark = (mark: unknown): boolean => isHeld(mark) && typeof mark !== "boolean";
/** Whether a line posts nothing: only the Journal Entry row reads a line's `DetailType`, so in any other record every line posts. */
const isNote = (entity: string, line: Rec): boolean => entity === "JournalEntry" && line.DetailType === "DescriptionOnly";
/** A line and what its kind holds. */
const partsOf = (line: Rec): Rec[] => [line, ...listOf(line.JournalEntryLineDetail), ...listOf(line.AccountBasedExpenseLineDetail), ...listOf(line.DepositLineDetail)];
/**
 * Where each row carries a reference from, by id: the record's own, and the line detail it reads. A reference held anywhere else would be
 * dropped (quickbooks-mcp-586): on a line itself, in any other part of a line (a detail of another kind), or in a part of the record (its
 * `CashBack`). A cash or check line's `CustomerRef` is read by its row, which answers `customer-line`. Called only for the four entities
 * with a row (`index.ts` answers any other first), so the last is the Deposit's.
 */
function carriedBy(entity: string): { record: readonly string[]; detail: string; refs: readonly string[] } {
  if (entity === "JournalEntry") return { record: [], detail: "JournalEntryLineDetail", refs: ["ClassRef", "DepartmentRef"] };
  if (entity === "Purchase") return { record: ["DepartmentRef"], detail: "AccountBasedExpenseLineDetail", refs: ["ClassRef", "CustomerRef"] };
  if (entity === "Transfer") return { record: [], detail: "", refs: [] };
  return { record: ["DepartmentRef"], detail: "DepositLineDetail", refs: ["ClassRef"] };
}
/** Whether a part holds a reference its row doesn't carry from there, whatever it holds. */
const holdsDroppedRef = (part: Rec, carried: readonly string[]): boolean => CARRIED_REFS.some((name) => isHeld(part[name]) && !carried.includes(name));
/** Each object a part holds one level down, by its key: its own objects, and the objects in its own lists. */
const innerOf = (part: Rec): [string, Rec][] => Object.entries(part).flatMap(([key, value]) => listOf(value).map((inner): [string, Rec] => [key, inner]));
/**
 * Whether a part, or one of its objects but `skip` (a record's lines, judged one by one), holds a reference its row doesn't carry from there;
 * or one of its objects holds a project or custom fields, which no row carries from anywhere (spec-2 S6).
 */
function dropsRef(part: Rec, own: readonly string[], inner: (key: string) => readonly string[], skip?: string): boolean {
  return holdsDroppedRef(part, own) || innerOf(part).some(([key, held]) => key !== skip && (holdsDroppedRef(held, inner(key)) || holdsUncarried(held)));
}
/** Whether the original holds a part no row can read or carry, so a reversal would drop it or guess at it (quickbooks-mcp-537, -586). */
export function holdsUnread(entity: string, stored: Rec): boolean {
  const { Credit: credit, Adjustment: adjusting, ExchangeRate: rate, CurrencyRef: currency } = stored;
  if (isUnreadMark(credit) || isUnreadMark(adjusting)) return true;
  if (isHeld(rate) && rateOf(stored) === undefined) return true;
  if (isHeld(currency) && currencyOf(currency) === undefined) return true;
  // A project or custom fields on the record, as on a line: no row carries them (quickbooks-mcp-586).
  if (holdsUncarried(stored)) return true;
  const posting = listOf(stored.Line).filter((line) => !isNote(entity, line));
  if (holdsUnreadRef(stored) || posting.flatMap(partsOf).some((part) => holdsUnreadRef(part) || holdsUncarried(part))) return true;
  const { record, detail, refs } = carriedBy(entity);
  if (dropsRef(stored, record, () => [], "Line")) return true;
  return posting.some((line) => dropsRef(line, [], (key) => (key === detail ? refs : [])));
}
/** Whether a row that sends the currency as stored has none to send: the build step would make the reversal in the home currency. */
const lacksCurrency = (stored: Rec, { multiCurrency }: Prefs): boolean => multiCurrency && currencyOf(stored.CurrencyRef) === undefined;
/**
 * Whether a row that sends the currency and rate as stored would leave QuickBooks to pick the rate: a record in another currency than the
 * home one (or a home not known) holding no rate. Its reversal would post at another rate than the original's (quickbooks-mcp-586, 537 FA3).
 */
const lacksRate = (stored: Rec, prefs: Prefs): boolean => !isHome(stored, prefs) && rateOf(stored) === undefined;

/** Whether the stored total is the one the reversal cancels: a total that isn't held, or differs, posts something the row doesn't read. */
const totalIs = (stored: Rec, cents: number): boolean => centsOf(stored.TotalAmt) === cents;
const dollars = (cents: number): number => cents / 100;

/** Whether a record is in the company's home currency: always, in a company that isn't multi-currency. */
function isHome({ CurrencyRef: currency }: Rec, { multiCurrency, homeCurrency }: Prefs): boolean {
  if (!multiCurrency) return true;
  return homeCurrency !== null && isRecord(currency) && currency.value === homeCurrency;
}

/**
 * A stored payee type as the general tools send it, `Vendor` or `Customer`, read without regard to case (a Deposit line's may be stored
 * `CUSTOMER`); undefined for any other (DK5, DL5).
 */
const payeeType = (type: unknown): string | undefined => PAYEES.find((name) => typeof type === "string" && type.toLowerCase() === name.toLowerCase());
/** A Purchase's payee as the reversal names it: `null` for none, undefined for one the general tools can't name (DL5). */
function payeeOf(payee: unknown): { value: string; type: string } | null | undefined {
  if (payee === undefined) return null;
  const type = isRecord(payee) ? payeeType(payee.type) : undefined;
  return type !== undefined && isRecord(payee) && isId(payee.value) ? { value: payee.value, type } : undefined;
}

/** Each account the references name, read by id; or the read's refusal. */
async function accounts(refs: readonly Rec[], readById: ById): Promise<{ ok: true; records: Rec[] } | Refusal> {
  const records: Rec[] = [];
  for (const ref of refs) {
    const got = await readById("account", ref.value as string);
    if (got.kind === "missing") return refuse("write:not-found");
    if (got.kind === "failed") return { ok: false, ...got.failure };
    // An account whose type it can't read is judged by none of the rows' guards: never taken as allowed (L-SEC-2).
    if (typeof got.record.AccountType !== "string") return NARROWED;
    records.push(got.record);
  }
  return { ok: true, records };
}
const isExpense = ({ Classification: kind, AccountType: type }: Rec): boolean => kind === "Expense" || EXPENSE_TYPES.includes(type);

/** One journal line: the side by the sign of `cents` (a negative amount posts the other side), the amount always positive. */
function journalLine(side: "Debit" | "Credit", cents: number, parts: { AccountRef: Rec; Entity?: Rec; ClassRef?: Rec; DepartmentRef?: Rec }): Rec {
  const posted = cents < 0 ? (side === "Debit" ? "Credit" : "Debit") : side;
  return { DetailType: "JournalEntryLineDetail", Amount: dollars(Math.abs(cents)), JournalEntryLineDetail: defined({ PostingType: posted, ...parts }) };
}
/** The other posting side; undefined for anything else. */
const flipped = (side: unknown): "Debit" | "Credit" | undefined => (side === "Debit" ? "Credit" : side === "Credit" ? "Debit" : undefined);
/** A stored payee as a journal line's `Entity` names it, the type taken from the stored line (GJ10); undefined for one it can't (DK5). */
function entityOf(type: unknown, payee: unknown): Rec | undefined {
  const named = payeeType(type);
  const ref = refOf(payee);
  return named === undefined || ref === undefined ? undefined : { Type: named, EntityRef: ref };
}

/** The tax parts a journal line or entry can hold: the row reads none of them, so an entry holding one is outside it (spec D10). */
const LINE_TAX: readonly string[] = Object.freeze(["TaxCodeRef", "TaxAmount", "TaxApplicableOn", "TaxInclusiveAmt"]);
function isTaxed(stored: Rec): boolean {
  const tax = stored.TxnTaxDetail;
  if (isRecord(tax) && (listOf(tax.TaxLine).length > 0 || (tax.TotalTax !== undefined && centsOf(tax.TotalTax) !== 0))) return true;
  return listOf(stored.Line).some((line) => isRecord(line.JournalEntryLineDetail) && LINE_TAX.some((name) => (line.JournalEntryLineDetail as Rec)[name] !== undefined));
}
/** A card line a person has since marked billable, or billed: a credit can't carry the status, so the charge would stay billable (spec D11). */
const isBillable = (line: Rec): boolean => isRecord(line.AccountBasedExpenseLineDetail) && line.AccountBasedExpenseLineDetail.BillableStatus !== undefined && line.AccountBasedExpenseLineDetail.BillableStatus !== "NotBillable";

/** Journal Entry: every line's side flipped, its account, `Entity` (the stored `Type`), class and department kept (spec D2); the currency, rate and `Adjustment` as stored. */
export async function journalEntry({ stored, prefs }: RowInput): Promise<Answer> {
  if (isTaxed(stored) || lacksCurrency(stored, prefs) || lacksRate(stored, prefs)) return NARROWED;
  const lines: Rec[] = [];
  for (const line of listOf(stored.Line)) {
    // A description-only line posts nothing (430 findings.md:44): nothing to reverse. Any other line but a journal line is outside the row.
    if (isNote("JournalEntry", line)) continue;
    if (line.DetailType !== "JournalEntryLineDetail") return NARROWED;
    const detail = line.JournalEntryLineDetail;
    if (!isRecord(detail)) return MALFORMED;
    // As D11 for a card line: a journal line can't send a billable status, so a billable one would stay billable (spec D12).
    if (detail.BillableStatus !== undefined && detail.BillableStatus !== "NotBillable") return NARROWED;
    const side = flipped(detail.PostingType);
    const account = refOf(detail.AccountRef);
    if (side === undefined || account === undefined) return MALFORMED;
    const cents = centsOf(line.Amount);
    if (cents === undefined) return NARROWED;
    let entity: Rec | undefined;
    if (detail.Entity !== undefined) {
      // DK5: a payee of another type, such as an employee a person set since, can't be named again.
      entity = isRecord(detail.Entity) ? entityOf(detail.Entity.Type, detail.Entity.EntityRef) : undefined;
      if (entity === undefined) return NARROWED;
    }
    lines.push(journalLine(side, cents, { AccountRef: account, Entity: entity, ClassRef: refOf(detail.ClassRef), DepartmentRef: refOf(detail.DepartmentRef) }));
  }
  if (lines.length === 0) return MALFORMED;
  return { ok: true, entity: "JournalEntry", fields: defined({ Line: lines, CurrencyRef: currencyOf(stored.CurrencyRef), ExchangeRate: rateOf(stored), Adjustment: stored.Adjustment === true ? true : undefined }) };
}

/** A Purchase's lines when every one is account-based, each as the strict line holds it; undefined when one isn't. */
function accountLines(stored: Rec): Rec[] | undefined {
  const lines = listOf(stored.Line);
  const based = lines.every((line) => line.ItemBasedExpenseLineDetail === undefined && isRecord(line.AccountBasedExpenseLineDetail) && refOf(line.AccountBasedExpenseLineDetail.AccountRef) !== undefined);
  if (!based || lines.length === 0) return undefined;
  return lines.map((line) => {
    const detail = line.AccountBasedExpenseLineDetail as Rec;
    const parts = defined({ AccountRef: refOf(detail.AccountRef), ClassRef: refOf(detail.ClassRef), CustomerRef: refOf(detail.CustomerRef) });
    return defined({ DetailType: "AccountBasedExpenseLineDetail", Amount: line.Amount, Description: typeof line.Description === "string" ? line.Description : undefined, AccountBasedExpenseLineDetail: parts });
  });
}

/** The two card rows: the same Purchase with `Credit` the other way, its account, lines, payee, department, currency and rate. */
function card({ stored, prefs }: RowInput, credit: boolean): Answer {
  if (lacksCurrency(stored, prefs) || lacksRate(stored, prefs)) return NARROWED;
  const lines = accountLines(stored);
  const account = refOf(stored.AccountRef);
  const payee = payeeOf(stored.EntityRef);
  if (lines === undefined || payee === undefined || account === undefined) return NARROWED;
  if (listOf(stored.Line).some(isBillable)) return NARROWED;
  const amounts = lines.map((line) => centsOf(line.Amount));
  if (amounts.some((cents) => cents === undefined)) return NARROWED;
  if (!totalIs(stored, amounts.reduce((sum: number, cents) => sum + (cents as number), 0))) return NARROWED;
  const fields = defined({
    PaymentType: "CreditCard",
    ...(credit ? { Credit: true } : {}),
    AccountRef: account,
    EntityRef: payee ?? undefined,
    Line: lines,
    DepartmentRef: refOf(stored.DepartmentRef),
    CurrencyRef: currencyOf(stored.CurrencyRef),
    ExchangeRate: rateOf(stored),
  });
  return { ok: true, entity: "Purchase", fields };
}

/** Purchase by cash or check: a Journal Entry posting each expense line back against the paying account, which names the payee. */
async function cashOrCheck({ stored, prefs, readById }: RowInput): Promise<Answer> {
  const lines = accountLines(stored);
  const paying = refOf(stored.AccountRef);
  const payee = payeeOf(stored.EntityRef);
  if (!isHome(stored, prefs) || lines === undefined || payee === undefined || paying === undefined) return NARROWED;
  // F2A2: the journal line can't carry the customer without leaving the expense billable.
  if (lines.some((line) => (line.AccountBasedExpenseLineDetail as Rec).CustomerRef !== undefined)) return CUSTOMER_LINE;
  const read = await accounts(lines.map((line) => (line.AccountBasedExpenseLineDetail as Rec).AccountRef as Rec), readById);
  if (!read.ok) return read;
  // A journal line on either would need a payee of its own.
  if (read.records.some(({ AccountType: type }) => PAYABLE_TYPES.includes(type))) return NARROWED;
  const department = refOf(stored.DepartmentRef);
  const journal: Rec[] = [];
  let total = 0;
  for (const line of lines) {
    const cents = centsOf(line.Amount);
    if (cents === undefined) return NARROWED;
    total += cents;
    const { AccountRef: account, ClassRef: kind } = line.AccountBasedExpenseLineDetail as Rec;
    journal.push(journalLine("Credit", cents, { AccountRef: account as Rec, ClassRef: kind as Rec | undefined, DepartmentRef: department }));
  }
  if (!totalIs(stored, total)) return NARROWED;
  const entity = payee === null ? undefined : { Type: payee.type, EntityRef: { value: payee.value } };
  journal.push(journalLine("Debit", total, { AccountRef: paying, Entity: entity, DepartmentRef: department }));
  return { ok: true, entity: "JournalEntry", fields: { Line: journal } };
}

/** Purchase: by its payment type and `Credit`. */
export async function purchase(input: RowInput): Promise<Answer> {
  const { PaymentType: type, Credit: credit } = input.stored;
  if (credit === true) return type === "CreditCard" ? card(input, false) : NARROWED;
  if (type === "CreditCard") return card(input, true);
  return type === "Cash" || type === "Check" ? cashOrCheck(input) : NARROWED;
}

/** Transfer: its accounts swapped, both in the home currency. */
export async function transfer({ stored, prefs, readById }: RowInput): Promise<Answer> {
  const from = refOf(stored.FromAccountRef);
  const to = refOf(stored.ToAccountRef);
  if (from === undefined || to === undefined) return MALFORMED;
  if (unsignedCents(stored.Amount) === undefined) return NARROWED;
  if (prefs.multiCurrency) {
    const read = await accounts([from, to], readById);
    if (!read.ok) return read;
    if (!read.records.every((account) => isHome(account, prefs))) return NARROWED;
  }
  return { ok: true, entity: "Transfer", fields: { FromAccountRef: to, ToAccountRef: from, Amount: stored.Amount } };
}

/** Deposit: a Journal Entry with the opposite postings, a line per deposit line and `CashBack`, and the deposit account's. */
export async function deposit({ stored, prefs, readById }: RowInput): Promise<Answer> {
  const into = refOf(stored.DepositToAccountRef);
  if (into === undefined) return MALFORMED;
  if (!isHome(stored, prefs)) return NARROWED;
  const department = refOf(stored.DepartmentRef);
  const journal: Rec[] = [];
  const customers: Rec[] = [];
  let total = 0;
  for (const line of listOf(stored.Line)) {
    const detail = line.DepositLineDetail;
    const cents = centsOf(line.Amount);
    const account = isRecord(detail) ? refOf(detail.AccountRef) : undefined;
    if (!isRecord(detail) || account === undefined) return MALFORMED;
    if (cents === undefined) return NARROWED;
    let entity: Rec | undefined;
    if (detail.Entity !== undefined) {
      // DK5: its type as the stored line holds it; another type can't be named again.
      entity = isRecord(detail.Entity) ? entityOf(detail.Entity.type, detail.Entity) : undefined;
      if (entity === undefined) return NARROWED;
      if (entity.Type === "Customer") customers.push(account);
    }
    total += cents;
    journal.push(journalLine("Debit", cents, { AccountRef: account, Entity: entity, ClassRef: refOf(detail.ClassRef), DepartmentRef: department }));
  }
  if (journal.length === 0) return MALFORMED;
  // DJ6: a customer on an expense account would make the journal line billable.
  const read = await accounts(customers, readById);
  if (!read.ok) return read;
  if (read.records.some(isExpense)) return NARROWED;
  if (stored.CashBack !== undefined) {
    const back = stored.CashBack;
    const account = isRecord(back) ? refOf(back.AccountRef) : undefined;
    if (!isRecord(back) || account === undefined) return MALFORMED;
    const cents = unsignedCents(cashBackAmount(back.Amount));
    if (cents === undefined) return NARROWED;
    total -= cents;
    journal.push(journalLine("Credit", cents, { AccountRef: account, DepartmentRef: department }));
  }
  if (!totalIs(stored, total)) return NARROWED;
  journal.push(journalLine("Credit", total, { AccountRef: into, DepartmentRef: department }));
  return { ok: true, entity: "JournalEntry", fields: { Line: journal } };
}
