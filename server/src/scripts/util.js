import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const isEmail = (s) => typeof s === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/**
 * True when this file was started directly (node file.js), false when it was imported.
 * Compares real file paths, so it also works on Windows (C:\... vs file:///C:/...) and with symlinks.
 */
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  const norm = (p) => {
    let r;
    try { r = fs.realpathSync(p); } catch { r = path.resolve(p); }
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(fileURLToPath(metaUrl)) === norm(process.argv[1]);
}
