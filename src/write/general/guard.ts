// Sanctuary Computer (quickbooks-mcp-432): the general tools' guard rules, contract 1.4 §25 (docs/contracts/quickbooks.md in Stacksbot): the
// by-id reads, up to 20 queries a call, and the create and update a general capability allows. Pure: no network, no state. Only the general
// tools and the write check's two general parts (443) are decided here: categorize's rules stay guard-rules.ts's, which never imports this
// file. 291's `decide` answers what isn't matched.
import { decide, type GuardContext, type GuardRequest } from "../../clients/guard-decide.js";
// The hash comes through guard-rules.ts: Jest's module loader fails when two files of the probe's graph load canonical.ts at once.
import { asDry, hasApiKey, inCall, refuse, sha256Hex, snapshot, type DryDecision, type Unmatched, type WriteDecision } from "../guard-rules.js";

/** Contract 1.4 §22 General entities: each entity's path and the form its updates are sent in. */
const UPDATE_FORMS = Object.freeze({
  vendor: "full-record",
  customer: "sparse",
  account: "full-record",
  class: "full-record",
  item: "full-record",
  purchase: "full-record",
  bill: "full-record",
  billpayment: "full-record",
  journalentry: "sparse",
  transfer: "sparse",
  deposit: "full-record",
  vendorcredit: "full-record",
} as const);
export type GeneralEntity = keyof typeof UPDATE_FORMS;
/** `clearing`: a full record (`sparse: false`) for an entity whose updates are sparse, which only a capability for one allows. */
export type GeneralForm = "create" | "update" | "clearing";
/** What a general capability holds beside its company, entity path and body hash. */
export type GeneralBinding = { form: GeneralForm; requestid: string };
/** `take` checks and consumes in one step; only its `true` allows. */
export type GeneralRegistry = { take(company: string, entity: string, sha: string, general: GeneralBinding): boolean };
/** `allowed-with-capability` says which form's capability the request needs. */
export type GeneralDryDecision =
  | Exclude<DryDecision, { answer: "allowed-with-capability" }>
  | { answer: "allowed-with-capability"; rule: "write-update"; form: GeneralForm; text: string; url: string };

/** The queries a call may make for these rules to allow its next: all of the call's count, resends included (§25 `general-query`). */
export const GENERAL_QUERIES = 20;
/** §26: 40 lowercase hex characters. */
const REQUESTID = /^[0-9a-f]{40}$/;
const INCLUDE = "include=donotupdateaccountontxns";

// The whole URL as given, compared raw, as guard-rules.ts compares its own.
const COMPANY = "^https://quickbooks\\.api\\.intuit\\.com/v3/company/([0-9]{1,20})/";
const ENTITIES = Object.keys(UPDATE_FORMS).join("|");
const BY_ID = new RegExp(`${COMPANY}(?:${ENTITIES}|invoice)/[0-9]{1,20}\\?minorversion=75$`);
const WRITE = new RegExp(`${COMPANY}(${ENTITIES})\\?(.*)$`);

export const isGeneralEntity = (value: unknown): value is GeneralEntity => typeof value === "string" && Object.keys(UPDATE_FORMS).includes(value);
export const isRequestid = (value: unknown): value is string => typeof value === "string" && REQUESTID.test(value);

/** The form a parsed body is of, or null when it is of none its entity and operation may send. */
export function bodyForm(entity: GeneralEntity, op: "create" | "update", body: unknown): GeneralForm | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  if (op === "create") return Object.keys(body).includes("Id") ? null : "create";
  const { Id, SyncToken, sparse } = body as Record<string, unknown>;
  if (typeof Id !== "string" || typeof SyncToken !== "string") return null;
  const takesSparse = UPDATE_FORMS[entity] === "sparse";
  if (sparse === false) return takesSparse ? "clearing" : "update";
  return sparse === true && takesSparse ? "update" : null;
}

type Query = { op: "create" | "update"; requestid: string };
/** The raw query's pairs, exactly the form's, each once, in any order; else the rule that refuses them. */
function readQuery(entity: string, query: string): Query | "write-update" | "item-include" {
  const pairs = query.split("&");
  const id = pairs.find((pair) => pair.startsWith("requestid="))?.slice("requestid=".length);
  if (!isRequestid(id)) return "write-update";
  const op = pairs.includes("operation=update") ? "update" : "create";
  const needed = ["minorversion=75", `requestid=${id}`, ...(op === "update" ? ["operation=update"] : [])];
  const are = (wanted: string[]): boolean => [...pairs].sort().join("&") === [...wanted].sort().join("&");
  const included = [...needed, INCLUDE];
  const item = entity === "item" && op === "update";
  if (are(item ? included : needed)) return { op, requestid: id };
  return are(item ? needed : included) ? "item-include" : "write-update";
}

