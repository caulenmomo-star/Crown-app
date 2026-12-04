/* Kingpin - a fill-in profile form to send to someone (a parent, a brother…). Everything the form needs comes from the part
   of the link after the #, which browsers never send to a server. What they type is locked on their phone with the sender's
   key (P-256 ECDH + AES-GCM) before it leaves the page, so only the sender's Kingpin can open it. Nothing is stored here. */
'use strict';
(function () {
  const root = document.getElementById('f');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const P = new URLSearchParams(location.hash.slice(1));
  const FORM = { id: P.get('i') || '', key: P.get('k') || '', who: (P.get('n') || '').slice(0, 40), from: (P.get('o') || '').slice(0, 40), store: (P.get('s') || '').slice(0, 30),
    reply: /^https:\/\/[a-z0-9.-]+(\/[^\s#]*)?$/i.test(P.get('r') || '') ? P.get('r') : 'https://crowntools.vercel.app/' };
  if (!/^[a-z0-9]{8,32}$/i.test(FORM.id) || !/^[A-Za-z0-9_-]{80,100}$/.test(FORM.key)) {
    root.innerHTML = '<div class="done"><div class="big">🔗</div><h1>This link is incomplete</h1><p class="lead">Ask for the link again — it may have been cut off when it was copied.</p></div>';
    return;
  }
  if (!(window.crypto && crypto.subtle)) {
    root.innerHTML = '<div class="done"><div class="big">⚠️</div><h1>Open this in Safari or Chrome</h1><p class="lead">This browser can’t lock your details safely. Copy the link into Safari (iPhone) or Chrome.</p></div>';
    return;
  }
  const sender = FORM.from || 'the person who sent you this';
  document.title = FORM.who ? `Profile for ${FORM.who}` : 'Fill in your profile';

  const STATES = [['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'], ['CO', 'Colorado'], ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'], ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'], ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'], ['MA', 'Massachusetts'], ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'], ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'], ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'], ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['PR', 'Puerto Rico'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'], ['SD', 'South Dakota'], ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'], ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming']];
  const IMAP = [
    ['gmail', 'Gmail / Google Workspace', 'imap.gmail.com', 'https://myaccount.google.com/apppasswords'],
    ['yahoo', 'Yahoo', 'imap.mail.yahoo.com', 'https://login.yahoo.com/myaccount/security/app-password'],
    ['outlook', 'Outlook / Hotmail', 'outlook.office365.com', 'https://account.live.com/proofs/AppPassword'],
    ['icloud', 'iCloud', 'imap.mail.me.com', 'https://account.apple.com/account/manage'],
    ['aol', 'AOL', 'imap.aol.com', 'https://login.aol.com/myaccount/security/app-password'],
    ['other', 'Other', '', '']];
  const yr = new Date().getFullYear();
  const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
  const field = (id, label, input, o = {}) => `<div class="f" id="w-${id}"><label for="${id}">${label}${o.opt ? ' <em>(optional)</em>' : ''}${o.extra || ''}</label>${input}${o.hint ? `<div class="hint">${o.hint}</div>` : ''}<div class="err" id="e-${id}"></div></div>`;
  const inp = (id, o = {}) => `<input id="${id}" ${o.type ? `type="${o.type}"` : 'type="text"'} ${o.mode ? `inputmode="${o.mode}"` : ''} autocomplete="${o.ac || 'off'}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.max ? `maxlength="${o.max}"` : ''} autocapitalize="${o.cap || 'off'}" spellcheck="false" ${o.cls ? `class="${o.cls}"` : ''}>`;
  const pw = (id, ac) => `<div class="pw">${inp(id, { type: 'password', ac: ac || 'off' })}<button type="button" data-show="${id}">Show</button></div>`;
  const stateSel = id => `<select id="${id}" autocomplete="address-level1">${opt('', 'Select a state')}${STATES.map(s => opt(s[0], s[1])).join('')}</select>`;
  const addr = (p, name) => `
    ${field(p + 'Name', 'Full name', inp(p + 'Name', { ac: name ? 'name' : 'off', cap: 'words' }))}
    ${p === 'ship' ? field('phone', 'Phone', inp('phone', { type: 'tel', mode: 'numeric', ac: 'tel-national', ph: '10 digits, e.g. 2125551234', max: 16 })) : ''}
    ${field(p + 'A1', 'Address', inp(p + 'A1', { ac: p === 'ship' ? 'address-line1' : 'off', cap: 'words' }))}
    ${field(p + 'A2', 'Address line 2', inp(p + 'A2', { ac: p === 'ship' ? 'address-line2' : 'off', cap: 'words' }), { opt: 1 })}
    ${field(p + 'A3', 'Address line 3', inp(p + 'A3', { cap: 'words' }), { opt: 1 })}
    <div class="row">${field(p + 'Zip', 'ZIP code', inp(p + 'Zip', { mode: 'numeric', ac: p === 'ship' ? 'postal-code' : 'off', max: 10 }))}${field(p + 'City', 'City', inp(p + 'City', { ac: p === 'ship' ? 'address-level2' : 'off', cap: 'words' }))}</div>
    <div class="row">${field(p + 'State', 'State', stateSel(p + 'State'))}${field(p + 'Country', 'Country', `<select id="${p}Country">${opt('US', 'United States', 1)}</select>`)}</div>`;

  root.innerHTML = `
  <div class="brand"><span class="k">K</span><b>Kingpin</b></div>
  <h1>${FORM.who ? `${esc(FORM.who)}, fill in your profile` : 'Fill in your profile'}</h1>
  <p class="lead">${esc(sender[0].toUpperCase() + sender.slice(1))} asked for these details${FORM.store ? ` for your ${esc(FORM.store)} account` : ''}. It takes about 3 minutes.</p>
  <div class="lock"><i>🔒</i><div>What you type is locked on this phone before it’s sent, so only ${esc(sender)}’s Kingpin can open it. Nothing is saved on this page.</div></div>

  <section><h2>Account</h2><p class="sub">The email${FORM.store ? ` for your ${esc(FORM.store)} account` : ' the store account is under'}.</p>
    ${field('acEmail', 'Account email', inp('acEmail', { type: 'email', mode: 'email', ac: 'email', ph: 'you@example.com' }))}
    ${field('acPass', 'Account password', pw('acPass', 'off'), { opt: 1, hint: 'Only if you want the account signed in for you.' })}
  </section>

  <section><h2>IMAP inbox</h2><p class="sub">The inbox the account’s emails go to, so codes and order emails can be read there. If the account email is a Gmail, Yahoo, AOL or iCloud address, it’s usually that same inbox.</p>
    <div class="row">${field('imHost', 'IMAP server', `<select id="imHost">${IMAP.map((s, i) => opt(s[0], s[1], i === 0)).join('')}</select>`)}${field('imPort', 'IMAP port', inp('imPort', { mode: 'numeric', max: 5 }), { hint: '993 for every server in the list.' })}</div>
    <div id="imOtherW" hidden>${field('imOther', 'Server name', inp('imOther', { ph: 'imap.example.com' }))}</div>
    ${field('imEmail', 'IMAP email', inp('imEmail', { type: 'email', mode: 'email', ph: 'Same as the account email?' }), { hint: '<a href="#" id="imSame" class="help" style="display:inline;margin:0">Use the account email</a>' })}
    ${field('imPass', 'IMAP app password', pw('imPass', 'off'), { hint: 'An app password made for this inbox — not its normal password.' })}
    <a class="help" id="imHelp" href="#" target="_blank" rel="noopener">How to make an app password for this inbox ↗</a>
    <label class="tog"><input type="checkbox" id="imSkip"><span class="sw"></span><span>I’ll set up the inbox later</span></label>
  </section>

  <section><h2>Card</h2>
    ${field('cdName', 'Name on card', inp('cdName', { ac: 'cc-name', cap: 'words' }))}
    ${field('cdNum', 'Card number', inp('cdNum', { mode: 'numeric', ac: 'cc-number', ph: '1234 5678 9012 3456', max: 23, cls: 'mono' }), { extra: '<span class="card-brand" id="cdBrand"></span>' })}
    <div class="row">${field('cdMm', 'Exp. month', `<select id="cdMm" autocomplete="cc-exp-month">${opt('', 'MM')}${Array.from({ length: 12 }, (_, i) => opt(String(i + 1).padStart(2, '0'), String(i + 1).padStart(2, '0'))).join('')}</select>`)}${field('cdYy', 'Exp. year', `<select id="cdYy" autocomplete="cc-exp-year">${opt('', 'YYYY')}${Array.from({ length: 13 }, (_, i) => opt(String(yr + i), String(yr + i))).join('')}</select>`)}</div>
    <div class="row">${field('cdCvv', 'CVV', inp('cdCvv', { mode: 'numeric', ac: 'cc-csc', ph: '123', max: 4, cls: 'mono' }))}<div></div></div>
  </section>

  <section><h2>Shipping</h2>${addr('ship', true)}</section>

  <section><h2>Billing</h2>
    <label class="tog"><input type="checkbox" id="same" checked><span class="sw"></span><span>Billing address is the same as shipping</span></label>
    <div id="billW" hidden>${addr('bill')}</div>
  </section>

  <div class="bar"><div class="in"><p class="msg" id="msg"></p><button class="btn" id="go" type="button">Lock &amp; send</button></div></div>`;

  const $ = id => document.getElementById(id);
  const val = id => ($(id) && $(id).value || '').trim();
  $('imPort').value = '993';
  const imap = () => IMAP.find(s => s[0] === $('imHost').value) || IMAP[0];
  const syncImap = () => { const s = imap(); $('imOtherW').hidden = s[0] !== 'other'; $('imHelp').style.display = s[3] ? '' : 'none'; if (s[3]) $('imHelp').href = s[3]; };
  $('imHost').onchange = syncImap; syncImap();
  $('imSame').onclick = e => { e.preventDefault(); $('imEmail').value = val('acEmail'); check('imEmail'); };
  $('acEmail').addEventListener('change', () => { if (!val('imEmail') && /@(gmail|googlemail|yahoo|aol|icloud|me|mac|outlook|hotmail|live)\./i.test(val('acEmail'))) $('imEmail').value = val('acEmail');
    const d = (val('acEmail').split('@')[1] || '').toLowerCase(); const g = /gmail|googlemail/.test(d) ? 'gmail' : /yahoo/.test(d) ? 'yahoo' : /outlook|hotmail|live|msn/.test(d) ? 'outlook' : /icloud|me\.com|mac\.com/.test(d) ? 'icloud' : /aol/.test(d) ? 'aol' : '';
    if (g) { $('imHost').value = g; syncImap(); } });
  $('imSkip').onchange = () => ['imHost', 'imPort', 'imOther', 'imEmail', 'imPass'].forEach(id => { $('w-' + id).style.opacity = $('imSkip').checked ? .45 : 1; $('w-' + id).classList.remove('bad'); });
  $('same').onchange = () => { $('billW').hidden = $('same').checked; };
  document.querySelectorAll('[data-show]').forEach(b => b.onclick = () => { const i = $(b.dataset.show); i.type = i.type === 'password' ? 'text' : 'password'; b.textContent = i.type === 'password' ? 'Show' : 'Hide'; });

  // card number: groups of 4 (4-6-5 for Amex), brand, Luhn
  const digits = s => String(s || '').replace(/\D/g, '');
  const brand = n => /^4/.test(n) ? 'Visa' : /^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(n) ? 'Mastercard' : /^3[47]/.test(n) ? 'Amex' : /^(6011|65|64[4-9])/.test(n) ? 'Discover' : '';
  const luhn = n => { let s = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = +n[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } s += d; alt = !alt; } return s % 10 === 0; };
  $('cdNum').addEventListener('input', () => {
    const n = digits($('cdNum').value).slice(0, 19), b = brand(n);
    $('cdNum').value = b === 'Amex' ? [n.slice(0, 4), n.slice(4, 10), n.slice(10, 15)].filter(Boolean).join(' ') : n.replace(/(\d{4})(?=\d)/g, '$1 ');
    $('cdBrand').textContent = b;
  });
  $('cdCvv').addEventListener('input', () => { $('cdCvv').value = digits($('cdCvv').value).slice(0, 4); });
  $('phone').addEventListener('input', () => { $('phone').value = $('phone').value.replace(/[^\d()+\-. ]/g, ''); });

  const RULES = {
    acEmail: v => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v) || 'Enter the account’s email address.',
    imEmail: v => $('imSkip').checked || /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(v) || 'Enter the inbox’s email address (or tick “set up later”).',
    imPass: v => $('imSkip').checked || v.replace(/\s/g, '').length >= 8 || 'Paste the app password (or tick “set up later”).',
    imOther: v => $('imSkip').checked || imap()[0] !== 'other' || /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(v) || 'Type the IMAP server, e.g. imap.example.com.',
    imPort: v => $('imSkip').checked || (/^\d{2,5}$/.test(v)) || 'Use 993.',
    cdName: v => v.length >= 3 || 'Enter the name exactly as it’s printed on the card.',
    cdNum: v => { const n = digits(v); return (n.length >= 13 && n.length <= 19 && luhn(n)) || (n.length ? 'That card number doesn’t look right — check the digits.' : 'Enter the card number.'); },
    cdMm: v => !!v || 'Pick the month.',
    cdYy: v => { if (!v) return 'Pick the year.'; const m = +val('cdMm'); return !m || +v > yr || m >= new Date().getMonth() + 1 || 'This card has expired.'; },
    cdCvv: v => { const n = digits(v), amex = brand(digits(val('cdNum'))) === 'Amex'; return n.length === (amex ? 4 : 3) || `Enter the ${amex ? '4' : '3'}-digit code on the ${amex ? 'front' : 'back'}.`; },
    shipName: v => /\S+\s+\S+/.test(v) || 'Enter first and last name.',
    phone: v => { let n = digits(v); if (n.length === 11 && n[0] === '1') n = n.slice(1); return n.length === 10 || 'Enter a 10-digit phone number.'; },
    shipA1: v => v.length >= 4 || 'Enter the street address.',
    shipZip: v => /^\d{5}(-?\d{4})?$/.test(v) || 'Enter a 5-digit ZIP code.',
    shipCity: v => v.length >= 2 || 'Enter the city.',
    shipState: v => !!v || 'Pick the state.',
    billName: v => $('same').checked || /\S+\s+\S+/.test(v) || 'Enter first and last name.',
    billA1: v => $('same').checked || v.length >= 4 || 'Enter the street address.',
    billZip: v => $('same').checked || /^\d{5}(-?\d{4})?$/.test(v) || 'Enter a 5-digit ZIP code.',
    billCity: v => $('same').checked || v.length >= 2 || 'Enter the city.',
    billState: v => $('same').checked || !!v || 'Pick the state.',
  };
  function check(id) {
    const r = RULES[id](val(id)), w = $('w-' + id), bad = r !== true;
    w.classList.toggle('bad', bad); $('e-' + id).textContent = bad ? r : '';
    return !bad;
  }
  root.addEventListener('input', () => { if (!document.querySelector('.f.bad')) $('msg').style.display = 'none'; });
  Object.keys(RULES).forEach(id => { const el = $(id); el.addEventListener('blur', () => { if (val(id)) check(id); }); el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => { if ($('w-' + id).classList.contains('bad')) check(id); }); });

  // ---- lock: a one-time key pair here + the sender's public key → AES key; only the sender's private key can undo it
  const b64u = b => { let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const b64d = s => { const t = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(t, c => c.charCodeAt(0)); };
  async function lock(obj) {
    const pub = await crypto.subtle.importKey('raw', b64d(FORM.key), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('kpform:' + FORM.id) }, key, new TextEncoder().encode(JSON.stringify(obj))));
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey));
    const all = new Uint8Array(raw.length + iv.length + ct.length); all.set(raw, 0); all.set(iv, raw.length); all.set(ct, raw.length + iv.length);
    return FORM.id + '.' + b64u(all);
  }
  const addrOf = p => ({ name: val(p + 'Name'), a1: val(p + 'A1'), a2: val(p + 'A2'), a3: val(p + 'A3'), zip: val(p + 'Zip'), city: val(p + 'City'), state: val(p + 'State'), country: 'US' });

  $('go').onclick = async () => {
    const bad = Object.keys(RULES).filter(id => !check(id));
    if (bad.length) {
      $('msg').style.display = 'block'; $('msg').textContent = bad.length === 1 ? 'One thing needs fixing — it’s marked in red.' : `${bad.length} things need fixing — they’re marked in red.`;
      $('w-' + bad[0]).scrollIntoView({ behavior: 'smooth', block: 'center' }); return;
    }
    $('msg').style.display = 'none'; $('go').disabled = true; $('go').textContent = 'Locking…';
    let ph = digits(val('phone')); if (ph.length === 11) ph = ph.slice(1);
    const s = imap(), skip = $('imSkip').checked;
    const ans = { v: 1, i: FORM.id, t: Date.now(), who: FORM.who,
      acct: { email: val('acEmail'), password: $('acPass').value },
      imap: skip ? null : { host: s[0] === 'other' ? val('imOther') : s[2], port: +val('imPort') || 993, email: val('imEmail'), pass: $('imPass').value.replace(/\s/g, ''), provider: s[1] },
      card: { name: val('cdName'), num: digits(val('cdNum')), mm: val('cdMm'), yyyy: val('cdYy'), cvv: digits(val('cdCvv')), brand: brand(digits(val('cdNum'))) },
      ship: Object.assign(addrOf('ship'), { phone: ph }), same: $('same').checked, bill: $('same').checked ? null : addrOf('bill') };
    let code;
    try { code = await lock(ans); } catch (e) { $('go').disabled = false; $('go').textContent = 'Lock & send'; $('msg').style.display = 'block'; $('msg').textContent = 'Couldn’t lock your details on this browser. Try Safari or Chrome.'; return; }
    const url = FORM.reply.replace(/#.*$/, '') + '#kpform=' + code;
    // the form is gone from the page once it's locked — nothing to leave behind
    root.innerHTML = `<div class="done"><div class="big">🔒</div><h1>Locked and ready</h1>
      <p class="lead">Now send it back to ${esc(sender)}. Only their Kingpin can open it.</p>
      <button class="btn" id="share" type="button">Send it back</button>
      <button class="btn ghost" id="copy" type="button">Copy the link</button>
      <p class="small">Send it however you like — a text is fine. You can close this page after.</p></div>`;
    window.scrollTo(0, 0);
    const copy = async () => { try { await navigator.clipboard.writeText(url); $('copy').textContent = 'Copied ✓'; } catch (e) { prompt('Copy this link:', url); } };
    $('copy').onclick = copy;
    $('share').onclick = async () => {
      if (navigator.share) { try { await navigator.share({ title: 'My profile', text: `My profile${FORM.who ? ' (' + FORM.who + ')' : ''} for Kingpin:`, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      copy();
    };
  };
})();
