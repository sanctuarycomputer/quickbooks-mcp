// Sanctuary Computer (quickbooks-mcp-434): the shapes the list entities' schemas are made of, contract 1.4 §22's `entities.json`
// (docs/contracts/quickbooks.md in Stacksbot). Each object is strict, so a key the contract doesn't list is refused with the call; 433's
// contract walk holds them to the file. The plain fields and a reference are the money family's.
import { z } from "zod";
import { string } from "../../money/tools/shapes.js";

export { boolean, number, ref, string } from "../../money/tools/shapes.js";

/** An email, a phone number and a web address, each one field. */
export const email = z.strictObject({ Address: string }).optional();
export const phone = z.strictObject({ FreeFormNumber: string }).optional();
export const web = z.strictObject({ URI: string }).optional();

const place = Object.freeze({ City: string, Country: string, Line1: string, PostalCode: string, CountrySubDivisionCode: string });
/** A vendor's bill address. */
export const vendorAddress = z.strictObject(place).optional();
/** A customer's bill or ship address, with its further lines. */
export const customerAddress = z.strictObject({ ...place, Line5: string, Line4: string, Line3: string, Line2: string }).optional();
