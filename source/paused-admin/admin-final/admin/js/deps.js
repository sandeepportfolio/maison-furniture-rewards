// THE ONE SEAM between the interface and everything it depends on.
// The interface (app.js, ui/*) imports only from this file; this file imports the logic modules (./lib/*) and the
// preview runtime (../../js/content/attach.js). Nothing else is wired in: there are no stand-ins in this folder.
//
// What the interface calls (and nothing else):
//
// auth     verify(user, password, { remember, onProgress }) -> Promise<{ ok, key, code?, message? }>
//                                                   remember: the "stay signed in" tick; onProgress({ expectedMs? }) is optional
//          changePassword(oldPassword, newPassword) -> Promise<{ ok, body, key?, code?, message? }>   body = new auth.json text
// session  resume() -> Promise<{ user, key, stay } | null>      a remembered sign-in (auth.resume, re-checked against auth.json)
//          remember(user, key, stay)                            forget()   (auth.signOut)
// store    init()                                   read the draft and the published copy from this device
//          getDraft() / getPublished() -> overlay   (the content.json shape)
//          commit(overlay, { coalesce? })           replace the draft; pushes one undo step (typing in one field coalesces)
//          undo() / redo() -> overlay | null        canUndo() / canRedo() -> boolean
//          dirty() -> boolean                       draft differs from the published copy
//          pending() -> boolean                     an autosave is still queued or failed
//          flush()                                  write the draft to localStorage["st-draft"] now
//          lastSaved() -> ms timestamp
//          markPublished(overlay)                   after a successful publish: new published copy + one history entry
//          adoptPublished(overlay)                  the remote copy was fetched (no history entry)
//          history() -> [{ rev, at, changes, content }]   newest first, at most 20
//          exportText() -> string                   importText(text) -> { ok, content?, error? }
//          subscribe(fn(reason)) -> unsubscribe     reason: 'change' | 'saved' | 'published'
//          orphans(schema)? -> [{ type, key, name?, value }]   optional: edits whose place is no longer on the page
// github   detect(location) -> { owner, repo, branch, path } | null   (may be async)
//          connect(token) -> Promise<{ ok, login?, repo?, code?, message? }>
//          disconnect()
//          publish(overlay, { onStep?, force? }) -> Promise<{ ok, rev?, content?, commitUrl?, code?, message?, remote? }>
//                                                   code: 'conflict' | 'auth' | 'forbidden' | 'not-found' | 'invalid' | 'network'
//          waitUntilLive(rev, { onTick?, signal? }) -> Promise<boolean>
//          read()? -> Promise<overlay>              optional: the published file as GitHub has it
//          putFile(path, text)? -> Promise<{ ok, message? }>   optional: used to store a changed password (admin/auth.json)
//          configure({ owner, repo })?                         optional: used when detect() finds no repository
//          tokenUrl()? -> string                                optional: the GitHub page that creates the key
// vault    load(key) -> Promise<token | null>       save(token, key, { shared, repo }) -> Promise<{ ok, sharedError? }>
//          read(key)? -> Promise<{ ok, token, data: { repo? } }>   optional: also says which repository the key is for
//          clear()                                  shared() -> boolean        setShared(boolean) -> Promise
// model    read(ctx) -> { [fieldId]: { value, def, places } }      ctx = { api, schema, content }
//          write(ctx, fieldId, value) -> patches[]  { op: 'text'|'attr'|'hide'|'list'|'label'|'setting', ... } (see ui/ops.js)
//          check(ctx) -> [{ field, message }]
//          targets(ctx, fieldId)? -> [key]          optional: text units to show in the preview while a field is edited
//          fieldOf(ctx, key)? -> fieldId | null     optional: the field that owns a text clicked in the preview
//          validate(fieldId, value)? -> { ok, message? }   optional
//          Field ids are listed in ui/areas.js.
// merge3   merge3(base, mine, theirs) -> { content, taken, conflicts }   my edits on top of someone else's published copy
// content  query: string appended to the site URL for the preview frame ("edit=1")
//          attach(iframe) -> Promise<api>           api = the frame's window.__content with the editing functions of
//                                                   docs/ADMIN.md section 3: schema, set, setAttr, setHidden, setList,
//                                                   setLabel, load, get, focus, find, onSelect, onInlineEdit
import * as auth from './lib/auth.js';
import * as store from './lib/store.js';
import * as github from './lib/github.js';
import * as vault from './lib/vault.js';
import * as model from './lib/model.js';
import * as content from '../../js/content/attach.js';
import { merge3 } from './lib/content.js';

// auth.js keeps the session itself (verify(..., { remember })), so there is nothing left to remember here.
const session = {
  async resume() { const r = await auth.resume(); return r && r.ok ? { user: r.user, key: r.key, stay: true } : null; },
  async remember() {},
  async forget() { await auth.signOut(); },
};

export const deps = { auth, store, github, vault, model, content, session, merge3 };
