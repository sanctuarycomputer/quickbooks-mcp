// Sanctuary Computer (quickbooks-mcp-442): the rules about the record itself, contract 1.4 §24's General rules
// (docs/contracts/quickbooks.md in Stacksbot). Pure: no network, no clock, nothing given is changed.
import { ruleClosed, type RuleAnswer } from "../../rules.js";
import { changed, isMoney, made, own, refuse, setsInactive, text, unread } from "./record.js";
import type { GeneralWrite, Reads } from "./types.js";

const LISTS: readonly string[] = ["Vendor", "Customer", "Account", "Class", "Item"];
/** The ops over a stored record: each is an update to every rule. */
const UPDATES: readonly string[] = ["update", "inactivate", "restore"];
const OPS: readonly string[] = [...UPDATES, "create", "reverse"];

/** The backstop for the registration list, and for an op and a stored record that don't go together: a judge tells an update by `fetched`. */
export function judgeEntity({ entity, op, fields, fetched }: GeneralWrite): RuleAnswer {
  const no = (name: string): RuleAnswer => refuse("write:entity", { case: name });
  if (!LISTS.includes(entity) && !isMoney(entity)) return no("entity");
  if (!OPS.includes(op)) return no("op");
  if (op === "inactivate" && isMoney(entity)) return no("money-inactivate");
  if (op === "reverse" && !isMoney(entity)) return no("list-reverse");
  if (UPDATES.includes(op) !== (fetched !== null)) return no("fetched");
  return op === "inactivate" && fields.Active !== false ? no("inactivate-fields") : null;
}

/** What sends, voids or posts on its own, whatever the entity; and each entity's opening balance. The schemas leave these out too. */
const ACTS: readonly string[] = ["void", "DeliveryInfo", "BillEmail"];
const OPENING: Readonly<Record<string, readonly string[]>> = {
  Account: ["OpeningBalance", "OpeningBalanceDate"],
  Customer: ["Balance", "OpenBalanceDate"],
  Vendor: ["Balance", "OpenBalanceDate"],
  Item: ["QtyOnHand", "InvStartDate"],
};

export function judgeField({ entity, fields }: GeneralWrite): RuleAnswer {
  const refused = [...ACTS, ...(own(OPENING, entity) ?? [])];
  const key = Object.keys(fields).find((name) => refused.includes(name) || (name === "EmailStatus" && fields.EmailStatus !== "NotSet"));
  return key === undefined ? null : refuse("write:field", { case: "field", field: key });
}

/**
 * `ruleClosed` refuses this date only when the company's close date is itself no date, or is this very day, the last a date can name:
 * nothing is written after that, so taking it as no date refuses nothing that could pass.
 */
const FAR_OFF = { TxnDate: "9999-12-31" };

/** No exceptions (q-20261209-012236935). A close date that can't be read stops every write, a list record's too (spec D15). */
export function judgeClosed({ entity, op, after, fetched }: GeneralWrite, { accountingInfoPrefs, today }: Reads): RuleAnswer {
  if (accountingInfoPrefs === undefined) return unread("write:closed", "accountingInfoPrefs");
  const unreadable = ruleClosed(FAR_OFF, accountingInfoPrefs);
  if (unreadable !== null || !isMoney(entity)) return unreadable;
  // QuickBooks dates a create that gives no date itself, on its own day.
  const filled = op === "create" && text(after.TxnDate) === "";
  if (filled && today === undefined) return unread("write:closed", "today");
  return ruleClosed(filled ? { TxnDate: today } : after, accountingInfoPrefs) ?? (fetched === null ? null : ruleClosed(fetched, accountingInfoPrefs));
}

/** Each record's own balance, and the one that adds what stands under it, which only some records carry. */
const BALANCES: Readonly<Record<string, { own: string; rollup?: string }>> = {
  Account: { own: "CurrentBalance", rollup: "CurrentBalanceWithSubAccounts" },
  Customer: { own: "Balance", rollup: "BalanceWithJobs" },
  Vendor: { own: "Balance" },
};

/**
 * Only a record Stacksbot made is made inactive, and only at a balance of 0: QuickBooks' own screen posts a credit memo for a customer's
 * (d-20261213-003931929-supervisor, d-20261213-004906129-supervisor). A balance that is absent or no number can't be shown to be 0; an
 * absent rollup leaves the record's own to decide.
 */
export function judgeInactive(write: GeneralWrite, reads: Reads): RuleAnswer {
  const { entity, op, fetched } = write;
  if (!setsInactive(write)) return null;
  if (op === "create") return refuse("write:inactive", { case: "create" });
  // Nothing stored: judgeEntity refuses an update with none, and a reversal makes a money record, which has no Active of its own.
  if (fetched === null) return null;
  const stacksbots = made(reads);
  if (stacksbots === undefined) return unread("write:inactive", "created");
  if (!stacksbots) return refuse("write:inactive", { case: "not-made" });
  const balances = own(BALANCES, entity);
  if (balances === undefined) return null;
  if (fetched[balances.own] !== 0) return refuse("write:account-balance", { case: "balance" });
  const rollup = balances.rollup === undefined ? undefined : fetched[balances.rollup];
  return rollup === undefined || rollup === 0 ? null : refuse("write:account-balance", { case: "rollup" });
}

/** The first of these fields the write changes. */
function changes(write: GeneralWrite, entity: string, reason: string, keys: readonly string[]): RuleAnswer {
  const key = write.entity === entity ? keys.find((name) => changed(write, name)) : undefined;
  return key === undefined ? null : refuse(reason, { case: "changed", field: key });
}

/** Either change restates past periods. */
export const judgeAccountType = (write: GeneralWrite): RuleAnswer => changes(write, "Account", "write:account-type", ["AccountType", "AccountSubType", "Classification"]);
export const judgeItemAccounts = (write: GeneralWrite): RuleAnswer => changes(write, "Item", "write:item-accounts", ["IncomeAccountRef", "ExpenseAccountRef", "AssetAccountRef"]);

/** QuickBooks answers a tax identifier masked, and a full-record body would write the mask back (d-20261209-115809024). */
export function judgeMasked({ entity, form, fetched }: GeneralWrite): RuleAnswer {
  const carried = entity === "Vendor" ? ["TaxIdentifier"] : entity === "Customer" && form === "full-record" ? ["PrimaryTaxIdentifier", "SecondaryTaxIdentifier"] : [];
  const key = carried.find((name) => text(fetched?.[name]) !== "");
  return key === undefined ? null : refuse("write:masked", { case: "masked", field: key });
}
