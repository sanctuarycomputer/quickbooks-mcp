// Sanctuary Computer (quickbooks-mcp-293): write mode: what its start needs. src/index.ts loads this module, and so all of src/write/, only
// when QBO_MODE is `write`. Nothing is made at import.
// Changed by Sanctuary Computer (quickbooks-mcp-294): writeMode(deps) makes the write kit, every seam's one route, the registry on its mono,
// and the switch on its fs: one each per server, so one latch (spec §3 T2). The tools get the three (T7, T8): the two categorize tools are
// categorize.ts's (T7), undo undo.ts's (T8).
// Changed by Sanctuary Computer (quickbooks-mcp-298): the write check is write-check.ts's, on the guard context these rules keep (spec D5).
// Changed by Sanctuary Computer (quickbooks-mcp-433): the general tools, from their families, and a scope that gives a general call the
// general rules and no other call them.
// Changed by Sanctuary Computer (quickbooks-mcp-443): the undo tools' way to `runUndo`, and the scope and the general entities for the write check,
// whose two general parts run under the general rules too.
import { AsyncLocalStorage } from "node:async_hooks";
import type { WriteTool } from "../allowlist.js";
import { currentCall } from "../clients/call-context.js";
import type { GuardContext } from "../clients/guard-decide.js";
import type { ExtraRules } from "../http-guard.js";
import { QboCompaniesTool } from "../tools/qbo-companies.tool.js";
import { createRegistry, type Registry } from "./capability.js";
import type { GeneralFamilies } from "./general/family.js";
import { decideGeneral } from "./general/guard.js";
import { runGeneral, runUndo } from "./general/path.js";
import { generalWrite, REAL_FAMILIES } from "./general/registry.js";
import { decideWrite } from "./guard-rules.js";
import { createKit, type WriteKit } from "./kit.js";
import { createSwitch, type Switch } from "./switch.js";
import { categorizeTool } from "./categorize.js";
import { undoTool } from "./undo.js";
import { writeCheckTool } from "./write-check.js";

export type WriteMode = {
  readonly registry: Registry;
  readonly sw: Switch;
  readonly kit: WriteKit;
  readonly extraRules: ExtraRules;
  readonly tools: readonly WriteTool[];
  /** The names start holds `tools` to. */
  readonly listed: readonly string[];
  /** Runs `fn`, and all it awaits, under the general rules: its requests are decided by them alone, as every other request is by categorize's. */
  readonly inGeneral: <T>(fn: () => Promise<T>) => Promise<T>;
};

/** A kit, a registry (on the kit's mono) and a switch (on the kit's fs) of its own, the guard's rules that take from that registry (and from no other), and the write server's tools. */
export function writeMode(deps: Partial<WriteKit> = {}, families: GeneralFamilies = REAL_FAMILIES): WriteMode {
  const kit = createKit(deps);
  const registry = createRegistry({ now: kit.mono });
  const sw = createSwitch(kit.fs);
  // The guard's own context, as it last handed it to these rules (the same one every request gets): the write check's dry decision asks on it.
  let kept: GuardContext | undefined;
  // Which rules a request gets is its scope's to say, never its shape's: a refusal by one set is never asked of the other.
  const scope = new AsyncLocalStorage<true>();
  const extraRules: ExtraRules = {
    decide: (request, context) => {
      kept = context;
      const own = { company: () => currentCall()?.company, registry };
      return scope.getStore() === true ? decideGeneral(request, context, own) : decideWrite(request, context, own);
    },
  };
  const tools = { registry, sw, kit };
  const inGeneral = <T>(fn: () => Promise<T>): Promise<T> => scope.run(true, fn);
  const entities = new Map([...families.list.entities, ...families.money.entities].map((def) => [def.entity, def]));
  const general = generalWrite(
    families,
    (company, params, runtime) => runGeneral(company, params, { runtime, tools, inGeneral, entities }),
    (company, params, plan, runtime) => runUndo(company, params, plan, { runtime, tools, inGeneral, entities }),
  );
  return Object.freeze({
    registry,
    sw,
    kit,
    extraRules: Object.freeze(extraRules),
    tools: Object.freeze([categorizeTool("purchase", tools), categorizeTool("bill", tools), undoTool(tools), writeCheckTool({ sw, kit, guard: () => kept, inGeneral, entities }), QboCompaniesTool, ...general.tools]),
    listed: Object.freeze([...general.names]),
    inGeneral,
  });
}
