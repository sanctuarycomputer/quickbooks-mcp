// Sanctuary Computer (quickbooks-mcp-446): an update's body in its entity's form, contract 1.4 §24 (design §6.2 step 7;
// docs/contracts/quickbooks.md in Stacksbot). Pure: no network, no state.
import { CLEAR, has, sameAsCurrent, type Changes, type GeneralRecord, type UpdateForm } from "./record.js";

export type UpdateRequest = {
  fetched: GeneralRecord;
  changes: Changes;
  form: UpdateForm;
  /** With nothing left to change: `noop` (the default) refuses; `full-record` builds the whole record, as the write check's dry run does. */
  unchanged?: "noop" | "full-record";
};
export type UpdateBody = { ok: true; body: GeneralRecord; changes: Changes } | { ok: false; reason: "noop" };

/** The changes that change something: a field set to its current value, or cleared when it isn't there, is dropped. */
function effective(fetched: GeneralRecord, changes: Changes): Changes {
  const changed = ([key, value]: [string, unknown]): boolean => {
    if (value === undefined) return false;
    if (value === CLEAR) return has(fetched, key);
    return !has(fetched, key) || !sameAsCurrent(value, fetched[key], key);
  };
  return Object.fromEntries(Object.entries(changes).filter(changed));
}

/** The update's body, and the changes it makes: the ones the self-check, the receipt and the compare are given. */
export function updateBody({ fetched, changes, form, unchanged = "noop" }: UpdateRequest): UpdateBody {
  const made = effective(fetched, changes);
  const values = Object.values(made);
  if (values.length === 0 && unchanged === "noop") return { ok: false, reason: "noop" };
  // Only a whole record can clear a field: a sparse update leaves an omitted one as it is.
  const sparse = form === "sparse" && values.length > 0 && !values.includes(CLEAR);
  if (sparse) return { ok: true, body: { Id: fetched.Id, SyncToken: fetched.SyncToken, sparse: true, ...made }, changes: made };
  const whole = Object.entries<unknown>({ ...fetched, sparse: false, ...made }).filter(([, value]) => value !== CLEAR);
  return { ok: true, body: Object.fromEntries(whole), changes: made };
}