type Needs = { company: string; entity: GeneralEntity; sha: string; general: GeneralBinding; text: string };

function judgeById(req: GuardRequest, text: string, realm: string, context: GuardContext): WriteDecision {
  if (!inCall(context) || context.allowedRealm(realm) !== true) return refuse("general-by-id");
  if (hasApiKey(req.headers)) return refuse("credential-crossing");
  if (req.data !== undefined && req.data !== null && req.data !== "") return refuse("body");
  return { allow: true, rule: "general-by-id", text, url: text };
}

/** Every condition of a create or an update but its capability, which is returned for the caller to take. */
function judgeWrite(req: GuardRequest, context: GuardContext, companyOf: () => string | undefined): WriteDecision | { needs: Needs } {
  const { url, data } = req;
  if (typeof url !== "string") return refuse("guard-error");
  const form = WRITE.exec(url);
  if (form === null || !inCall(context)) return refuse("write-update");
  const entity = form[2] as GeneralEntity;
  const query = readQuery(entity, form[3]);
  if (typeof query === "string") return refuse(query);
  const company = companyOf();
  if (typeof company !== "string" || company === "") return refuse("write-update");
  if (context.allowedRealm(form[1]) !== true) return refuse("write-update");
  if (hasApiKey(req.headers)) return refuse("credential-crossing");
  if (typeof data !== "string") return refuse("write-update");
  const sent = bodyForm(entity, query.op, JSON.parse(data)); // not JSON throws: guard-error
  if (sent === null) return refuse("write-update");
  return { needs: { company, entity, sha: sha256Hex(data), general: { form: sent, requestid: query.requestid }, text: url } };
}

function judge(req: GuardRequest, context: GuardContext, companyOf: () => string | undefined): Unmatched | WriteDecision | { needs: Needs } {
  const { method, url, params } = req;
  const bare = params === undefined || params === null;
  if (bare && typeof method === "string" && /^POST$/i.test(method)) return judgeWrite(req, context, companyOf);
  if (bare && typeof method === "string" && /^GET$/i.test(method) && typeof url === "string") {
    const form = BY_ID.exec(url);
    if (form !== null) return judgeById(req, url, form[1], context);
  }
  const kept = decide(req, context, GENERAL_QUERIES);
  if (!kept.allow) return kept.rule === "query-limit" ? refuse("query-limit") : { match: false };
  if (kept.rule === "reports") return refuse("reports");
  if (kept.rule !== "query") return { match: false };
  // http-guard.ts sends no request with params that these rules allow.
  return bare ? { allow: true, rule: "general-query", text: kept.text, url: kept.url, entity: kept.entity } : refuse("general-query");
}

/** A general tool's decision, or `{ match: false }` for a request that 291's `decide` answers. An allowed write has consumed its capability. */
export function decideGeneral(request: GuardRequest, context: GuardContext, deps: { company: () => string | undefined; registry: GeneralRegistry }): Unmatched | WriteDecision {
  try {
    const judged = judge(snapshot(request), context, deps.company);
    if (!("needs" in judged)) return judged;
    const { company, entity, sha, general, text } = judged.needs;
    // Last of all: nothing after this refuses.
    if (deps.registry.take(company, entity, sha, general) !== true) return refuse("write-update");
    return { allow: true, rule: "write-update", text, url: text };
  } catch {
    return refuse("guard-error");
  }
}

/** What a general tool's request would be decided, 291's answers included. It has no registry, so it registers and consumes nothing. */
export function decideGeneralDry(request: GuardRequest, context: GuardContext, deps: { company: () => string | undefined }): GeneralDryDecision {
  try {
    const req = snapshot(request);
    const judged = judge(req, context, deps.company);
    if (!("needs" in judged)) return asDry("match" in judged ? decide(req, context) : judged) as GeneralDryDecision;
    const { general, text } = judged.needs;
    return { answer: "allowed-with-capability", rule: "write-update", form: general.form, text, url: text };
  } catch {
    return asDry(refuse("guard-error")) as GeneralDryDecision;
  }
}
