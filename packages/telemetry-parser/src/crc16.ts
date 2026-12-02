/**
 * Computes Teltonika CRC-16/IBM (polynomial 0xA001, initial value 0x0000).
 * Used across Teltonika Codec 8, Codec 8 Extended (0x8E), and Codec 12 TCP frames.
 */
export function computeCrc16Ibm(
  buffer: Buffer,
  start = 0,
  end = buffer.length,
): number {
  let crc = 0x0000;
  for (let i = start; i < end; i++) {
    crc ^= buffer[i];
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x0001) !== 0) {
        crc = (crc >>> 1) ^ 0xa001;
      } else {
        crc = crc >>> 1;
      }
    }
  }
  return crc & 0xffff;
}

/**
 * Verifies the trailing 4-byte CRC-16 of a full Teltonika TCP packet:
 * [4B preamble=0][4B dataFieldLength][dataFieldLength bytes][4B CRC-16]
 */
export function verifyTeltonikaCrc(buffer: Buffer): {
  valid: boolean;
  expected: number;
  actual: number;
} {
  if (buffer.length < 12) {
    return { valid: false, expected: -1, actual: -1 };
  }
  const dataFieldLength = buffer.readUInt32BE(4);
  const crcOffset = 8 + dataFieldLength;
  if (buffer.length < crcOffset + 4) {
    return { valid: false, expected: -1, actual: -1 };
  }
  const expected = computeCrc16Ibm(buffer, 8, crcOffset);
  const actual = buffer.readUInt32BE(crcOffset);
  return { valid: expected === actual, expected, actual };
}

/**
 * Validates IMEI string format.
 * `valid` enforces 10-20 ASCII digits (blocks scanners without rejecting non-standard test/modem IDs).
 * `luhnValid` is advisory (warn-only) for 15-digit GSM IMEIs.
 */
export function validateImeiFormat(imei: string): {
  valid: boolean;
  luhnValid: boolean;
} {
  if (!/^\d{10,20}$/.test(imei)) {
    return { valid: false, luhnValid: false };
  }
  if (imei.length !== 15) {
    return { valid: true, luhnValid: false };
  }
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = imei.charCodeAt(i) - 48;
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return { valid: true, luhnValid: sum % 10 === 0 };
}
