// Sanctuary Computer (quickbooks-mcp-764): the test certificate's serial is random, and DER refuses a number whose first
// byte is zero when the next is under 0x80, so about 1 certificate in 256 couldn't be read. Each case forces the 8 bytes.
import crypto from 'crypto';
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { selfSigned } from './self-signed.js';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('selfSigned: the serial (quickbooks-mcp-764)', () => {
  it.each([
    ['a zero first byte, the next under 0x80', '0001020304050607', '0101020304050607'],
    ['0x80 first, which clearing the sign bit leaves zero', '8001020304050607', '0101020304050607'],
    ['all zero', '0000000000000000', '0100000000000000'],
    ['all ones: positive, so the sign bit is cleared', 'ffffffffffffffff', '7FFFFFFFFFFFFFFF'],
  ])('%s: the certificate reads, and names this serial', (_, random, serial) => {
    const randomBytes = jest.spyOn(crypto, 'randomBytes').mockImplementation(() => Buffer.from(random, 'hex'));
    const { cert } = selfSigned({ ip: '127.0.0.1' });
    expect(randomBytes).toHaveBeenCalledTimes(1);
    const read = new crypto.X509Certificate(cert);
    expect(read.serialNumber).toBe(serial);
    expect(read.verify(read.publicKey)).toBe(true);
  });
});
