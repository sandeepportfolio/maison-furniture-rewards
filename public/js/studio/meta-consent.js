(() => {
  'use strict';
  const OPT_OUT='regent-studio-meta-opt-out';
  // Original navigation time only; fallback for older browsers/test runtimes.
  // Never read or retain the click ID here.
  const landedAt=Math.floor(typeof performance!=='undefined' && Number.isFinite(performance.timeOrigin) && performance.timeOrigin>0?performance.timeOrigin:Date.now());
  const $=id=>document.getElementById(id);
  const available=$('studio-meta-availability')?.content==='enabled';
  let choice=null,used=false,withdrawn=false,timer;
  const gpc=()=>navigator.globalPrivacyControl===true;
  function optedOut() {try{return localStorage.getItem(OPT_OUT)==='1';}catch{return true;}}
  function headers() {return {...(gpc()?{'X-Studio-GPC':'1'}:{}),...(optedOut()?{'X-Studio-Opt-Out':'1'}:{})};}
  // Campaign labels limit the offer; they do not prove which ad earned credit.
  const supported=utm=>['facebook','instagram','meta'].includes(utm.get('utm_source')) && utm.get('utm_medium')==='paid_social' &&
    ['studio_five_1220','studio_calendar'].includes(utm.get('utm_campaign')) && ![...utm.values()].some(v=>/(?:^|[_-])(qa|test|testing|internal|smoke)(?:[_-]|$)/i.test(v));
  // Syntax/presence check only; no captured value, storage, cookie or API field.
  // The actual ID is read only inside the explicit Share handler below.
  function hasValidClick() {
    // Reject encoded keys and ambiguous duplicates without extracting any ID.
    return /(?:^\?|&)fbclid=[A-Za-z0-9_-]{1,500}(?:&|$)/.test(location.search) &&
      (location.search.match(/(?:^\?|&)fbclid=/g)||[]).length===1 && !/(?:^\?|&)[^=&#]*%[^=&#]*=/.test(location.search);
  }
  function cleanUrl() {
    try {const tags=window.studioBookingUtmParams?.()||new URLSearchParams();history.replaceState(history.state,'',location.pathname+(tags.size?'?'+tags:'')+location.hash);}catch{/* measurement cannot block booking */}
  }
  async function notify(decision,extra={}) {
    if(!choice)return false;
    try {
      const response=await fetch('/api/studio/demo/meta-consent',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(6000),
        headers:{'Content-Type':'application/json','Idempotency-Key':choice.key,...headers()},body:JSON.stringify({reference:choice.reference,decision,gpc:gpc(),...extra})});
      return response.ok && (await response.json()).state==='shared';
    }catch{return false;}
  }
  function rememberOptOut() {try{localStorage.setItem(OPT_OUT,'1');}catch{/* current choice is still withdrawn */}}
  function withdraw() {
    rememberOptOut();used=true;withdrawn=true;clearTimeout(timer);cleanUrl();
    void notify('withdraw');choice=null;
    if($('meta-options'))$('meta-options').hidden=true;
    if($('meta-withdraw'))$('meta-withdraw').hidden=true;
    if($('meta-status'))$('meta-status').textContent='Future optional sharing is off in this browser. We cannot recall an event already sent to Meta. Contact us for a privacy request.';
  }
  function confirm(offer,key) {
    const utm=window.studioBookingUtmParams?.()||new URLSearchParams();
    if(!available || !$('meta-consent') || used || gpc() || optedOut() || !supported(utm) || !hasValidClick() ||
      typeof offer?.reference!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(offer.reference) ||
      !Number.isSafeInteger(offer.expiresAt) || offer.expiresAt<=Date.now() || offer.expiresAt>Date.now()+300000 || typeof key!=='string') {cleanUrl();return;}
    choice={reference:offer.reference,key,expiresAt:offer.expiresAt};$('meta-consent').hidden=false;
    timer=setTimeout(()=>{if(!used){used=true;choice=null;cleanUrl();$('meta-consent').hidden=true;}},offer.expiresAt-Date.now());
  }
  $('meta-share')?.addEventListener('click',async()=>{
    if(used || !choice)return;
    if(gpc() || optedOut() || Date.now()>=choice.expiresAt || !hasValidClick()){withdraw();return;}
    used=true;clearTimeout(timer);$('meta-share').disabled=true;$('meta-decline').disabled=true;
    $('meta-status').textContent='Sharing once…';
    // First extraction of the ID. Kept only in this request, then removed from URL.
    const click=new URLSearchParams(location.search).get('fbclid');
    const pending=notify('share',{fbclid:click,landingAt:landedAt});cleanUrl();
    const ok=await pending;
    if(withdrawn)return;
    $('meta-options').hidden=true;$('meta-withdraw').hidden=false;
    $('meta-status').textContent=ok?'Shared once with Meta. Your demo is booked.':'We could not confirm optional sharing. We will not retry. Your demo is booked.';
  });
  $('meta-decline')?.addEventListener('click',()=>{
    if(used || !choice)return;
    used=true;clearTimeout(timer);rememberOptOut();void notify('decline');choice=null;cleanUrl();$('meta-consent').hidden=true;
  });
  $('meta-withdraw')?.addEventListener('click',withdraw);
  $('meta-opt-out')?.addEventListener('click',()=>{withdraw();$('meta-privacy-status').textContent='Optional Meta sharing is off in this browser.';});
  $('meta-clear-opt-out')?.addEventListener('click',()=>{
    try{localStorage.removeItem(OPT_OUT);$('meta-privacy-status').textContent=gpc()?'Global Privacy Control still blocks sharing.':'Preference cleared. Sharing stays off unless you explicitly choose it after a future eligible booking.';}
    catch{$('meta-privacy-status').textContent='This browser cannot save preferences. Optional sharing stays off.';}
  });
  window.addEventListener('storage',event=>{if(event.key===OPT_OUT && optedOut() && choice)withdraw();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && gpc() && choice)withdraw();});
  window.studioMetaConsent={headers,confirm,keepLandingUrl:utm=>available&&!gpc()&&!optedOut()&&supported(utm)&&hasValidClick()};
})();
