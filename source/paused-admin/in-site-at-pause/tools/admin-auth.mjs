// Writes admin/auth.json: the sign-in verifier for the admin. The password is never stored; only a salted
// PBKDF2-SHA256 hash of it is.
//
//   node tools/admin-auth.mjs <password> [--user admin] [--iterations 600000] [--out admin/auth.json]
//   ST_ADMIN_PASS=<password> node tools/admin-auth.mjs          (keeps the password out of the process list)
//   node tools/admin-auth.mjs --check <password>                (does this password open the existing file?)
//
// Changing the password this way gives the vault a new key: a publishing token saved under the old password has to be
// pasted again. The admin's own "Change password" keeps the token.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeAuth, serialize, parseAuth, DEFAULT_ITERATIONS, MIN_ITERATIONS, MIN_PASSWORD_LENGTH } from '../admin/js/lib/auth.js';
import { pbkdf2, fromB64, timingSafeEqual } from '../admin/js/lib/bytes.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = { user: 'admin', iterations: DEFAULT_ITERATIONS, out: 'admin/auth.json', check: false };
const rest = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--user') opt.user = args[++i];
  else if (a === '--iterations') opt.iterations = Number(args[++i]);
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--check') opt.check = true;
  else if (a === '-h' || a === '--help') { rest.length = 0; opt.help = true; break; } else rest.push(a);
}
const password = rest[0] ?? process.env.ST_ADMIN_PASS;
const file = resolve(root, opt.out);

if (opt.help || !password) {
  console.error('usage: node tools/admin-auth.mjs <password> [--user admin] [--iterations 600000] [--out admin/auth.json]\n       node tools/admin-auth.mjs --check <password>');
  process.exit(opt.help ? 0 : 1);
}

if (opt.check) {
  const auth = parseAuth(await readFile(file, 'utf8'));
  const hash = await pbkdf2(password, fromB64(auth.salt), auth.iterations);
  const ok = timingSafeEqual(hash, fromB64(auth.hash));
  console.log(ok ? `ok: this password opens ${opt.out} (user "${auth.user}")` : `no: this password does not open ${opt.out}`);
  process.exit(ok ? 0 : 1);
}

if (password.length < MIN_PASSWORD_LENGTH) { console.error(`The password needs at least ${MIN_PASSWORD_LENGTH} characters.`); process.exit(1); }
if (!Number.isInteger(opt.iterations) || opt.iterations < MIN_ITERATIONS) { console.error(`Use at least ${MIN_ITERATIONS} iterations.`); process.exit(1); }

const { auth } = await makeAuth(opt.user, password, { iterations: opt.iterations });
await writeFile(file, serialize(auth));
console.log(`${opt.out} written for user "${auth.user}" (PBKDF2-SHA256, ${auth.iterations} iterations). The password is not in the file.`);
