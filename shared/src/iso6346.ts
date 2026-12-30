/**
 * ISO 6346 container numbers: 3-letter owner code + category letter (U/J/Z) + 6-digit serial + 1 check digit, e.g. CSQU 305438 3.
 * The check digit lets the gate reject RFID/OCR misreads before they reach the inventory.
 */
const LETTER_VALUE: Record<string, number> = {};
(() => {
  let v = 10;
  for (const ch of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    if (v % 11 === 0) v++; // 11, 22, 33 are skipped
    LETTER_VALUE[ch] = v++;
  }
})();

/** Check digit for the first 10 characters (owner + category + serial). */
export function iso6346CheckDigit(first10: string): number {
  const s = first10.toUpperCase();
  if (!/^[A-Z]{4}\d{6}$/.test(s)) throw new Error(`Not a 4-letter + 6-digit prefix: ${first10}`);
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = s[i];
    const v = i < 4 ? LETTER_VALUE[c] : Number(c);
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10;
}

/** Strips spaces/dashes and upper-cases: "csqu 305438-3" -> "CSQU3054383". */
export const normalizeContainerId = (raw: string): string => raw.replace(/[\s\-_.]/g, "").toUpperCase();

export function isValidContainerId(raw: string): boolean {
  const s = normalizeContainerId(raw);
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(s)) return false;
  return iso6346CheckDigit(s.slice(0, 10)) === Number(s[10]);
}

/** Builds a valid container number from an owner prefix (3 letters) and a serial 0..999999. */
export function makeContainerId(owner: string, serial: number, category: "U" | "J" | "Z" = "U"): string {
  const first = `${owner.toUpperCase()}${category}${String(serial).padStart(6, "0")}`;
  return first + iso6346CheckDigit(first);
}

/** Human display "CSQU 305438 3". */
export const formatContainerId = (id: string): string => (id.length === 11 ? `${id.slice(0, 4)} ${id.slice(4, 10)} ${id.slice(10)}` : id);
