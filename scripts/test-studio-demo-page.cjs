// Static guard complements browser QA; no network or production server.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const html=fs.readFileSync(require('node:path').join(__dirname,'../public/studio-book.html'),'utf8');
test('single form and no provider embed, external scripts or booking escape hatch',()=>{
  assert.equal((html.match(/<form\b/g)||[]).length,1);
  assert.doesNotMatch(html,/<iframe|app\.cal\.com|https:\/\/cal\.com|fonts\.googleapis|<script(?![^>]*src=)/);
  assert.match(html,/Book my demo/);
  assert.doesNotMatch(html,/Design preview|December 2026|Every day from 10/);
});

test('errors remain outside labels and no-JS form cannot leak a native GET',()=>{
  for(const id of ['name','email','notes']) {
    assert.match(html,new RegExp('aria-describedby="'+id+'-error"'));
    assert.match(html,new RegExp('</label><span id="'+id+'-error"'));
  }
  assert.match(html,/form-action 'none'/);assert.match(html,/<form[^>]*method="post"/);
  assert.match(html,/<fieldset[^>]*id="details" disabled/);
  assert.match(html,/<noscript>.*mailto:hello@bookwithregent.com.*<\/noscript>/);
});
