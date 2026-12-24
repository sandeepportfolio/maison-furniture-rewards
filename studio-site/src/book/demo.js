(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form=$('demo'), submit=$('submit'), zone=$('zone'), days=$('days'), times=$('times'), status=$('status');
  const calendarStatus=$('calendar-status'), recovery=$('times-recovery'), retry=$('retry-times');
  const fields=['name','email','notes'];
  // The booking form of regentstudio.dev. It is the booking script of the Studio's first booking page, word for word in
  // everything that decides (times, the request key, one send, what to do when unsure); whatever is marked "glass"
  // below only tells this page's design what the form is doing.
  const glass=!!document.documentElement?.classList.contains('glass');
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
  try {
    const safe=''+utm;
    history.replaceState(history.state,'',location.pathname+(safe?'?'+safe:'')+location.hash);
    if(location.search !== (safe?'?'+safe:'')) throw new Error('URL cleanup');
    const stored=sessionStorage.getItem(STORAGE);
    if(stored?.startsWith('accepted:') && Number(stored.slice(9))<=Date.now()) sessionStorage.removeItem(STORAGE);
    else locked=!!stored;
  } catch {
    locked=true;
    message('Booking is unavailable in this browser. Contact support for help.',true);
  }
  // Times are in the visitor's own time zone, read from their device. A device that does not know where it is says UTC;
  // nobody books a call in UTC, so it is shown the studio's own time (Central) and can choose another.
  const deviceZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localZone=!deviceZone || /^(?:UTC|UCT|GMT|Universal|Zulu|Etc\/(?:UTC|UCT|GMT|Universal|Zulu|Greenwich|GMT[+-]?0))$/i.test(deviceZone) ? 'America/Chicago' : deviceZone;
  // "Central Time", "Eastern Time", "India Standard Time": the zone as people say it; the city where the browser has no such name.
  const zoneName=()=>{ try { const part=new Intl.DateTimeFormat(undefined,{timeZone:zone.value,timeZoneName:'longGeneric'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName'); if(part && !/^(?:GMT|UTC)/.test(part.value)) return part.value; } catch {} return zone.value.replaceAll('_',' '); };
  const zones=[...new Set(['UTC',localZone,'America/Chicago',...(Intl.supportedValuesOf?.('timeZone') || ['America/New_York','America/Los_Angeles','Europe/London','Asia/Kolkata'])])].sort();
  for(const name of zones) { const opt=document.createElement('option'); opt.value=name; opt.textContent=name.replaceAll('_',' '); zone.append(opt); }
  zone.value=localZone;
  { const mine=[...zone.options].find(o=>o.value===localZone), plain=zoneName(); if(mine && plain!==mine.textContent) mine.textContent=plain; }
  function format(start,options) { return new Intl.DateTimeFormat(undefined,{timeZone:zone.value,...options}).format(new Date(start)).replace(/\b(GMT|UTC)[+\u2212-]0\b/,'GMT'); }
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
    submit.textContent=busy?'Booking…':'Book my call';
    if(glass) paint();
  }
  // Glass: name the state for the styles, and say beside the button which time is chosen and what is still missing.
  function paint() {
    const state=locked?(status.dataset.error==='false' && status.textContent?'booked':'locked'):busy?'booking':!recovery.hidden?'error':slots.length?'ready':loadingTimes?'loading':'empty';
    if(form.dataset.state!==state) form.dataset.state=state;
    const missing=['name','email'].filter(id=>!validField(id));
    const todo=!busy && !!selected && (missing.length>0 || !validField('notes'));
    const next=busy?'':!todo?'30 minutes on Google Meet':missing.length>1?'Add your name and email':missing[0]==='name'?'Add your name':
      missing.length?($('email').value.trim()?'Enter a valid email':'Add your email'):'Check your note';
    const [day,time,hint]=$('chosen').querySelectorAll('span');
    const say=(el,text)=>{if(el.textContent!==text) el.textContent=text;};
    say(day,selected?format(selected,{weekday:'short',month:'short',day:'numeric'}):'Pick a time');
    say(time,selected?format(selected,{hour:'numeric',minute:'2-digit',timeZoneName:'short'}):'');
    say(hint,next);
    $('chosen').toggleAttribute('data-todo',todo);
    // On a phone the button comes up as a bar once a time is chosen: the styles look for "data-picked" on <html>.
    // It is settled after the script has finished what it is doing, so a refresh that redraws the times and then
    // puts the choice back never takes the bar away and brings it up again.
    queueMicrotask(()=>document.documentElement.toggleAttribute('data-picked',!!selected));
    form.dispatchEvent(new CustomEvent('studio:state',{detail:{state,selected,day:selectedDay,zone:zone.value,zoneName:zoneName()}}));
    // The last word, booked or not, is shown as a headline and what follows it. Same words, same order.
    if(locked && status.textContent && !status.firstElementChild) {
      const text=status.textContent, first=text.indexOf('. ')+1, last=state==='booked'?text.lastIndexOf('. ')+1:first;
      if(first) status.replaceChildren(...[text.slice(0,first),text.slice(first,last),text.slice(last)].filter(Boolean).map((part,i)=>Object.assign(document.createElement(i?'span':'b'),{textContent:part})));
    }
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
      radio(times,'slot',start,format(start,{hour:'numeric',minute:'2-digit'}),false,()=>{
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
    const response=await fetch(url,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'X-Studio-Request':'1',...options.headers},signal:AbortSignal.timeout(timeout)});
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
      calendarStatus.textContent=slots.length?'Times shown in your time zone: '+zoneName()+'.':'No available times in the next seven days. Contact support for help.';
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
    busy=true; ++generation; clearTimeout(refreshTimer); update(); message('Booking your call…');
    try {
      const {response,result}=await json('/api/studio/demo/bookings',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(request)},22000);
      if(response.ok && result?.state==='accepted' && typeof result.start==='string' && typeof result.end==='string' && ISO.test(result.start) && ISO.test(result.end) &&
        Date.parse(result.start)===Date.parse(request.start) && Date.parse(result.end)===Date.parse(request.start)+1800000 && result.timeZone===request.timeZone) {
        sessionStorage.setItem(STORAGE,'accepted:'+Date.parse(result.end));
        busy=false;locked=true;
        message('Your call is booked. '+label(result.start)+'. Check your email for your Google Meet invitation.',false,true);update();return;
      }
      if(['conflict','unavailable','invalid','limited','forbidden'].includes(result.state) && !response.ok) {
        sessionStorage.removeItem(STORAGE); busy=false; selected='';
        await load();
        message(result.state==='conflict'?'That time is no longer available. Choose another time; your answers are saved.':'We could not book your call. Check your details and choose an available time, or contact support.',true,true);update();return;
      }
      busy=false;uncertainty();
    } catch {busy=false;uncertainty();}
  });
  if(glass) {
    $('name').enterKeyHint='next'; $('email').enterKeyHint='go';
    submit.setAttribute('aria-describedby','chosen');
    // A dimmed button still answers a tap: like any form asked to send, it goes to whatever is missing.
    const guide=()=>{
      if(locked||busy||loadingTimes||!submit.disabled) return;
      if(!recovery.hidden) return retry.focus();
      if(!selected) {
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches) $('time-options').animate({opacity:[.4,1]},{duration:300,easing:'cubic-bezier(.23,1,.32,1)'});
        return (times.querySelector('input') || $('calendar')).focus();
      }
      const id=fields.find(id=>!validField(id));
      // Nothing is missing, so the times have gone stale: the form's own submit path reloads them and says so.
      if(!id) return form.requestSubmit?.();
      // An empty field is only asked for. One that is filled in wrongly is told why.
      if($(id).value.trim()) {$(id).dataset.touched='true'; validField(id,true);}
      $(id).focus();
    };
    $('cta').addEventListener('click',event=>{if(event.target!==submit) guide();});
    // The bar comes up over the bottom of a phone's screen: a time chosen down there is moved clear of it.
    times.addEventListener('change',event=>queueMicrotask(()=>event.target.parentElement?.scrollIntoView({block:'nearest',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})));
    // Whatever the keyboard lands on is brought wholly into view, clear of the bar. Browsers leave a control that is
    // half off the screen where it is. A chip or button taken by a pointer is left alone, so the press still lands on it.
    document.addEventListener('focusin',event=>{
      const el=event.target; let keyed=true;
      try {keyed=el.matches(':focus-visible');} catch {}
      if(keyed) (el.matches('.book input')?el.parentElement:el).scrollIntoView({block:'nearest'});
    });
    // The keyboard's own key moves on: from the name to the email, and from the email to whatever is missing.
    form.addEventListener('keydown',event=>{
      if(event.key!=='Enter' || event.isComposing) return;
      if(event.target===$('name')) {event.preventDefault(); $('email').focus();}
      else if(event.target===$('email') && submit.disabled) {event.preventDefault(); guide();}
    });
  }
  update();
  if(locked) {
    $('calendar-status').textContent='Online booking is locked. Contact support for help.';
    if(!status.textContent) uncertainty();
  } else load();
})();
