// Sanctuary Computer (quickbooks-mcp-434): the list entities' build step, contract 1.4 §22 and §24 (docs/contracts/quickbooks.md in
// Stacksbot): what the body says beside the call's own fields. No reference carries a name of the caller's, an Account create under a
// parent says it is a sub-account, and every Item write sent as an update asks QuickBooks to leave past transactions on their accounts. It reads nothing;
// the path sends.
import type { BuildAnswer, BuildInput, GeneralEntityDef, Rec } from "../../family.js";
import { dropNames } from "../../money/tools/build.js";

const isClear = (value: unknown): boolean => typeof value === "symbol";
const holdsClear = (value: unknown): boolean => isClear(value) || (typeof value === "object" && value !== null && Object.values(value).some(holdsClear));

/** Asks QuickBooks not to re-post an Item's past transactions to a changed account (design-change 6; contract §24's item-accounts row: not yet shown live). */
const INCLUDE: Readonly<Record<string, string>> = Object.freeze({ include: "donotupdateaccountontxns" });
const NONE: Readonly<Record<string, string>> = Object.freeze({});

export const buildList =
  (entity: string): GeneralEntityDef["build"] =>
  async ({ op, fields }: BuildInput): Promise<BuildAnswer> => {
    // An undo's clears, each a whole field: they go as they came. No undo clears below the top level.
    const clears = Object.entries(fields).filter(([, value]) => isClear(value));
    const given = Object.fromEntries(Object.entries(fields).filter(([, value]) => !isClear(value)));
    if (holdsClear(given)) return { ok: false, reason: "fork-error", detail: {} };
    const built = dropNames(given) as Rec;

    // QuickBooks makes an account with a parent a sub-account only when told (design-change 2).
    if (entity === "Account" && op === "create" && built.ParentRef !== undefined) built.SubAccount = true;
    // An update, an inactivate and a restore all reach here as `update`.
    const query = entity === "Item" && op === "update" ? INCLUDE : NONE;
    // Through JSON, as the body is sent: an undefined left at any depth would compare as a difference.
    return { ok: true, fields: { ...JSON.parse(JSON.stringify(built)), ...Object.fromEntries(clears) }, query };
  };
