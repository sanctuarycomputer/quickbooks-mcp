// Sanctuary Computer (quickbooks-mcp-442): what a judge of a general write takes and answers, contract 1.4 §24
// (docs/contracts/quickbooks.md in Stacksbot). Types only.
import type { RuleAnswer } from "../../rules.js";

export type Rec = Record<string, unknown>;

export interface GeneralWrite {
  /** General entities' name. */
  entity: string;
  /** `create` and `reverse`; or, over a stored record, `update`, `inactivate` and `restore`. */
  op: string;
  /** What the call gives, by name and value: a restore's are what it puts back, an inactivate's `{ Active: false }`. */
  fields: Rec;
  /** The body's form, which the path knows before it builds. */
  form: "sparse" | "full-record";
  /** The record as it would be after the write (`afterWrite`). */
  after: Rec;
  /** The stored record; null on a create or a reversal, and only then. */
  fetched: Rec | null;
}

/** An entity's strict line: its own keys, and for each one that holds objects, theirs. A union's shapes stand together. */
export interface LineKeys {
  line: readonly string[];
  detail: Readonly<Record<string, readonly string[]>>;
}

/** What was read for the write. A judge that needs one it wasn't given refuses as `unread`. */
export interface Reads {
  /** `Preferences.AccountingInfoPrefs`. */
  accountingInfoPrefs?: Rec;
  /** `YYYY-MM-DD` in America/New_York, for a create that omits `TxnDate`. */
  today?: string;
  /** The `created` command's answer for this record (§28). */
  created?: { created: boolean; settled_by: "read" | null };
  /** True only on an undo whose `confirm_id` matched. Absent is false: it is the caller's fact, never a read to ask for. */
  confirmed?: boolean;
  lineKeys?: LineKeys;
  /** By account id, inactive ones too; null for one QuickBooks doesn't have. */
  accounts?: ReadonlyMap<string, Rec | null>;
  /** By bill id; the same. */
  linkedBills?: ReadonlyMap<string, Rec | null>;
  /** By vendor id: its bills with a `Stacks_` number, `[]` for none. */
  stacksBills?: ReadonlyMap<string, readonly Rec[]>;
  /** The `Stacks_` bills of the last 24 months. */
  recentStacksBills?: readonly Rec[];
  /** The company's customers, inactive ones too. */
  customers?: readonly Rec[];
  /** A customer's, by `CustomerRef`; an item's, by last update. */
  invoices?: readonly Rec[];
}

/** The reads that are maps by id. */
export type MapRead = "accounts" | "linkedBills" | "stacksBills";

/** Null, or the refusal. Pure: it sends nothing, reads nothing and changes nothing it is given. */
export type Judge = (write: GeneralWrite, reads: Reads) => RuleAnswer;
