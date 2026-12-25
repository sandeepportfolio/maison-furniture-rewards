(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form=$('demo'), submit=$('submit'), zone=$('zone'), days=$('days'), times=$('times'), status=$('status');
  const calendarStatus=$('calendar-status'), recovery=$('times-recovery'), retry=$('retry-times');
  const fields=['first','last','email','phone','notes'];
  // The booking form of regentstudio.dev: the times, who it is, and one tap to book. The emails lead back here to move a
  // call (/book#move=...) or to cancel it (/book#cancel=...); the name of the booking stays behind the #, so it is never
  // written down on the way. Whatever is marked "glass" below only tells this page's design what the form is doing.
  const glass=!!document.documentElement?.classList.contains('glass');
  const utm=window.studioBookingUtmParams?.() || new URLSearchParams();
  const [,change='',uid='']=/^#(move|cancel)=([\w-]{8,80})$/.exec(location.hash) || [];
  const STORAGE='regent-studio-demo-attempt', UNSURE=15*60000, PHONE='(281) 307-1280';
  // What this visit already did, so that nobody books twice by going back. Where a browser keeps nothing, our server still knows.
  const memory={get(){try{return sessionStorage.getItem(STORAGE)||'';}catch{return '';}},set(value){try{sessionStorage.setItem(STORAGE,value);}catch{}},clear(){try{sessionStorage.removeItem(STORAGE);}catch{}}};
  const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
  let slots=[], selected='', selectedDay='', busy=false, locked=false, loadingTimes=false, generation=0, freshUntil=0;
  let refreshTimer, requestKey='', requestKeyExpiresAt=0, current='', done='';
  function message(text,error=false,focus=false) {
    status.textContent=text; status.dataset.error=String(error);
    // On a phone the bar with the button lies over the foot of the screen, so the words come to the middle, where they are read.
    if(focus) {status.focus({preventScroll:true}); requestAnimationFrame(()=>status.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'}));}
  }
  function uncertainty() {
    locked=true; selected=''; $('selection').textContent='';
    for(const input of times.querySelectorAll('input')) input.checked=false;
    message('Check your email for the invitation. The calendar did not answer us in time, so we cannot say yet if your call is booked. If nothing arrives in a few minutes, call or text us at '+PHONE+'.',true,true);
    update();
  }
  try {
    const safe=''+utm;
    history.replaceState(history.state,'',location.pathname+(safe?'?'+safe:'')+location.hash);
  } catch {}
  if(!change) {
    // "accepted:" and when the call ends, or "sent:" and when it was sent
    const [was,at]=memory.get().split(':');
    if(was==='accepted' && Number(at)>Date.now()) {locked=true; done=new Date(Number(at)-1800000).toISOString();}
    else if(was==='sent' && Number(at)>Date.now()-UNSURE) locked=true;
    else memory.clear();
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
  // The day stays with its month and the zone with its time when a narrow screen breaks the line.
  function label(start) { return format(start,{weekday:'long',month:'long',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).replace(/ (?=\d+\b(?!:))/,'\u00a0').replace(/ (?=[AP]M)/,'\u00a0').replace(/ (?=\S+$)/,'\u00a0'); }
  // An American number as people write it, or one from anywhere else with its country in front.
  function dialable(said) {
    const text=said.trim().replace(/^00/,'+'), digits=text.replace(/\D/g,'');
    if(!/^\+?[\d\s().\-/]{7,30}$/.test(text)) return false;
    if(text.startsWith('+') && !digits.startsWith('1')) return digits.length>=8 && digits.length<=15 && !digits.startsWith('0');
    return /^1?[2-9]\d{2}[2-9]\d{6}$/.test(digits);
  }
  function validField(id,show=false) {
    const el=$(id); let text='';
    if((id==='first' || id==='last') && (!el.value.trim() || /[<>\p{Cc}\p{Cf}]/u.test(el.value) || el.value.trim().length>50)) text='Enter your '+id+' name.';
    if(id==='phone' && !dialable(el.value)) text='Add the area code, or + and the country code.';
    if(id==='email' && (el.value.trim().length>254 || el.value.trim().split('@')[0].length>64 || !/^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/.test(el.value.trim()))) text='Enter a valid email address.';
    if(id==='notes' && (el.value.length>1000 || /[<>\p{Cc}\p{Cf}]/u.test(el.value.replace(/\n/g,'')))) text='Use up to 1,000 characters of plain text.';
    el.setCustomValidity(text);
    if(show || el.dataset.touched) { $(id+'-error').textContent=text; el.setAttribute('aria-invalid',String(!!text)); }
    return !text;
  }
  function update() {
    const valid=!!change || fields.map(id=>validField(id)).every(Boolean);
    submit.disabled=locked || busy || loadingTimes || !valid || !selected || Date.now() >= freshUntil || Date.now() >= requestKeyExpiresAt || !requestKey;
    $('dates').disabled=locked||busy||loadingTimes; $('time-options').disabled=locked||busy||loadingTimes; $('details').disabled=locked||busy; zone.disabled=locked||busy||loadingTimes;
    retry.disabled=locked||busy||loadingTimes;
    if(change==='cancel') submit.disabled=locked || busy || !current;
    submit.textContent=change==='move'?busy?'Moving…':'Move my call':change==='cancel'?busy?'Cancelling…':'Cancel my call':busy?'Booking…':'Book my call';
    if(glass) paint();
  }
  // Glass: name the state for the styles, and say beside the button which time is chosen and what is still missing.
  function paint() {
    const state=locked?(status.dataset.error==='false' && status.textContent?change==='cancel'?'cancelled':'booked':'locked'):busy?'booking':!recovery.hidden?'error':slots.length?'ready':loadingTimes?'loading':'empty';
    if(form.dataset.state!==state) form.dataset.state=state;
    const missing=change?[]:fields.filter(id=>!validField(id)), empty=missing.filter(id=>!$(id).value.trim());
    const todo=!busy && !!selected && missing.length>0;
    const next=busy?'':!todo?'30 minutes on Google Meet':empty.length>1?'Add your details':empty.length?'Add your '+{first:'first name',last:'last name',email:'email',phone:'phone number'}[empty[0]]:
      {first:'Check your first name',last:'Check your last name',email:'Check your email',phone:'Check your phone number',notes:'Check your note'}[missing[0]];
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
    form.said={state,selected,current:current||done,day:selectedDay,zone:zone.value,zoneName:zoneName()};
    form.dispatchEvent(new CustomEvent('studio:state',{detail:form.said}));
    // The last word, booked or not, is shown as a headline and what follows it. Same words, same order.
    if(locked && status.textContent && !status.firstElementChild) {
      const text=status.textContent, first=text.indexOf('. ')+1, last=state==='booked' || state==='cancelled'?text.lastIndexOf('. ')+1:first;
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
    const response=await fetch(url,{...options,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'X-Studio-Request':'1',...options.headers},signal:AbortSignal.timeout?.(timeout)});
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
      } else if(previous) message(change?'That time was just taken. Choose another one.':'That time was just taken. Choose another one; your answers are saved.',true);
      calendarStatus.textContent=slots.length?'Times shown in your time zone: '+zoneName()+'.':'No free times in the next seven days. Call or text us at '+PHONE+'.';
      recovery.hidden=true;
      refreshTimer=setTimeout(()=>load(true),60000);
    } catch {
      if(current!==generation || locked || busy) return;
      slots=[]; selected=''; freshUntil=0; requestKey=''; requestKeyExpiresAt=0; render();
      calendarStatus.textContent='The times did not load.';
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
  zone.addEventListener('change',()=>{if(current) message(standing()); if(change!=='cancel') load();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden && Date.now()>freshUntil && (!change || change==='move' && current)) load(true);});
  addEventListener('hashchange',()=>{if(/^#(?:move|cancel)=/.test(location.hash)) location.reload();});
  const post=(what,body,key='',timeout=30000)=>json('/api/studio/demo/'+what,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)},timeout);
  // Why it did not work, when it is sure that nothing happened.
  const why=state=>({conflict:'That time was just taken. Choose another one'+(change?'.':'; your answers are saved.'),already:'You already have a call booked with this email. The invitation in your inbox has a link to move or cancel it.',
    limited:'That was a lot of tries. Wait a minute, then try again.',invalid:'Something in the form is not right. Check your details and try again.'})[state] || 'We could not reach the calendar just now. Try again in a moment, or call us at '+PHONE+'.';
  form.addEventListener('submit',async event=>{
    event.preventDefault(); update();
    if(submit.disabled) {
      if(change!=='cancel' && !locked && !busy && selected && Date.now()>=freshUntil) {
        const wanted=selected; await load(true); if(selected===wanted && !submit.disabled) form.requestSubmit();
      }
      return;
    }
    if(change) return alter();
    const request={first:$('first').value.trim(),last:$('last').value.trim(),email:$('email').value.trim(),phone:$('phone').value.trim(),notes:$('notes').value.trim(),timeZone:zone.value,start:selected,attribution:Object.fromEntries(utm)};
    const key=requestKey, before=memory.get();
    // Remembered before it is sent: a reload or a lost answer must not book again by itself.
    memory.set('sent:'+Date.now());
    busy=true; ++generation; clearTimeout(refreshTimer); update(); message('Booking your call…');
    try {
      const {response,result}=await post('bookings',request,key);
      if(response.ok && result?.state==='accepted' && typeof result.start==='string' && typeof result.end==='string' && ISO.test(result.start) && ISO.test(result.end) && Date.parse(result.start)===Date.parse(request.start)) {
        memory.set('accepted:'+Date.parse(result.end));
        busy=false;locked=true; say('See you','soon.',LATER);
        message('Your call is booked. '+label(result.start)+'. Your invitation with the Google Meet link is on its way to your inbox.',false,true);update();form.dispatchEvent(new CustomEvent('studio:booked'));return;
      }
      if(!response.ok && ['conflict','already','expired','unavailable','invalid','limited','forbidden'].includes(result?.state)) {
        if(before) memory.set(before); else memory.clear();
        busy=false; if(result.state==='conflict') selected='';
        await load(result.state!=='conflict');
        // The page lay open for long. The times are fresh now, so it goes out again by itself, once.
        if(result.state==='expired' && selected===request.start && !event.again) {const again=new Event('submit',{cancelable:true}); again.again=true; form.dispatchEvent(again); return;}
        const wrong=result.state==='invalid' && fields.includes(result.field) && $(result.field);
        message(why(result.state),true,!wrong); update();
        if(wrong) {wrong.dataset.touched='true'; wrong.setAttribute('aria-invalid','true'); wrong.focus();}
        return;
      }
      busy=false;uncertainty();
    } catch {busy=false;uncertainty();}
  });
  // Moving a call, or cancelling it. Doing either twice does no harm, so an answer that got lost is simply asked for again.
  const LATER='We look forward to hearing your idea.', standing=()=>'Your call is on '+label(current)+'.';
  function over(text,error=false) {
    locked=true; current=error?'':current; $('others').hidden=true; $('again').hidden=false; message(text,error,true); update();
  }
  async function alter() {
    const start=selected; busy=true; ++generation; clearTimeout(refreshTimer); update(); message(change==='move'?'Moving your call…':'Cancelling your call…');
    let state='';
    for(let i=0;i<2 && !state;i++) try {state=(await post(change,change==='move'?{uid,start}:{uid},requestKey)).result?.state || '';} catch {}
    busy=false;
    if(state==='accepted') {memory.set('accepted:'+(Date.parse(start)+1800000)); current=start; locked=true; $('others').hidden=true; say('See you','soon.',LATER); message('Your call is moved. '+label(start)+'. The new invitation is on its way to your inbox.',false,true); update(); return;}
    if(state==='cancelled') {memory.clear(); say('Another time,','then.','Your idea can wait. We will be here.'); return over('Your call is cancelled. We let our team know. Pick another time whenever it suits you.');}
    if(state==='gone') return over('We could not find this call. It is over, or it was cancelled already.',true);
    if(change==='move') {if(state==='conflict') selected=''; await load(state!=='conflict');}
    message(state==='expired'?'The page was open for a while. The times are fresh now: tap Move my call once more.':why(state),true,true); update();
  }
  function say(one,two,lead) {const [a,b]=$('title').querySelectorAll('span'); a.textContent=one; b.textContent=two; $('lead').textContent=lead;}
  async function begin() {
    const words={move:['Move your','call.','Pick a new time. The invitation in your inbox changes with it.'],cancel:['Cancel your','call?','No hard feelings. You can also move it to a time that suits you better.']}[change];
    document.documentElement.dataset.change=change; document.title=words[0]+' '+words[1].replace('.','')+' | Regent Studio';
    say(...words);
    $('other').textContent=change==='move'?'Cancel it instead':'Move it instead'; $('other').href='#'+(change==='move'?'cancel':'move')+'='+uid; $('others').hidden=false;
    calendarStatus.textContent=''; message('Looking for your call…'); update();
    try {
      const {result}=await post('booking',{uid},'',15000);
      if(result?.state==='booked' && ISO.test(result.start)) {current=new Date(result.start).toISOString(); message(standing()); update(); if(change==='move') load(); return;}
      if(result?.state==='cancelled') return over('This call is cancelled. Pick another time whenever it suits you.',true);
      if(result?.state==='over') return over('This call is over. Pick a new time if you want to talk again.',true);
      if(result?.state==='gone') return over('We could not find this call. Open the link in your newest email from us, or book a new call.',true);
    } catch {}
    over('We could not reach the calendar just now. Try the link again in a moment, or call us at '+PHONE+'.',true);
  }
  if(glass) {
    const order=['first','last','email','phone']; for(const id of order) $(id).enterKeyHint=id==='phone'?'go':'next';
    submit.setAttribute('aria-describedby','chosen');
    // A dimmed button still answers a tap: like any form asked to send, it goes to whatever is missing.
    const guide=()=>{
      if(locked||busy||loadingTimes||!submit.disabled||change==='cancel') return;
      if(!recovery.hidden) return retry.focus();
      if(!selected) {
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches) $('time-options').animate({opacity:[.4,1]},{duration:300,easing:'cubic-bezier(.23,1,.32,1)'});
        return (times.querySelector('input') || $('calendar')).focus();
      }
      const id=!change && fields.find(id=>!validField(id));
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
    // The keyboard's own key moves on, field by field, and from the last one to whatever is missing.
    form.addEventListener('keydown',event=>{
      if(event.key!=='Enter' || event.isComposing) return;
      const at=order.indexOf(event.target.id);
      if(at>=0 && at<order.length-1) {event.preventDefault(); $(order[at+1]).focus();}
      else if(at>=0 && submit.disabled) {event.preventDefault(); guide();}
    });
  }
  update();
  if(change) begin();
  else if(done) {say('See you','soon.',LATER); message('Your call is booked. '+label(done)+'. Your invitation in the inbox has the Google Meet link, and links to move or cancel it.'); update();}
  else if(locked) {calendarStatus.textContent=''; uncertainty();}
  else load();
})();
