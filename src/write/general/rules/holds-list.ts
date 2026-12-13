// Sanctuary Computer (quickbooks-mcp-442): the Stacks holds on list records, contract 1.4 §24 Stacks holds, each `write:stacks-synced`.
import { fold } from "../../../helpers/name-fold.js";
import type { RuleAnswer } from "../../rules.js";
import { lineAccounts } from "./holds-money.js";
import { changed, look, made, refKey, refuse, setsInactive, text, unread } from "./record.js";
import type { GeneralWrite, Reads, Rec } from "./types.js";

const HELD = "write:stacks-synced";
const held = (name: string): RuleAnswer => refuse(HELD, { case: name });
const idOf = (record: Rec): string => refKey({ value: record.Id });

/** A vendor any Stacks bill names, open or paid, stays active. */
export function holdVendor(write: GeneralWrite, reads: Reads): RuleAnswer {
  const { entity, fetched } = write;
  if (entity !== "Vendor" || fetched === null || !setsInactive(write)) return null;
  const unknown = look(reads, "stacksBills", HELD, [{ value: fetched.Id }]);
  if (unknown !== null) return unknown;
  return reads.stacksBills?.get(idOf(fetched))?.length === 0 ? null : held("vendor-billed");
}

/** Stacks routes a bill's lines by account number, and by the accounts its recent bills use. */
export function holdAccount(write: GeneralWrite, reads: Reads): RuleAnswer {
  const { entity, after, fetched } = write;
  if (entity !== "Account") return null;
  if (fetched === null) return text(after.AcctNum) === "" ? null : held("number");
  if (changed(write, "AcctNum")) return held("number");
  if (!setsInactive(write)) return null;
  if (text(fetched.AcctNum) !== "") return held("numbered");
  if (reads.recentStacksBills === undefined) return unread(HELD, "recentStacksBills");
  return reads.recentStacksBills.some((bill) => lineAccounts(bill).some(({ ref }) => refKey(ref) === idOf(fetched))) ? held("routed") : null;
}

/** Spec D6: whether the write gives the record this value: on a create, by a change, or by making an inactive record active again. */
const gives = (write: GeneralWrite, key: string): boolean =>
  write.fetched === null || changed(write, key) || (write.fetched.Active === false && write.after.Active !== false);

/**
 * The fields Stacks finds a customer or an item by: no change on one Stacksbot didn't make, and neither a change nor `Active` false on
 * one it made that an invoice names. `Active` false on one it didn't make is `judgeInactive`'s to refuse.
 */
function holdNamed(write: GeneralWrite, reads: Reads, keys: readonly string[], named: (invoices: readonly Rec[], id: string) => boolean): RuleAnswer {
  if (write.fetched === null) return null;
  const changes = keys.some((key) => changed(write, key));
  if (!changes && !setsInactive(write)) return null;
  const stacksbots = made(reads);
  if (stacksbots === undefined) return unread(HELD, "created");
  if (!stacksbots) return changes ? held("not-made") : null;
  if (reads.invoices === undefined) return unread(HELD, "invoices");
  return named(reads.invoices, idOf(write.fetched)) ? held("invoiced") : null;
}

/** Stacks' Notes token is a word starting with either (430's stacks-details.md §1), case-sensitive. */
const TOKENS: readonly string[] = ["automator:forecast_mapping:", "automator:payment_term:"];
const hasToken = (notes: unknown): boolean =>
  text(notes)
    .split(/\s+/)
    .some((word) => TOKENS.some((token) => word.startsWith(token)));

const NAME_PARTS: readonly string[] = ["Title", "GivenName", "MiddleName", "FamilyName", "Suffix"];
/**
 * The company name a write leaves. QuickBooks fills one a create omits, so a create is judged on its display name, or its name parts.
 * A blank one counts as none: nothing shows what QuickBooks keeps of it, and this only refuses more. The name parts are only folded, so
 * their spaces need no trim.
 */
function companyName({ after, fetched }: GeneralWrite): string {
  const given = text(after.CompanyName).trim();
  if (fetched !== null || given !== "") return given;
  const parts = NAME_PARTS.map((key) => text(after[key]));
  return text(after.DisplayName).trim() || parts.join(" ");
}

/** Stacks finds a client's customer by its notes' token or its company name. */
export function holdCustomer(write: GeneralWrite, reads: Reads): RuleAnswer {
  const { entity, after, fetched } = write;
  if (entity !== "Customer") return null;
  if (gives(write, "Notes") && hasToken(after.Notes)) return held("token");
  // 433 reads a customer's invoices by `CustomerRef`, so any of them names it (plan P11).
  const named = holdNamed(write, reads, ["Notes", "CompanyName", "DisplayName"], (invoices) => invoices.length > 0);
  if (named !== null) return named;
  const company = gives(write, "CompanyName") ? fold(companyName(write)) : "";
  if (company === "") return null;
  if (reads.customers === undefined) return unread(HELD, "customers");
  const others = reads.customers.filter((row) => fetched === null || idOf(row) !== idOf(fetched));
  return others.some((row) => fold(text(row.CompanyName)) === company) ? held("company-name") : null;
}

/**
 * An item's name without the ` (deleted)` QuickBooks adds to a list record it makes inactive (contract quickbooks.md, General compare and
 * General undo kinds). 430 saw the suffix on accounts and a vendor, not on an item, so an inactive one may be stored either way.
 */
const itemName = (name: unknown): string => text(name).trim().replace(/ \(deleted\)$/, "").trim();

/** Whether an invoice line names the item, at any depth: no source shows a bundle's shape (spec D12). */
function namesItem(value: unknown, id: string): boolean {
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(([key, part]) => ((key === "ItemRef" || key === "GroupItemRef") && refKey(part) === id) || namesItem(part, id));
}

/** Stacks finds an invoice line's person by its item, and falls back to the item named `Services`. */
export function holdItem(write: GeneralWrite, reads: Reads): RuleAnswer {
  if (write.entity !== "Item") return null;
  if (gives(write, "Name") && itemName(write.after.Name) === "Services") return held("services");
  return holdNamed(write, reads, ["Name", "FullyQualifiedName", "ParentRef", "SubItem"], (invoices, id) => invoices.some(({ Line }) => namesItem(Line, id)));
}
