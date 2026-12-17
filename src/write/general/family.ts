// Sanctuary Computer (quickbooks-mcp-433): what a family of general entities gives the write path, contract 1.4 §22 and §24
// (docs/contracts/quickbooks.md in Stacksbot), and the checks start runs on what the families hold. 434 and 435 fill the list and money
// families, 436, 443 and 444 the undo one, each in its own index file. The path sends; a build step never does.
// Changed by Sanctuary Computer (quickbooks-mcp-443): a family may hold its own undo of a create, and the undo tools are made from `UndoServer`.
import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { WriteTool } from "../../allowlist.js";
import type { Failure } from "../../clients/call-context.js";
import type { WriteRuntime } from "../../helpers/register-tool.js";
import type { CompareRow } from "./compare/compare.js";
import type { UpdateForm } from "./compare/record.js";
import type { GeneralEntity } from "./guard.js";
import type { UndoParams, UndoPlan } from "./path.js";
import type { LineKeys, Rec } from "./rules/index.js";
import { isMoney } from "./rules/record.js";

export type { Rec };

/** What a build step may ask of the company's preferences. */
export type Prefs = { multiCurrency: boolean; homeCurrency: string | null; bookCloseDate: unknown };
/** A guarded by-id GET, by the entity's path. */
export type ById = (path: GeneralEntity | "invoice", id: string) => Promise<{ kind: "found"; record: Rec } | { kind: "missing" } | { kind: "failed"; failure: Failure }>;

/** `fields` is the call's record without `entity`, its ids canonical; `fetched` is null on a create. */
export type BuildInput = { op: "create" | "update"; fields: Rec; fetched: Rec | null; prefs: Prefs; readById: ById };
/** The fields to send, and the request's own query (an Item update's `include`); or a `write:` refusal. */
export type BuildAnswer = { ok: true; fields: Rec; query: Readonly<Record<string, string>> } | { ok: false; reason: string; detail: Record<string, string> };

/** A strict object's schema: the entity's, and `qbo_write`'s own. */
export type StrictObject = z.ZodObject<any, z.core.$strict>;

export interface GeneralEntityDef {
  /** General entities' name. */
  entity: string;
  family: "list" | "money";
  /** `entity` as an enum of its one name, then every field, each optional: `qbo_write`'s refinements hold a create to `createRequired`. */
  schema: StrictObject;
  createRequired: readonly string[];
  updateForm: UpdateForm;
  compare: CompareRow;
  /** Body fields its build step adds that no caller gives. */
  stepFields: readonly string[];
  build(input: BuildInput): Promise<BuildAnswer>;
}

/** `undoCreate` undoes a create of its records; a family without one answers `write:no-reversal`. */
export type Family = { names: readonly string[]; entities: readonly GeneralEntityDef[]; undoCreate?: UndoPlan };
/** What the undo tools are made with: path.ts's `runUndo` on this server, its entities by name, and each family's own undo of a create. */
export type UndoServer = {
  run: (company: string, params: UndoParams, plan: UndoPlan, runtime: WriteRuntime) => Promise<CallToolResult>;
  entities: ReadonlyMap<string, GeneralEntityDef>;
  creates: { readonly list?: UndoPlan; readonly money?: UndoPlan };
};
export type UndoFamily = { names: readonly string[]; tools: (server: UndoServer) => readonly WriteTool[] };
export type GeneralFamilies = { list: Family; money: Family; undo: UndoFamily };

/** Contract §22's twelve, in `entities.json`'s order. */
export const CONTRACT_ENTITIES: readonly string[] = Object.freeze([
  "Vendor",
  "Customer",
  "Account",
  "Class",
  "Item",
  "Purchase",
  "Bill",
  "BillPayment",
  "JournalEntry",
  "Transfer",
  "Deposit",
  "VendorCredit",
]);

/** An entity's path in QuickBooks' URLs. */
export const pathOf = (entity: string): GeneralEntity => entity.toLowerCase() as GeneralEntity;

/** Every field a body of this entity may hold, whoever gave it. */
export const declaredFields = ({ schema, stepFields }: GeneralEntityDef): readonly string[] => [...Object.keys(schema.shape).filter((key) => key !== "entity"), ...stepFields];

/** The strict objects a schema may hold in one place: itself, an array's items, each shape of a union, an optional one's. */
function objectsIn(schema: unknown): StrictObject[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return objectsIn(schema.unwrap());
  if (schema instanceof z.ZodArray) return objectsIn(schema.element);
  if (schema instanceof z.ZodUnion) return schema.options.flatMap(objectsIn);
  return schema instanceof z.ZodObject ? [schema as StrictObject] : [];
}
const keysIn = (objects: readonly StrictObject[]): string[] => [...new Set(objects.flatMap((object) => Object.keys(object.shape)))];

/**
 * 442's `LineKeys`, read from the schema that checked the call, so the strict line and the keys `judgeLineParts` trusts can't differ: a
 * line's keys, its shapes together, and the keys of each object on it. Null when the entity has no lines.
 */
export function lineKeysOf(schema: StrictObject): LineKeys | null {
  if (!Object.keys(schema.shape).includes("Line")) return null;
  const lines = objectsIn(schema.shape.Line);
  const line = keysIn(lines);
  const parts = line.map((key): [string, string[]] => [key, keysIn(lines.flatMap((object) => objectsIn(object.shape[key])))]);
  return { line, detail: Object.fromEntries(parts.filter(([, keys]) => keys.length > 0)) };
}

/** Start's check that a family holds what it names, in the same order, so a name alone puts nothing on the list. */
export function checkNames(family: "list" | "money" | "undo", names: readonly string[], holds: readonly string[]): void {
  if (names.join() !== holds.join()) throw new Error(`allowlist: family ${family} names ${names.join()} but holds ${holds.join()}`);
}

/** Start's check of the entity families. The undo family's tools need the server's, so `registry.ts` checks those as it makes them. */
export function checkFamilies(families: Pick<GeneralFamilies, "list" | "money">): void {
  const seen = new Set<string>();
  for (const family of ["list", "money"] as const) {
    const { names, entities } = families[family];
    checkNames(family, names, entities.map(({ entity }) => entity));
    for (const def of entities) {
      if (!CONTRACT_ENTITIES.includes(def.entity)) throw new Error(`allowlist: unlisted entity ${def.entity}`);
      if (def.family !== family || isMoney(def.entity) !== (family === "money")) throw new Error(`allowlist: ${def.entity} in the ${family} family`);
      if (seen.has(def.entity)) throw new Error(`allowlist: duplicate entity ${def.entity}`);
      seen.add(def.entity);
    }
  }
}
