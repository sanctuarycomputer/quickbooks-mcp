// Sanctuary Computer (quickbooks-mcp-286): the read server's start configuration, contract 1.1 §3 (docs/contracts/quickbooks.md in Stacksbot).
// The only reader of the five keys and of write mode's four. Each refusal is `refused to start: <KEY> <reason>`, naming the key and never its value.
// Changed by Sanctuary Computer (quickbooks-mcp-293): isWriteMode, and loadWriteConfig for the write server; loadConfig is the read server's, as it was.
// Changed by Sanctuary Computer (quickbooks-mcp-294): loadWriteConfig also keeps NOTION_API_KEY, TZ and PATH, as given and unchecked, for the
// receipt command's environment (contract §20), so that environment is built from this config alone.
// Changed by Sanctuary Computer (quickbooks-mcp-433): loadWriteConfig also reads the general tools' own, optional switch.
import { readFileSync, realpathSync } from "fs";
import { basename, dirname, join, resolve } from "path";
import { parseCompanies, type Company } from "./companies.js";

export type Config = {
  readonly stacksUrl: URL;
  readonly stacksKey: string;
  readonly companies: readonly Company[];
  readonly mode: "read" | "write";
};

/** The write server's: the receipt command, and the switch file's, the ledger's and the sweep stamp's paths, as given. */
export type WriteConfig = Config & {
  readonly mode: "write";
  readonly receiptCmd: string;
  readonly writeSwitch: string;
  readonly writeLedger: string;
  readonly sweepStamp: string;
  /** The general tools' switch file, as given; null when unset or empty, which leaves only them off (quickbooks-mcp-433). */
  readonly generalWriteSwitch: string | null;
  /** Passed to the receipt command, each only when set (quickbooks-mcp-294). */
  readonly notionApiKey?: string;
  readonly tz?: string;
  readonly path?: string;
};

const refuse = (key: string, reason: string): never => {
  throw new Error(`refused to start: ${key} ${reason}`);
};

/** STACKS_QBO_URL: https, no username or password, nothing but the origin (a trailing `/` allowed). */
function stacksUrl(raw: string | undefined): URL {
  const key = "STACKS_QBO_URL";
  if (raw === undefined) return refuse(key, "is not set");
  if (raw === "") return refuse(key, "is empty");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return refuse(key, "is not a URL");
  }
  if (url.protocol !== "https:") return refuse(key, "is not https");
  if (url.username !== "") return refuse(key, "has a username");
  if (url.password !== "") return refuse(key, "has a password");
  if (url.pathname !== "/") return refuse(key, "has a path");
  // A bare `?` or `#` leaves search and hash empty but still is not the origin.
  if (url.href !== url.origin + "/") return refuse(key, "has a query or fragment");
  return url;
}

/** QBO_COMPANIES: the path of a readable entities file; the parser's refusal (`QBO_COMPANIES <reason>`) becomes the start refusal. */
function companies(path: string | undefined): readonly Company[] {
  const key = "QBO_COMPANIES";
  if (path === undefined) return refuse(key, "is not set");
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return refuse(key, "is unreadable");
  }
  try {
    return parseCompanies(text);
  } catch (e) {
    throw new Error(`refused to start: ${(e as Error).message}`);
  }
}

/** The four keys before QBO_MODE, in contract §3's order. */
function firstFour(env: Record<string, string | undefined>): Omit<Config, "mode"> {
  const url = stacksUrl(env.STACKS_QBO_URL);
  const token = env.STACKS_QBO_TOKEN;
  if (token === undefined) return refuse("STACKS_QBO_TOKEN", "is not set");
  if (token === "") return refuse("STACKS_QBO_TOKEN", "is empty");
  const environment = env.QUICKBOOKS_ENVIRONMENT;
  if (environment === undefined) return refuse("QUICKBOOKS_ENVIRONMENT", "is not set");
  if (environment !== "production") return refuse("QUICKBOOKS_ENVIRONMENT", "is not production");
  return { stacksUrl: url, stacksKey: token, companies: companies(env.QBO_COMPANIES) };
}

/** Reads and checks the five keys in contract §3's order; throws at the first that fails, before any later key is read. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const four = firstFour(env);
  const mode = env.QBO_MODE;
  if (mode !== undefined && mode !== "read") return refuse("QBO_MODE", "is not read");
  return Object.freeze({ ...four, mode: "read" });
}

/** Whether the write server was asked for: exactly `write`. Every other value is the read server's, whose loadConfig accepts or refuses it. */
export function isWriteMode(env: Record<string, string | undefined>): boolean {
  return env.QBO_MODE === "write";
}

/** A write key: set and non-empty, nothing more. */
function writeKey(env: Record<string, string | undefined>, key: string): string {
  const value = env[key];
  if (value === undefined) return refuse(key, "is not set");
  if (value === "") return refuse(key, "is empty");
  return value;
}

/** The file a path names, by any symlink; one not there yet, by its directory's; in a directory that can't be resolved, as given,
 * made absolute and normalized. */
function resolvedPath(path: string): string {
  for (const name of [() => realpathSync(path), () => join(realpathSync(dirname(path)), basename(path))]) {
    try {
      return name();
    } catch {
      // Not there: the next way to name it.
    }
  }
  return resolve(path);
}

/** The general switch: unset and empty are none. It must be a file of its own: with one for both, general writes couldn't be off alone. */
function generalSwitch(env: Record<string, string | undefined>, writeSwitch: string): string | null {
  const key = "QBO_GENERAL_WRITE_SWITCH";
  const value = env[key];
  if (value === undefined || value === "") return null;
  return resolvedPath(value) === resolvedPath(writeSwitch) ? refuse(key, "is QBO_WRITE_SWITCH's file") : value;
}

/** Each of the receipt command's passed keys that is set, as given (quickbooks-mcp-294). */
function passedKeys(env: Record<string, string | undefined>): { notionApiKey?: string; tz?: string; path?: string } {
  const out: { notionApiKey?: string; tz?: string; path?: string } = {};
  const notionApiKey = env.NOTION_API_KEY;
  const tz = env.TZ;
  const path = env.PATH;
  if (notionApiKey !== undefined) out.notionApiKey = notionApiKey;
  if (tz !== undefined) out.tz = tz;
  if (path !== undefined) out.path = path;
  return out;
}

/** The write server's loadConfig: the five keys in the same order, `QBO_MODE` exactly `write`, then the four write keys in contract §3's,
 * then the optional general switch, then the receipt command's three passed keys. */
export function loadWriteConfig(env: Record<string, string | undefined>): WriteConfig {
  const four = firstFour(env);
  if (!isWriteMode(env)) return refuse("QBO_MODE", "is not write");
  const receiptCmd = writeKey(env, "QBO_WRITE_RECEIPT_CMD");
  const writeSwitch = writeKey(env, "QBO_WRITE_SWITCH");
  const writeLedger = writeKey(env, "QBO_WRITE_LEDGER");
  const sweepStamp = writeKey(env, "QBO_WRITE_SWEEP_STAMP");
  const generalWriteSwitch = generalSwitch(env, writeSwitch);
  return Object.freeze({ ...four, mode: "write", receiptCmd, writeSwitch, writeLedger, sweepStamp, generalWriteSwitch, ...passedKeys(env) });
}
