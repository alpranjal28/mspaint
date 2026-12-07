import { randomInt } from "node:crypto";

// No 0/O or 1/I, so codes read back unambiguously. 32^8 ≈ 10^12 codes; with
// /room/join rate-limited, guessing one isn't practical.
const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function generateShareCode(length = 8) {
  let code = "";
  for (let i = 0; i < length; i++) code += CHARS[randomInt(CHARS.length)];
  return code;
}
