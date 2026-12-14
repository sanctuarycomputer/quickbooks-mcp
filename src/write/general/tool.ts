// Sanctuary Computer (quickbooks-mcp-433): the general write tool, contract 1.4 §22 General params and General refinements
// (docs/contracts/quickbooks.md in Stacksbot): one strict union over the families' entities, and what a create and an update must and
// mustn't hold. The SDK checks a call against it before the handler runs.
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { WriteRuntime, WriteToolDefinition } from "../../helpers/register-tool.js";
import { categorizeParams } from "../categorize.js";
import type { GeneralEntityDef, Rec, StrictObject } from "./family.js";

export const QBO_WRITE = "qbo_write";
export const QBO_WRITE_DESCRIPTION =
  "Create, or update by id and sync token, one QuickBooks record of an allowed entity, checked and receipted before it is sent. A create needs its entity's required fields, and the error names any missing; a payee reference (a Purchase's EntityRef, a journal line's Entity) needs its type, Vendor or Customer.";

/** A checked call's params: an update has its `id` and `sync_token`, a create neither. */
export type QboWriteParams = { op: "create" | "update"; id?: string; sync_token?: string; reason: string; record: Rec & { entity: string } };
/** Answers a checked call. */
export type QboWriteRun = (company: string, params: QboWriteParams, runtime: WriteRuntime) => Promise<CallToolResult>;

/** `entities` is not empty: with none there is no `qbo_write`. */
export function qboWriteParams(entities: readonly GeneralEntityDef[]): StrictObject {
  const defs = new Map(entities.map((def) => [def.entity, def]));
  return z
    .strictObject({
      op: z.enum(["create", "update"]),
      id: z
        .string()
        .regex(/^[0-9]{1,20}$/)
        .optional(),
      sync_token: z.string().optional(),
      reason: categorizeParams.shape.reason,
      record: z.union(entities.map(({ schema }) => schema) as [StrictObject, ...StrictObject[]]),
    })
    .superRefine((params, ctx) => {
      const { op, id, sync_token, record } = params as QboWriteParams;
      const refuse = (message: string, path: string[]): void => ctx.addIssue({ code: "custom", message, path });
      const def = defs.get(record.entity) as GeneralEntityDef; // the union took the record, so it is one of them
      const versioned = [id, sync_token].filter((value) => value !== undefined).length;
      if (op === "update") {
        if (versioned !== 2) refuse("an update needs id and sync_token", []);
        if (def.family === "list" && record.CurrencyRef !== undefined) refuse("CurrencyRef can't change on an update", ["record", "CurrencyRef"]);
        return;
      }
      if (versioned !== 0) refuse("a create takes no id or sync_token", []);
      for (const field of def.createRequired) if (record[field] === undefined) refuse(`a ${def.entity} create needs ${field}`, ["record", field]);
    });
}

export function qboWriteTool(entities: readonly GeneralEntityDef[], run: QboWriteRun): WriteToolDefinition {
  return {
    name: QBO_WRITE,
    description: QBO_WRITE_DESCRIPTION,
    schema: qboWriteParams(entities),
    handler: (args, runtime) => run(args.company, args.params as QboWriteParams, runtime),
  };
}
