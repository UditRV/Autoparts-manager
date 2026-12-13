import argon2 from 'argon2';
const opts = { type: argon2.argon2id };
export const hashPassword = (pw) => argon2.hash(pw, opts);
export const verifyPassword = async (hash, pw) => { try { return await argon2.verify(hash, pw); } catch { return false; } };
let dummy;
/** Spend comparable time when the user does not exist (avoids revealing which emails exist). */
export async function burnTime(pw) { dummy ??= await argon2.hash('dummy-password-for-timing', opts); await verifyPassword(dummy, pw); }
