// Puts dist/pages on the hosting branch without touching what the family published.
//
//   node tools/build.mjs pages && node tools/deploy-pages.mjs [--remote origin] [--branch gh-pages] [--dir dist/pages] [--dry-run]
//
// Three files on the hosting branch belong to the admin: content.json, admin/vault.json, admin/auth.json. They are taken
// from the branch as it is at this moment. The new commit follows that exact commit and is pushed without force, so when
// someone publishes in between, the push is refused and nothing is lost: run it again.
// The first deploy (no branch yet, or a branch without the admin) uses the copies in this folder.
// Your working folder, your index and your current branch are not touched.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const remote = opt('remote', 'origin'); const branch = opt('branch', 'gh-pages'); const dir = resolve(root, opt('dir', 'dist/pages'));
const OWNED = ['content.json', 'admin/vault.json', 'admin/auth.json'];
const stop = (m) => { console.error(m); process.exit(1); };

if (!existsSync(join(dir, 'index.html'))) stop(`${dir} has no index.html. Run "node tools/build.mjs pages" first.`);
const tmp = mkdtempSync(join(tmpdir(), 'st-deploy-'));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true }));
const env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') };   // an index of our own
const git = (a, o = {}) => execFileSync('git', a, { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28, ...o });
const line = (a, o) => String(git(a, o)).trim();

let head = '';
try { head = line(['ls-remote', '--heads', remote, `refs/heads/${branch}`]).split(/\s/)[0] || ''; } catch (e) { stop(`Could not read ${remote}: ${String(e.stderr || e.message).trim()}`); }
if (head) git(['fetch', '--no-tags', '--depth=1', remote, `refs/heads/${branch}`]);
if (head && line(['rev-parse', 'FETCH_HEAD']) !== head) stop(`${branch} moved while it was being read. Run this again.`);

git(['read-tree', '--empty']);
git(['--work-tree', dir, 'add', '--all', '--force', '.'], { cwd: dir, env: { ...env, GIT_DIR: resolve(root, line(['rev-parse', '--absolute-git-dir'])) } });
for (const file of OWNED) {
  let body = null; let from = 'the hosting branch';
  if (head) { try { body = git(['cat-file', 'blob', `${head}:${file}`]); } catch (e) { body = null; } }
  if (body) { try { JSON.parse(body.toString('utf8')); } catch (e) { stop(`${file} on ${branch} is not valid JSON. Look at it before deploying; nothing was pushed.`); } }
  // the vault and the edits have no copy to fall back on once the admin is live: a missing one stays missing
  if (!body && existsSync(join(root, file))) { body = readFileSync(join(root, file)); from = 'this folder'; }
  git(['update-index', '--force-remove', file]);
  if (!body) { console.log(`${file}: none`); continue; }
  writeFileSync(join(tmp, 'blob'), body);
  git(['update-index', '--add', '--cacheinfo', `100644,${line(['hash-object', '-w', '--no-filters', join(tmp, 'blob')])},${file}`]);
  console.log(`${file}: from ${from}`);
}
const tree = line(['write-tree']);
if (head && line(['rev-parse', `${head}^{tree}`]) === tree) { console.log('The site is already up to date.'); process.exit(0); }
const commit = line(['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', 'Deploy the site']);
if (args.includes('--dry-run')) { console.log(`dry run: ${commit} is ready, nothing was pushed.`); process.exit(0); }
try { git(['push', remote, `${commit}:refs/heads/${branch}`]); } catch (e) {
  stop(`The push was refused. Most likely someone published in the meantime: run this again to include it.\n${String(e.stderr || e.message).trim()}`);
}
console.log(`${branch} is now ${commit.slice(0, 10)}.`);
