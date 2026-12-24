(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form=$('demo'), submit=$('submit'), zone=$('zone'), days=$('days'), times=$('times'), status=$('status');
  const calendarStatus=$('calendar-status'), recovery=$('times-recovery'), retry=$('retry-times');
  const fields=['name','email','notes'];
  const utm=window.studioBookingUtmParams?.() || new URLSearchParams();
  const STORAGE='regent-studio-demo-attempt';
  const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
  let slots=[], selected='', selectedDay='', busy=false, locked=false, loadingTimes=false, generation=0, freshUntil=0;
  let refreshTimer, requestKey='', requestKeyExpiresAt=0;
  function message(text,error=false,focus=false) {
    status.textContent=text; status.dataset.error=String(error);
    if(focus) status.focus();
  }
  function uncertainty() {
    locked=true; selected=''; $('selection').textContent='';
    for(const input of times.querySelectorAll('input')) input.checked=false;
    message('Check your email for a booking invitation. We could not safely confirm this request here. Contact support if you do not receive an invitation.',true,true);
    update();
  }
  let keepLandingUrl=false;
  try {keepLandingUrl=!!window.studioMetaConsent?.keepLandingUrl(utm);} catch { /* optional module failure */ }
  try {
    const safe=''+utm;
    // On a possible paid landing, keep the click in the address bar only until
    // the separate choice. No extraction, persistence or booking transmission.
    if(!keepLandingUrl) {
      history.replaceState(history.state,'',location.pathname+(safe?'?'+safe:'')+location.hash);
      if(location.search !== (safe?'?'+safe:'')) throw new Error('URL cleanup');
    }
    const stored=sessionStorage.getItem(STORAGE);
    if(stored?.startsWith('accepted:') && Number(stored.slice(9))<=Date.now()) sessionStorage.removeItem(STORAGE);
    else locked=!!stored;
  } catch {
    locked=true;
    message('Booking is unavailable in this browser. Contact support for help.',true);
  }
  const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones=[...new Set(['UTC',localZone,'America/Chicago',...(Intl.supportedValuesOf?.('timeZone') || ['America/New_York','America/Los_Angeles','Europe/London','Asia/Kolkata'])])].sort();
  for(const name of zones) { const opt=document.createElement('option'); opt.value=name; opt.textContent=name.replaceAll('_',' '); zone.append(opt); }
  zone.value=localZone;
  function format(start,options) { return new Intl.DateTimeFormat(undefined,{timeZone:zone.value,...options}).format(new Date(start)); }
  function dayKey(start) { return new Intl.DateTimeFormat('en-CA',{timeZone:zone.value,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(start)); }
  function label(start) { return format(start,{weekday:'long',month:'long',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}); }
  function validField(id,show=false) {
    const el=$(id); let text='';
    if(id==='name' && (!el.value.trim() || /[<>\p{Cc}\p{Cf}]/u.test(el.value) || el.value.trim().length>100)) text='Enter your name using plain text.';
    if(id==='email' && (el.value.trim().length>254 || el.value.trim().split('@')[0].length>64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(el.value.trim()))) text='Enter a valid email address.';
    if(id==='notes' && (el.value.length>1000 || /[<>\p{Cc}\p{Cf}]/u.test(el.value.replace(/\n/g,'')))) text='Use up to 1,000 characters of plain text.';
    el.setCustomValidity(text);
    if(show || el.dataset.touched) { $(id+'-error').textContent=text; el.setAttribute('aria-invalid',String(!!text)); }
    return !text;
  }
  function update() {
    const valid=fields.map(id=>validField(id)).every(Boolean);
    submit.disabled=locked || busy || loadingTimes || !valid || !selected || Date.now() >= freshUntil || Date.now() >= requestKeyExpiresAt || !requestKey;
    $('dates').disabled=locked||busy||loadingTimes; $('time-options').disabled=locked||busy||loadingTimes; $('details').disabled=locked||busy; zone.disabled=locked||busy||loadingTimes;
    retry.disabled=locked||busy||loadingTimes;
    submit.textContent=busy?'Booking…':'Book my demo';
  }
  function radio(container,name,value,text,checked,onChange,accessible) {
    const wrapper=document.createElement('label'), input=document.createElement('input'), span=document.createElement('span');
    input.type='radio'; input.name=name; input.value=value; input.checked=checked; input.required=name==='slot';
    if(accessible) input.setAttribute('aria-label',accessible);
    span.textContent=text; input.addEventListener('change',onChange);
    wrapper.append(input,span); container.append(wrapper); return span;
  }
  function renderTimes() {
    selected=''; $('selection').textContent=''; times.replaceChildren();
    for(const start of slots.filter(s=>dayKey(s)===selectedDay)) {
      radio(times,'slot',start,format(start,{hour:'numeric',minute:'2-digit',timeZoneName:'short'}),false,()=>{
        selected=start; $('selection').textContent=label(start); update();
      },label(start));
    }
    update();
  }
  function render() {
    const active=document.activeElement;
    const choices=[...days.querySelectorAll('input'),...times.querySelectorAll('input')];
    const focused=choices.includes(active)?{name:active.name,value:active.value}:null;
    days.replaceChildren();
    const unique=[...new Set(slots.map(dayKey))];
    const months=[...new Set(slots.map(s=>format(s,{month:'long',year:'numeric'})))];
    $('date-heading').textContent=months.length?months.join(' – '):'Choose a date';
    if(!unique.includes(selectedDay)) selectedDay=unique[0] || '';
    for(const date of unique) {
      const start=slots.find(s=>dayKey(s)===date);
      const span=radio(days,'day',date,format(start,{weekday:'short'}),date===selectedDay,()=>{selectedDay=date; renderTimes();},format(start,{weekday:'long',month:'long',day:'numeric',year:'numeric'}));
      const b=document.createElement('b'); b.textContent=format(start,{day:'numeric'}); span.append(b);
    }
    renderTimes();
    if(focused) {
      const replacement=[...days.querySelectorAll('input'),...times.querySelectorAll('input')].find(input=>input.name===focused.name && input.value===focused.value);
      (replacement || $('calendar-status')).focus();
    }
  }
  async function json(url,options={},timeout=12000) {
    let privacyHeaders={};
    try {privacyHeaders=window.studioMetaConsent?.headers()||{};} catch { /* optional module failure */ }
    const response=await fetch(url,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',headers:{'X-Studio-Request':'1',...privacyHeaders,...options.headers},signal:AbortSignal.timeout(timeout)});
    if(!response.headers.get('content-type')?.includes('application/json')) throw new Error('invalid');
    const result=await response.json(); return {response,result};
  }
  async function load(preserve=false) {
    if(locked||busy||loadingTimes) return;
    clearTimeout(refreshTimer);
    const current=++generation;
    const previous=preserve?selected:'';
    const retryFocused=document.activeElement===retry;
    loadingTimes=true;
    if(!preserve) {slots=[]; selected=''; freshUntil=0; requestKey=''; requestKeyExpiresAt=0; render();}
    calendarStatus.textContent='Loading available times…';
    update();
    try {
      const {response,result}=await json('/api/studio/demo/slots?'+new URLSearchParams({timeZone:zone.value}));
      if(current!==generation || locked || busy) return;
      if(!response.ok || !result || typeof result!=='object' || Array.isArray(result) || typeof result.requestKey!=='string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(result.requestKey) ||
        !Number.isSafeInteger(result.requestKeyExpiresAt) || result.requestKeyExpiresAt <= Date.now() || !Array.isArray(result.slots) || result.slots.length>2400 ||
        !result.slots.every(s=>typeof s==='string' && ISO.test(s) && Number.isFinite(Date.parse(s)))) throw new Error('invalid');
      slots=[...new Set(result.slots)].filter(s=>Date.parse(s)>=Date.now()+120*60000 && Date.parse(s)<Date.now()+7*86400000).sort();
      slots=[...new Set(slots.map(s=>new Date(s).toISOString()))].sort();
      requestKey=result.requestKey; requestKeyExpiresAt=result.requestKeyExpiresAt;
      freshUntil=Math.min(Date.now()+60000,requestKeyExpiresAt);
      render();
      if(previous && slots.includes(previous)) {
        selected=previous;
        for(const input of times.querySelectorAll('input')) input.checked=input.value===selected;
        $('selection').textContent=label(selected); update();
      } else if(previous) message('That time is no longer available. Choose another time; your answers are saved.',true);
      calendarStatus.textContent=slots.length?'Times shown in '+zone.value.replaceAll('_',' ')+'.':'No available times in the next seven days. Contact support for help.';
      recovery.hidden=true;
      refreshTimer=setTimeout(()=>load(true),60000);
    } catch {
      if(current!==generation || locked || busy) return;
      slots=[]; selected=''; freshUntil=0; requestKey=''; requestKeyExpiresAt=0; render();
      calendarStatus.textContent='Available times could not load.';
      recovery.hidden=false;
    } finally {
      if(current===generation) {
        loadingTimes=false; update();
        if(retryFocused && (document.activeElement===retry || document.activeElement===document.body)) (recovery.hidden?calendarStatus:retry).focus();
      }
    }
  }
  retry.addEventListener('click',()=>load());
  for(const id of fields) {
    $(id).addEventListener('input',update);
    $(id).addEventListener('blur',()=>{$(id).dataset.touched='true';validField(id,true);});
  }
  zone.addEventListener('change',()=>load());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && Date.now()>freshUntil) load(true);});
  form.addEventListener('submit',async event=>{
    event.preventDefault(); update();
    if(submit.disabled) {
      if(!locked && !busy && selected && Date.now()>=freshUntil) {
        selected=''; $('selection').textContent=''; update();
        await load(); message('Available times expired. Choose a time again; your answers are saved.',true,true);
      }
      return;
    }
    const request={name:$('name').value.trim(),email:$('email').value.trim(),notes:$('notes').value.trim(),timeZone:zone.value,start:selected,attribution:Object.fromEntries(utm)};
    const key=requestKey;
    // Persist BEFORE sending: reload/navigation or lost response must not silently retry.
    try {sessionStorage.setItem(STORAGE,key);} catch {locked=true;message('Booking is unavailable in this browser. Contact support for help.',true,true);update();return;}
    busy=true; ++generation; clearTimeout(refreshTimer); update(); message('Booking your demo…');
    try {
      const {response,result}=await json('/api/studio/demo/bookings',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(request)},22000);
      if(response.ok && result?.state==='accepted' && typeof result.start==='string' && typeof result.end==='string' && ISO.test(result.start) && ISO.test(result.end) &&
        Date.parse(result.start)===Date.parse(request.start) && Date.parse(result.end)===Date.parse(request.start)+1800000 && result.timeZone===request.timeZone) {
        sessionStorage.setItem(STORAGE,'accepted:'+Date.parse(result.end));
        busy=false;locked=true;
        message('Your demo is booked. '+label(result.start)+'. Check your email for your Google Meet invitation.',false,true);update();
        try{window.studioMetaConsent?.confirm(result.metaConsent,key);}catch{/* optional sharing never changes confirmation */}
        return;
      }
      if(['conflict','unavailable','invalid','limited','forbidden'].includes(result.state) && !response.ok) {
        sessionStorage.removeItem(STORAGE); busy=false; selected='';
        await load();
        message(result.state==='conflict'?'That time is no longer available. Choose another time; your answers are saved.':'We could not book your demo. Check your details and choose an available time, or contact support.',true,true);update();return;
      }
      busy=false;uncertainty();
    } catch {busy=false;uncertainty();}
  });
  update();
  if(locked) {
    $('calendar-status').textContent='Online booking is locked. Contact support for help.';
    if(!status.textContent) uncertainty();
  } else load();
})();
