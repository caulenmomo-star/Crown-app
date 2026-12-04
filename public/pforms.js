/* Kingpin - fill-in profile forms. Make a link for someone (Dad, a brother…) to fill in their account, IMAP inbox, card and
   address on their own phone (fill.html). Their answers come back locked with this form's key, so only this Kingpin can
   open them; opening one makes the profile + store account, ready to export for Banana ACO (or any bot). */
'use strict';
const PF_HOME = 'https://crowntools.vercel.app/';
// where the form link lives and where answers come back: this Kingpin Online, or the public one from the computer app
const pfBase = () => /^https:/.test(location.origin) ? location.origin + location.pathname.replace(/[^/]*$/, '') : PF_HOME;
const pfB64u = b => { let s = ''; const a = new Uint8Array(b); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const pfB64d = s => { const t = atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(t, c => c.charCodeAt(0)); };
const pfLink = f => pfBase() + 'fill.html#' + new URLSearchParams({ i: f.id, k: f.pub, n: f.name || '', o: state.settings.pfFrom || '', s: f.store === 'custom' ? (f.storeName || '') : (f.store ? Parser.storeInfo(f.store).label : ''), r: pfBase() }).toString();

async function pfNewForm(o) {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const f = { id: Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(36).padStart(2, '0')).join('').slice(0, 16),
    name: o.name, catId: o.catId, store: o.store, storeName: o.storeName || '', pub: pfB64u(await crypto.subtle.exportKey('raw', kp.publicKey)),
    priv: await crypto.subtle.exportKey('jwk', kp.privateKey), createdAt: Date.now() };
  state.profileForms = state.profileForms || []; state.profileForms.unshift(f); save();
  return f;
}

