// Sanctuary Computer (quickbooks-mcp-294): the sweep stamp's reader, contract §19 Sweep reader, read on each categorize and undo call.
// True only on step 7 (pass); every other row, and any throw, is false (write:sweep). `wall` is epoch ms (the kit's wall).
import { readFile } from "node:fs/promises";

const SWEEP_KEYS = new Set(["v", "at", "clean", "jobs", "reason"]);
const FUTURE_MS = 60_000;
const STALE_MS = 20 * 60_000;

/** Step 2: exactly the Sweep stamp's keys and types; `at` an ISO 8601 UTC time that round-trips. */
function shapeOk(stamp: unknown): stamp is { v: number; at: string; clean: boolean; jobs: number; reason?: string } {
  if (typeof stamp !== "object" || stamp === null || Array.isArray(stamp)) return false;
  const s = stamp as Record<string, unknown>;
  const keys = Object.keys(s);
  if (keys.some((k) => !SWEEP_KEYS.has(k))) return false;
  if (!Number.isInteger(s.v) || typeof s.at !== "string" || typeof s.clean !== "boolean") return false;
  if (!Number.isInteger(s.jobs) || (s.jobs as number) < 0) return false;
  if (s.clean) {
    if (Object.prototype.hasOwnProperty.call(s, "reason")) return false;
  } else if (typeof s.reason !== "string" || s.reason === "") return false;
  return isIsoAt(s.at);
}

/** Step 2's `at` test, which the writes.jsonl lines' `at` uses too (contract §20): a string `Date.parse` reads that round-trips through
 * `toISOString`, so no `NaN` time reaches an age. */
export function isIsoAt(at: unknown): at is string {
  if (typeof at !== "string") return false;
  const t = Date.parse(at);
  return !Number.isNaN(t) && new Date(t).toISOString() === at;
}

/** The Sweep reader's rows (spec D6): its first failing row, or `pass` (step 7). `clock` is a wall clock that isn't a finite number. */
export type SweepRow = "missing" | "shape" | "version" | "future" | "unclean" | "stale" | "clock" | "pass";

/** The Sweep reader at `wall()`: true only when the stamp at `path` is clean and fresh. */
export async function readSweep(path: string, wall: () => number): Promise<boolean> {
  try {
    return (await sweepRow(path, wall)) === "pass";
  } catch {
    return false;
  }
}

// Changed by Sanctuary Computer (quickbooks-mcp-298): the first failing row, in the reader's order, for the write check's texts (spec D6);
// readSweep is its pass, its answers unchanged.
/** The Sweep reader's first failing row at `wall()`, or `pass`: a file that can't be read is `missing`, text that isn't JSON `shape`. */
export async function sweepRow(path: string, wall: () => number): Promise<SweepRow> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch {
    return "missing";
  }
  let stamp: unknown;
  try {
    stamp = JSON.parse(text);
  } catch {
    return "shape";
  }
  if (!shapeOk(stamp)) return "shape";
  if (stamp.v !== 1) return "version";
  const now = wall();
  const t = Date.parse(stamp.at);
  if (t - now > FUTURE_MS) return "future";
  if (!stamp.clean) return "unclean";
  if (now - t > STALE_MS) return "stale";
  return Number.isFinite(now) ? "pass" : "clock";
}
