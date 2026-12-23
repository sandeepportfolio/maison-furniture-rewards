// For the admin: the query that puts the site in edit mode, and a way to wait for a preview frame's editing API
// (the frame's window.__content once js/content/edit.js has loaded; docs/ADMIN.md §3).

export const query = 'edit=1';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolves with the frame's editing API as soon as the frame can be edited; rejects after `timeout` ms. */
export async function attach(iframe, { timeout = 20000 } = {}) {
  const t0 = Date.now();
  for (;;) {
    let api = null;
    try { api = iframe.contentWindow && iframe.contentWindow.__content; } catch (e) { /* not this origin */ }
    if (api && api.edit && api.ready) {
      await Promise.race([api.ready, wait(Math.max(0, timeout - (Date.now() - t0)))]);
      if (typeof api.schema === 'function') return api;
    }
    if (Date.now() - t0 >= timeout) throw new Error('The preview did not start in edit mode.');
    await wait(50);
  }
}
