// Sanctuary Computer (quickbooks-mcp-446): the self-check of a built update, contract 1.4 §24 step 8 (design §6.2 step 8;
// docs/contracts/quickbooks.md in Stacksbot). It reads the body, never how it was built. Pure: no network, no state.
import { CLEAR, difference, has, isChanged, sameJson, type Changes, type Difference, type GeneralRecord, type UpdateForm } from "./record.js";

export type SelfCheck = { body: GeneralRecord; fetched: GeneralRecord; changes: Changes; form: UpdateForm };

/** Names each field whose value in the body isn't the fetched one or, where it is changed, the change: any is `write:diff`. */
export function selfCheck({ body, fetched, changes, form }: SelfCheck): Difference {
  const names = new Set<string>();
  const changed = Object.keys(changes).filter((key) => isChanged(changes, key));
  // A sparse body is right only for a sparse entity clearing nothing; any other body must say it is whole. No change may say which.
  const sparse = body.sparse === true && form === "sparse" && !Object.values(changes).includes(CLEAR);
  if ((!sparse && body.sparse !== false) || changed.includes("sparse")) names.add("sparse");
  // A sparse body holds only what it sends, but always the two that say which record it is.
  const keys = new Set(["Id", "SyncToken", ...changed, ...Object.keys(body), ...(sparse ? [] : Object.keys(fetched))]);
  keys.delete("sparse");
  for (const key of keys) {
    // No change may move the record's identity or the version the caller read.
    const from = changed.includes(key) && key !== "Id" && key !== "SyncToken" ? changes : fetched;
    // The two that say which record it is belong in every body, even one built from a record that lacks them.
    const wanted = key === "Id" || key === "SyncToken" || (has(from, key) && from[key] !== CLEAR);
    if (wanted !== has(body, key) || (wanted && !sameJson(body[key], from[key]))) names.add(key);
    // An undefined one is none: JSON drops it, even where the fetched record had none either.
    if ((key === "Id" || key === "SyncToken") && body[key] === undefined) names.add(key);
  }
  return difference(names);
}