/* ---------- the dialog: make a link, see the ones already sent, open one that came back ---------- */
function pfDlg() {
  if (!$('#dlgPForm')) {
    document.body.insertAdjacentHTML('beforeend', `<dialog id="dlgPForm" class="narrow"><div class="dhead">Fill-in profile form<button class="ghost sm x" data-close>✕</button></div><div class="dbody" id="pfBody"></div></dialog>`);
    $('#dlgPForm').querySelector('[data-close]').onclick = () => closeDlg('dlgPForm');
  }
  return $('#dlgPForm');
}
function pfRender(show) {
  const forms = state.profileForms || [];
  const cat = (state.categories.find(c => /banana/i.test(c.name)) || state.categories[0] || {}).id;
  $('#pfBody').innerHTML = `
    ${show ? `<div class="card" style="border-color:var(--selLine);background:var(--selBg);margin-bottom:14px">
      <b>Link for ${esc(show.name || 'them')} is ready</b>
      <div class="small muted" style="margin:4px 0 10px">Send it to them. They fill it in on their phone and send back the link it gives them — open that here (or just tap it) and the profile is made.</div>
      <div class="hstack" style="gap:8px;flex-wrap:wrap"><button class="primary sm" id="pfShare">Send link</button><button class="sm" id="pfCopy">Copy link</button></div></div>` : ''}
    <div class="fgrid">
      <div class="s2"><label>Who is it for?</label><input id="pfName" placeholder="e.g. Dad" maxlength="40" autocapitalize="words"></div>
      <div class="s1"><label>Account store</label><select id="pfStore">${storeOptions('walmart')}</select></div>
      <div class="s1"><label>Put the profile in</label><select id="pfCat">${catOptions(cat)}</select></div>
      <div class="s2"><label>Your name on the form</label><input id="pfFrom" placeholder="e.g. Caulen" maxlength="40" value="${esc(state.settings.pfFrom || '')}"></div>
    </div>
    <button class="primary" id="pfMake" style="width:100%;margin-top:4px">Make the link</button>
    <div class="small muted" style="margin-top:8px">The form asks for the same things as Banana ACO: account email, IMAP inbox, card, shipping and billing. Their answers are locked on their phone so only your Kingpin can open them.</div>
    <h4 style="margin:20px 0 6px">Got a filled-in form back?</h4>
    <div class="hstack" style="gap:8px"><input id="pfPaste" placeholder="Paste the link they sent" style="flex:1;min-width:0" autocomplete="off" autocapitalize="off" spellcheck="false"><button id="pfOpen">Open</button></div>
    ${forms.length ? `<h4 style="margin:20px 0 6px">Sent</h4><div class="list">${forms.slice(0, 12).map(f => `<div class="li" style="gap:10px">
      <div style="flex:1;min-width:0"><b>${esc(f.name || 'Untitled')}</b><div class="small muted ellipsis">${esc(f.store === 'custom' ? f.storeName : Parser.storeInfo(f.store).label)} · ${f.importedAt ? 'filled in ' + fmtDate(f.importedAt) : 'waiting · sent ' + fmtDate(f.createdAt)}</div></div>
      ${f.importedAt && profileById(f.profileId) ? `<button class="sm" data-pfprof="${f.id}">Profile</button>` : `<button class="sm" data-pfcopy="${f.id}">Copy link</button>`}
      <button class="sm ghost" data-pfdel="${f.id}" title="Forget this form">✕</button></div>`).join('')}</div>` : ''}`;
  const share = async f => { const url = pfLink(f); if (navigator.share) { try { await navigator.share({ title: 'Fill in your profile', text: `Fill this in for me${f.name ? ', ' + f.name : ''} — takes about 3 minutes:`, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; } } copyText(url, 'Link'); };
  if (show) { $('#pfShare').onclick = () => share(show); $('#pfCopy').onclick = () => copyText(pfLink(show), 'Link'); }
  $('#pfMake').onclick = async () => {
    const name = $('#pfName').value.trim(); if (!name) { $('#pfName').focus(); toast('Who is it for?'); return; }
    let store = $('#pfStore').value, storeName = '';
    if (store === 'custom') { storeName = (await askText('Which store?', '', { placeholder: 'e.g. Kith', ok: 'Use it' }) || '').trim(); if (!storeName) return; }
    state.settings.pfFrom = $('#pfFrom').value.trim();
    const f = await pfNewForm({ name, catId: $('#pfCat').value, store, storeName });
    pfRender(f);
  };
  $('#pfOpen').onclick = () => { const v = $('#pfPaste').value.trim(); if (v) pfImport(v); };
  $('#pfPaste').onkeydown = e => { if (e.key === 'Enter') $('#pfOpen').click(); };
  $('#pfBody').querySelectorAll('[data-pfcopy]').forEach(b => b.onclick = () => { const f = forms.find(x => x.id === b.dataset.pfcopy); if (f) share(f); });
  $('#pfBody').querySelectorAll('[data-pfprof]').forEach(b => b.onclick = () => { const f = forms.find(x => x.id === b.dataset.pfprof); closeDlg('dlgPForm'); if (f) pfDone(f, profileById(f.profileId)); });
  $('#pfBody').querySelectorAll('[data-pfdel]').forEach(b => b.onclick = async () => {
    const f = forms.find(x => x.id === b.dataset.pfdel); if (!f) return;
    if (!f.importedAt && !await ask(`Forget the form for ${f.name || 'them'}?\n\nIf they send it back later, Kingpin won't be able to open it.`)) return;
    state.profileForms = forms.filter(x => x !== f); save(); pfRender();
  });
}
function openPForms() { pfDlg(); pfRender(); openDlg('dlgPForm'); }

/* ---------- opening an answer ---------- */
async function pfUnlock(code) {
  const m = String(code || '').trim().match(/(?:#kpform=)?([a-z0-9]{8,32})\.([A-Za-z0-9_-]{100,})/i);
  if (!m) throw new Error('That isn’t a filled-in form link — ask them to send the link the form gave them.');
  const f = (state.profileForms || []).find(x => x.id === m[1]);
  if (!f) throw new Error('This answer is for a form made on another Kingpin (or one you forgot), so it can’t be opened here.');
  const all = pfB64d(m[2]), eph = all.slice(0, 65), iv = all.slice(65, 77), ct = all.slice(77);
  const priv = await crypto.subtle.importKey('jwk', f.priv, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveKey']);
  const pub = await crypto.subtle.importKey('raw', eph, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const key = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, priv, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  let pt;
  try { pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('kpform:' + f.id) }, key, ct); }
  catch (e) { throw new Error('This link was cut off or changed on the way — ask them to send it again.'); }
  return { f, a: JSON.parse(new TextDecoder().decode(pt)) };
}
const pfSplit = n => { const p = String(n || '').trim().split(/\s+/); return { first: p.length > 1 ? p.slice(0, -1).join(' ') : p[0] || '', last: p.length > 1 ? p[p.length - 1] : '' }; };
const pfImapText = i => i ? `IMAP inbox: ${i.host}:${i.port || 993} · ${i.email} · app password ${i.pass}` : '';

async function pfImport(code) {
  let r;
  try { r = await pfUnlock(code); } catch (e) { toast(e.message, { ms: 7000 }); return; }
  const { f, a } = r;
  let p = f.profileId && profileById(f.profileId);
  if (p && !await ask(`${f.name || 'This'}’s form was already opened.\n\nUpdate their profile with these answers?`, { ok: 'Update profile' })) return;
  snapshot('fill-in form');
  if (!p) { p = blankProfile(state.categories.some(c => c.id === f.catId) ? f.catId : state.categories[0].id); state.profiles.push(p); }
  const s = pfSplit(a.ship.name), b = a.bill ? pfSplit(a.bill.name) : s, imap = a.imap;
  const two = x => [x.a2, x.a3].filter(Boolean).join(' ');
  Object.assign(p, {
    name: p.name && f.profileId ? p.name : (f.name || s.first || 'Profile') + (f.store && f.store !== 'custom' ? ' ' + Parser.storeInfo(f.store).label : f.storeName ? ' ' + f.storeName : ''),
    email: a.acct.email, phone: a.ship.phone, emailPassword: imap && imap.email && imap.email.toLowerCase() === String(a.acct.email).toLowerCase() ? imap.pass : (p.emailPassword || ''),
    shipFirst: s.first, shipLast: s.last, shipAddr1: a.ship.a1, shipAddr2: two(a.ship), shipCity: a.ship.city, shipState: a.ship.state, shipZip: a.ship.zip, shipCountry: 'US',
    sameBilling: !!a.same,
    billFirst: a.bill ? b.first : '', billLast: a.bill ? b.last : '', billAddr1: a.bill ? a.bill.a1 : '', billAddr2: a.bill ? two(a.bill) : '', billCity: a.bill ? a.bill.city : '', billState: a.bill ? a.bill.state : '', billZip: a.bill ? a.bill.zip : '', billCountry: 'US',
    cardName: a.card.name, cardNumber: a.card.num, cardExpMonth: a.card.mm, cardExpYear: a.card.yyyy, cardCvv: a.card.cvv,
    notes: [String(p.notes || '').split('\n').filter(l => !/^IMAP inbox:/.test(l)).join('\n').trim(), pfImapText(imap)].filter(Boolean).join('\n'), updatedAt: Date.now(),
  });
  // the store account, linked to the profile (the login + the IMAP inbox it reads)
  state.accounts = state.accounts || [];
  const store = f.store || 'custom', email = String(a.acct.email || '').trim();
  if (email) {
    let acc = state.accounts.find(x => x.id === f.accountId) || state.accounts.find(x => x.store === store && (store !== 'custom' || x.storeName === f.storeName) && String(x.email).toLowerCase() === email.toLowerCase());
    if (!acc) { acc = newAccount({ store, storeName: f.storeName || '', email }); state.accounts.push(acc); }
    Object.assign(acc, { email, password: a.acct.password || acc.password || '', phone: a.ship.phone || acc.phone, profileId: p.id, updatedAt: Date.now(),
      imapHost: imap ? imap.host : '', imapPort: imap ? imap.port : '', imapEmail: imap ? imap.email : '', imapPass: imap ? imap.pass : '',
      notes: [String(acc.notes || '').split('\n').filter(l => !/^IMAP inbox:/.test(l)).join('\n').trim(), pfImapText(imap)].filter(Boolean).join('\n') });
    f.accountId = acc.id;
  }
  f.profileId = p.id; f.importedAt = Date.now();
  if (typeof autoLinkAll === 'function') autoLinkAll();
  save(); refresh(); if (isDlgOpen('dlgPForm')) closeDlg('dlgPForm');
  pfDone(f, p, a);
}
const isDlgOpen = id => !!($('#' + id) && $('#' + id).open);

// what came in, and the next step: straight to Banana ACO
function pfDone(f, p, a) {
  if (!p) return;
  const acc = (state.accounts || []).find(x => x.id === f.accountId);
  const imap = acc && acc.imapHost ? { host: acc.imapHost, port: acc.imapPort, email: acc.imapEmail, pass: acc.imapPass } : null;
  if (!$('#dlgPFDone')) document.body.insertAdjacentHTML('beforeend', `<dialog id="dlgPFDone" class="narrow"><div class="dhead"><span id="pfdT"></span><button class="ghost sm x" id="pfdX">✕</button></div><div class="dbody" id="pfdB"></div></dialog>`);
  $('#pfdT').textContent = f.name ? `${f.name}’s profile is in` : 'Their profile is in';
  const last4 = String(p.cardNumber || '').slice(-4);
  $('#pfdB').innerHTML = `
    <div class="list" style="margin-bottom:12px">
      <div class="li"><div style="flex:1;min-width:0"><b>${esc(p.name)}</b><div class="small muted ellipsis">${esc([p.shipFirst, p.shipLast].join(' '))} · ${esc(p.shipCity)}, ${esc(p.shipState)} · card •••• ${esc(last4)}</div></div></div>
      ${acc ? `<div class="li"><div style="flex:1;min-width:0"><b>${esc(accStoreLabel(acc))} account</b><div class="small muted ellipsis">${esc(acc.email)}${acc.password ? ' · password saved' : ''}</div></div></div>` : ''}
      ${imap ? `<div class="li"><div style="flex:1;min-width:0"><b>IMAP inbox</b><div class="small muted ellipsis">${esc(imap.host)} · ${esc(imap.port || 993)} · ${esc(imap.email)}</div></div><button class="sm" id="pfdImap">Copy</button></div>` : `<div class="li"><div class="small muted">No IMAP inbox yet — they chose to set it up later.</div></div>`}
    </div>
    <button class="primary" id="pfdBanana" style="width:100%">Export for Banana ACO</button>
    <div class="hstack" style="gap:8px;margin-top:8px"><button id="pfdOpen" style="flex:1">Open profile</button>${acc ? '<button id="pfdAcc" style="flex:1">Open account</button>' : ''}</div>
    <div class="small muted" style="margin-top:10px">Banana ACO’s profile sheet has no IMAP columns — paste the inbox (Copy) into Banana’s IMAP box when you add the account.</div>`;
  $('#pfdX').onclick = () => closeDlg('dlgPFDone');
  $('#pfdBanana').onclick = () => {
    const bot = BotFormats.byId.banana;
    download(`${String(p.name || 'profile').replace(/[^\w.-]+/g, '_')}${bot.ext}`, bot.write([p]), 'text/csv');
    toast(`Exported ${p.name} for Banana ACO`);
  };
  $('#pfdOpen').onclick = () => { closeDlg('dlgPFDone'); go('profiles'); setTimeout(() => { if (typeof openProfile === 'function') openProfile(p.id); }, 150); };
  if ($('#pfdAcc')) $('#pfdAcc').onclick = () => { closeDlg('dlgPFDone'); go('accounts'); setTimeout(() => { if (typeof openAccount === 'function') openAccount(acc.id); }, 150); };
  if ($('#pfdImap')) $('#pfdImap').onclick = () => copyText(`${imap.host}\n${imap.port || 993}\n${imap.email}\n${imap.pass}`, 'IMAP server, port, email and app password');
  openDlg('dlgPFDone');
}

// a reply link opened Kingpin (now or before unlocking)
function pfImportPending() { if (!KP_FORM_REPLY) return; const c = KP_FORM_REPLY; KP_FORM_REPLY = ''; setTimeout(() => pfImport(c), 300); }

// Profiles → Fill-in form
(() => { const b = document.getElementById('pformBtn'); if (b) b.onclick = openPForms; })();
