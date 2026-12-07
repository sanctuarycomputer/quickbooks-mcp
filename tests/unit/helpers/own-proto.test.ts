// Sanctuary Computer (quickbooks-mcp-404): an own __proto__ key is carried through a zod object under OWN_PROTO (a key
// that already starts with OWN_PROTO is escaped, so every key is named as sent), so the checks after the schema see it
// as the unknown key it is; the advertised JSON schema does not change.
import { describe, it, expect } from "@jest/globals";
import { z } from "zod";
import { toJSONSchema } from "zod/v4-mini";
import { OWN_PROTO, keepOwnProto, renameOwnProto, sentKey } from "../../../src/helpers/validate-input";

/** Parsed from JSON, so __proto__ is an own key (an object literal would set the prototype instead). */
const own = (json: string): Record<string, unknown> => JSON.parse(json) as Record<string, unknown>;

describe("renameOwnProto", () => {
  it("gives back anything without an own __proto__ or a key starting with OWN_PROTO as the same value", () => {
    for (const v of [null, undefined, "x", 3, ["a"], { a: 1 }, { [`x${OWN_PROTO}`]: 1 }, Object.create({ inherited: 1 })]) {
      expect(renameOwnProto(v)).toBe(v);
    }
  });

  it("renames an own __proto__ to OWN_PROTO in its place, keeps every other key, and leaves the input as it was", () => {
    const raw = own('{"a":1,"__proto__":{"operator":">"},"b":"x"}');
    const out = renameOwnProto(raw) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(["a", OWN_PROTO, "b"]);
    expect(out[OWN_PROTO]).toEqual({ operator: ">" });
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(Object.keys(raw)).toEqual(["a", "__proto__", "b"]);
  });

  it("renames a null or plain value too", () => {
    expect(renameOwnProto(own('{"__proto__":null}'))).toEqual({ [OWN_PROTO]: null });
    expect(renameOwnProto(own('{"key":"Id","__proto__":"x"}'))).toEqual({ key: "Id", [OWN_PROTO]: "x" });
  });

  it("escapes a key that starts with OWN_PROTO, alone or beside an own __proto__, so no two keys meet", () => {
    expect(renameOwnProto({ [OWN_PROTO]: 1 })).toEqual({ [OWN_PROTO + OWN_PROTO]: 1 });
    const both = renameOwnProto(own(`{"__proto__":1,"${OWN_PROTO}":2,"${OWN_PROTO}x":3}`)) as Record<string, unknown>;
    expect(Object.keys(both)).toEqual([OWN_PROTO, OWN_PROTO + OWN_PROTO, `${OWN_PROTO}${OWN_PROTO}x`]);
    expect(Object.values(both)).toEqual([1, 2, 3]);
  });
});

describe("keepOwnProto", () => {
  const loose = z.object({ key: z.string().describe("k"), value: z.union([z.string(), z.boolean()]) }).loose();

  it("lets a loose object keep the key under OWN_PROTO, and parses everything else as the schema does", () => {
    const s = keepOwnProto(loose);
    expect(s.parse(own('{"key":"Id","value":"3","__proto__":{"operator":">"}}'))).toEqual({ key: "Id", value: "3", [OWN_PROTO]: { operator: ">" } });
    expect(s.parse({ key: "Id", value: "3", extra: 1 })).toEqual({ key: "Id", value: "3", extra: 1 });
    expect(s.safeParse({ key: "Id" }).success).toBe(false);
  });

  it("advertises the same JSON schema as the schema it wraps (the SDK's io: input)", () => {
    const opts = { target: "draft-7", io: "input" } as const;
    expect(JSON.stringify(toJSONSchema(keepOwnProto(loose), opts))).toBe(JSON.stringify(toJSONSchema(loose, opts)));
    const list = (el: z.ZodType) => z.object({ criteria: z.array(el).optional().describe("c") }).passthrough();
    expect(JSON.stringify(toJSONSchema(keepOwnProto(list(keepOwnProto(loose))), opts))).toBe(JSON.stringify(toJSONSchema(list(loose), opts)));
  });
});

describe("sentKey", () => {
  it("names each key as the caller sent it: OWN_PROTO as __proto__, an escaped key without its escape, any other as it is", () => {
    expect(sentKey(OWN_PROTO)).toBe("__proto__");
    expect(sentKey(OWN_PROTO + OWN_PROTO)).toBe(OWN_PROTO);
    expect(sentKey(`${OWN_PROTO}${OWN_PROTO}x`)).toBe(`${OWN_PROTO}x`);
    expect(sentKey("extra")).toBe("extra");
  });
});
