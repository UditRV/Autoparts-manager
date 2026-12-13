const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GSTIN_RE = /^(0[1-9]|[1-2]\d|3[0-8]|97|99)[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = CHARS.indexOf(first14[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36];
}

export function isValidGstin(value) {
  const g = String(value ?? '').trim().toUpperCase();
  if (!GSTIN_RE.test(g)) return false;
  return gstinCheckChar(g.slice(0, 14)) === g[14];
}
export const normalizeGstin = (v) => {
  const g = String(v ?? '').trim().toUpperCase();
  return g === '' ? null : g;
};
export const stateCodeFromGstin = (g) => (g ? String(g).slice(0, 2) : null);
