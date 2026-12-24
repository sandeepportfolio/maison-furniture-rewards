/* ── The message ──────────────────────────────────────────────────────────────────────────────────────────
 * Two short steps on one sheet: what you need, then where to reply. The draft is kept for this tab, so a
 * trip to the booking page and back loses nothing. It is sent to the same address, in the same shape, as the
 * form this one replaces. */
try {
  const form = $('#leadForm'), compose = $('#compose'), line = $('#sendLine'), done = $('#doneView');
  if (form && compose && done) {
    const step1 = $('#step1'), step2 = $('#step2'), msg = $('#msg'), name = $('#name'), email = $('#email'), phone = $('#phone');
    const quoted = $('#quoted'), replyLine = $('#replyLine'), alertBox = $('#formMsg'), sendBtn = $('#sendBtn'), phoneHint = $('#phoneHint');
    const services = $$('input[name="service"]', form), follows = $$('input[name="follow"]', form);
    const KEY = 'regent-studio-message', preview = root.hasAttribute('data-preview');
    let step = 1, sending = false, sent = false;

    const follow = () => follows.find(input => input.checked)?.value || 'Text';
    const digits = value => value.replace(/\D/g, '');
    const emailOk = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    const phoneOk = value => digits(value).length >= 10;
    /** A phone number the way people write one, when it is a plain ten-digit number. */
    const tidyPhone = value => { const d = digits(value).replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : value.trim(); };
    /** How we will answer, said back to the visitor before they send. */
    function replySentence(how, mail, number) {
      if (how === 'Email') return emailOk(mail) ? `We’ll reply by email at ${mail}.` : '';
      if (!phoneOk(number)) return '';
      return how === 'Text' ? `We’ll reply by text at ${tidyPhone(number)}.` : `We’ll call you at ${tidyPhone(number)}.`;
    }

    /* the draft */
    const keep = () => {
      if (sent) return;                // a message that has gone is not a draft any more
      try {
        sessionStorage.setItem(KEY, JSON.stringify({ message: msg.value, services: services.filter(box => box.checked).map(box => box.value), follow: follow(), name: name.value, email: email.value, phone: phone.value, step }));
      } catch { /* private mode: the form still works, it just forgets */ }
    };
    const forget = () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing kept */ } };
    try {
      const kept = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (kept && typeof kept === 'object') {
        msg.value = String(kept.message || '').slice(0, 4000);
        name.value = String(kept.name || ''); email.value = String(kept.email || ''); phone.value = String(kept.phone || '');
        services.forEach(box => { box.checked = Array.isArray(kept.services) && kept.services.includes(box.value); });
        follows.forEach(input => { input.checked = input.value === kept.follow; });
        if (!follows.some(input => input.checked)) follows[0].checked = true;
        if (kept.step === 2 && msg.value.trim()) step = 2;
      }
    } catch { /* an unreadable draft is no draft */ }

    /* errors: one sentence under the field, and the first one takes focus */
    function complain(field, text) {
      const input = $('input,textarea', field);
      let note = $('.err', field);
      if (!note) { note = document.createElement('p'); note.className = 'err'; note.id = field.id + 'Err'; field.appendChild(note); }
      note.textContent = text;
      field.classList.add('bad');
      input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', note.id);
      return input;
    }
    function settle(field) {
      const input = $('input,textarea', field);
      field.classList.remove('bad'); $('.err', field)?.remove();
      input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby');
    }
    $$('.field', form).forEach(field => $('input,textarea', field).addEventListener('input', () => { if (field.classList.contains('bad')) settle(field); alertBox.hidden = true; }));

    const sync = () => {
      const byEmail = follow() === 'Email';
      phoneHint.textContent = byEmail ? '(optional)' : '(so we can reach you)';
      phone.required = !byEmail;
      if (byEmail && $('#fPhone').classList.contains('bad')) settle($('#fPhone'));
      replyLine.textContent = replySentence(follow(), email.value.trim(), phone.value);
      quoted.textContent = '“' + msg.value.trim().replace(/\s+/g, ' ') + '”';
    };
    form.addEventListener('input', () => { sync(); keep(); });
    form.addEventListener('change', () => { sync(); keep(); });

    /* the two steps share one place, so the sheet keeps its height */
    const single = calm.matches;
    function show(which, focus) {
      step = which;
      if (!single) { step1.toggleAttribute('inert', which !== 1); step2.toggleAttribute('inert', which !== 2); }
      sync(); keep();
      focus?.focus({ preventScroll: single });
    }
    function next() {
      settle($('#fMsg'));
      if (!msg.value.trim()) { complain($('#fMsg'), 'Tell us a little about what you need.').focus(); return false; }
      show(2, single ? name : $('#step2Title'));
      return true;
    }
    $('#nextBtn').addEventListener('click', next);
    $('#editBtn').addEventListener('click', () => show(1, msg));
    $('#backBtn').addEventListener('click', () => show(1, $('#step1Title')));
    msg.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); next(); } });

    /* links around the page that already know what the visitor is after */
    const tick = value => { const box = services.find(input => input.value === value); if (box) { box.checked = true; keep(); } };
    $$('[data-service]').forEach(link => link.addEventListener('click', () => tick(link.dataset.service)));
    $('#dockMsg')?.addEventListener('click', () => {
      const about = { websites: 'website', apps: 'app', automation: 'automation' }[page.scene || page.chapter];
      if (about && !services.some(box => box.checked)) tick(about);
    });

    /* sending */
    const wait = ms => new Promise(resolve => setTimeout(resolve, calm.matches ? 0 : ms));
    async function thank(how, where) {
      const told = $('#doneText');
      told.textContent = how + ' ';
      const kept = document.createElement('span'); kept.style.whiteSpace = 'nowrap'; kept.textContent = where;
      told.append(kept, ' soon.' + (preview ? ' (This is a preview: nothing was sent.)' : ''));
      compose.style.minHeight = compose.offsetHeight + 'px';
      // The film's own gesture: the sheet turns over, and the other side is the answer.
      compose.classList.add('turning', 'edge');
      await wait(340);
      line?.classList.add('on');
      await wait(80);
      form.hidden = true; done.hidden = false;
      compose.classList.remove('turning');
      compose.classList.add('under');
      void compose.offsetWidth;
      compose.classList.add('landing');
      compose.classList.remove('edge', 'under');
      line?.classList.remove('on');
      const title = $('#doneTitle');
      title.focus({ preventScroll: true });
      await wait(620);
      compose.classList.remove('landing');
      // The answer may have landed above the bar or below the screen: bring it to where it can be read.
      const top = title.getBoundingClientRect().top, bottom = $('#doneText').getBoundingClientRect().bottom;
      if (top < ($('#bar')?.offsetHeight || 64) + 8 || bottom > innerHeight - 8) title.scrollIntoView({ block: 'center', behavior: calm.matches ? 'auto' : 'smooth' });
    }
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (sending) return;
      if (step === 1 && !single) { next(); return; }
      $$('.field', form).forEach(settle); alertBox.hidden = true;
      const how = follow(), text = msg.value.trim(), who = name.value.trim(), mail = email.value.trim(), number = phone.value.trim();
      const wrong = [];
      if (!text) wrong.push(complain($('#fMsg'), 'Tell us a little about what you need.'));
      if (!who) wrong.push(complain($('#fName'), 'Add your name.'));
      if (!emailOk(mail)) wrong.push(complain($('#fEmail'), mail ? 'That email doesn’t look right.' : 'Add your email.'));
      if (how !== 'Email' && !phoneOk(number)) wrong.push(complain($('#fPhone'), number ? 'That phone number looks too short.' : `Add a phone number so we can ${how === 'Text' ? 'text' : 'call'} you.`));
      if (wrong.length) { if (!single && wrong[0] === msg) show(1); wrong[0].focus(); return; }

      const chosen = services.filter(box => box.checked).map(box => box.dataset.label);
      const body = {
        name: who, email: mail, phone: number, property: '',
        subject: 'Regent Studio: ' + (chosen.length ? chosen.join(', ') : 'New project'),
        message: text + '\n\n—\nInterested in: ' + (chosen.join(', ') || 'Not specified') + '\nBest way to follow up: ' + how + (number ? '\nPhone: ' + number : '') + '\nSent from bookwithregent.com/studio',
      };
      sending = true; sendBtn.setAttribute('aria-disabled', 'true'); sendBtn.setAttribute('aria-busy', 'true'); sendBtn.textContent = 'Sending…';
      let status = 0;
      try {
        if (preview) await new Promise(resolve => setTimeout(resolve, 700));
        else {
          const response = await fetch('/api/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-studio-request': '1' }, body: JSON.stringify(body), signal: AbortSignal.timeout?.(20000) });
          status = response.status;
          const answer = await response.json().catch(() => ({}));
          if (!response.ok || answer.success !== true) throw new Error('not sent');
        }
        sent = true;
        forget();
      } catch {
        // Nothing leaves and nothing is cleared.
        const why = status === 429 ? 'That’s a few messages in a row. Give it a minute and try again, or text '
          : status === 413 ? 'That message is too long to send from here. Shorten it a little, or text '
          : 'That didn’t send. Your message is still here. Try again, or text ';
        alertBox.textContent = why;
        const sms = document.createElement('a');
        sms.href = 'sms:+12813071280'; sms.textContent = '(281) 307-1280';
        alertBox.append(sms, '.');
        alertBox.hidden = false;
        sendBtn.removeAttribute('aria-disabled'); sendBtn.removeAttribute('aria-busy'); sendBtn.textContent = 'Send to Regent Studio';
        sendBtn.focus();
      } finally { sending = false; }
      if (!sent) return;
      // Said only after the server has said so. If the turn itself fails, the words are still shown.
      try {
        await thank(how === 'Email' ? 'We’ll email you at' : how === 'Text' ? 'We’ll text you at' : 'We’ll call you at', how === 'Email' ? mail : tidyPhone(number));
      } catch {
        compose.classList.remove('turning', 'edge', 'under', 'landing');
        form.hidden = true; done.hidden = false;
      }
    });

    form.classList.toggle('one', single);
    if (single) { step1.removeAttribute('inert'); step2.removeAttribute('inert'); }
    $('#noForm')?.remove();          // the sentence that stands in for the form until it works
    form.hidden = false;
    show(step);
  }
} catch (error) {
  console.error('Regent Studio message form:', error);
}
