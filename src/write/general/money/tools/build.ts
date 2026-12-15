// Sanctuary Computer (quickbooks-mcp-435): the money entities' build step, contract 1.4 §24 (docs/contracts/quickbooks.md in Stacksbot):
// what the body says beside the call's own fields. The payee's name is the one QuickBooks holds, no other reference carries a name of the
// caller's, and a create in a multi-currency company names its currency. It reads payees; the path sends.
import { isId, isRecord, prop } from "../../../rules.js";
import type { BuildAnswer, BuildInput, ById, GeneralEntityDef, Rec } from "../../family.js";
import { listOf } from "../../rules/record.js";

type Refused = Extract<BuildAnswer, { ok: false }>;
const refused = (reason: string): Refused => ({ ok: false, reason, detail: {} });

const isClear = (value: unknown): boolean => typeof value === "symbol";
const holdsClear = (value: unknown): boolean => isClear(value) || (typeof value === "object" && value !== null && Object.values(value).some(holdsClear));

/** A copy whose references (`…Ref`, with a value) have no `name`: the value picks the record, so a caller's name could only mislead. */
export function dropNames(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => dropNames(item, key));
  if (!isRecord(value)) return value;
  const named = key.endsWith("Ref") && value.value !== undefined;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name]) => !(named && name === "name"))
      .map(([name, part]) => [name, dropNames(part, name)]),
  );
}

/** A payee's reference, in the copy being built, and the type given with it. */
type Payee = { ref: unknown; type: unknown };
function payeesOf(entity: string, fields: Rec): Payee[] {
  // One there in a shape that names no payee is listed too, and refused below: skipped, it would be sent with the caller's name.
  const given = (value: unknown): unknown[] => (value === undefined ? [] : [value]);
  if (entity === "Purchase") return given(fields.EntityRef).map((ref) => ({ ref, type: prop(ref, "type") }));
  if (entity !== "JournalEntry") return [];
  return listOf(fields.Line)
    .flatMap((line) => listOf(line.JournalEntryLineDetail))
    .flatMap((detail) => given(detail.Entity))
    .map((payee) => ({ ref: prop(payee, "EntityRef"), type: prop(payee, "Type") }));
}
const pathOfPayee = (type: unknown): "vendor" | "customer" | undefined => (type === "Vendor" ? "vendor" : type === "Customer" ? "customer" : undefined);

/** Puts each payee's stored name on its reference, reading each payee once; or the refusal. */
async function namePayees(payees: readonly Payee[], readById: ById): Promise<Refused | null> {
  const asked: { ref: Rec; path: "vendor" | "customer"; id: string }[] = [];
  for (const { ref, type } of payees) {
    const path = pathOfPayee(type);
    const id = prop(ref, "value");
    // The schema takes no other type or shape: only an undo could bring one, from a stored record. An id off the contract's form is no path.
    if (!isRecord(ref) || path === undefined || !isId(id)) return refused("fork-error");
    asked.push({ ref, path, id });
  }
  const names = new Map<string, unknown>();
  for (const { ref, path, id } of asked) {
    const key = `${path}/${id}`;
    if (!names.has(key)) {
      const got = await readById(path, id);
      if (got.kind === "missing") return refused("write:not-found");
      if (got.kind === "failed") return { ok: false, detail: {}, ...got.failure };
      names.set(key, got.record.DisplayName);
    }
    const name = names.get(key);
    if (typeof name === "string") ref.name = name;
  }
  return null;
}

export const buildMoney =
  (entity: string): GeneralEntityDef["build"] =>
  async ({ op, fields, prefs, readById }: BuildInput): Promise<BuildAnswer> => {
    // An undo's clears, each a whole field: they go as they came.
    const clears = Object.entries(fields).filter(([, value]) => isClear(value));
    const given = Object.fromEntries(Object.entries(fields).filter(([, value]) => !isClear(value)));
    if (holdsClear(given)) return refused("fork-error");
    const built = dropNames(given) as Rec;

    const payee = await namePayees(payeesOf(entity, built), readById);
    if (payee !== null) return payee;

    // QuickBooks requires a transaction's currency there; a Transfer has no such field.
    if (op === "create" && entity !== "Transfer" && prefs.multiCurrency && built.CurrencyRef === undefined) {
      if (prefs.homeCurrency === null) return refused("fork-error");
      built.CurrencyRef = { value: prefs.homeCurrency };
    }
    // Through JSON, as the body is sent: an undefined left at any depth would compare as a difference.
    return { ok: true, fields: { ...JSON.parse(JSON.stringify(built)), ...Object.fromEntries(clears) }, query: {} };
  };
