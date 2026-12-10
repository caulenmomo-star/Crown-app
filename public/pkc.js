/* Kingpin - PKC (its own page, next to Raffles). Two separate lists:
   • Subscribed: what Pokémon Center's own emails say about each address — the account was made ("Welcome to your Pokémon
     Center account.") and it's on the newsletter ("Welcome to the Pokémon Center" opt-in, or newsletters arriving).
     Only real emails count here — never your profiles or saved logins.
   • PKC profiles: the profiles you made for Pokémon Center (a PKC / Pokémon category or name), each with what its email shows.
   Kingpin reads the sender and subject of every email in each inbox (once — then only new ones), not just recent mail.
   Hide My Email rewrites the sender (pokemon_at_em_pokemon_com_…@icloud.com), so that form is searched for and decoded too. */
'use strict';
const PKC = { tab: 'mail', f: 'all', pf: 'all', q: '', busy: false, prog: '', errs: [] };
const pkcList = () => (state.pkcAccts = state.pkcAccts || []);
const PKC_RX = {
  acct: /welcome to your pok[eé]mon center account|your pok[eé]mon center account (is|has been) (created|active)|thank you for creating an account/i,
  optin: /^welcome to (the )?pok[eé]mon center\b(?! account)|thank(s| you) for (opting in|subscribing|signing up)|you.?re (now )?subscribed|subscription confirmed/i,
  unsub: /unsubscribed|you.?ve been removed|subscription (has been )?(cancel|remov|end)/i,
  order: /thank you for shopping at pokemoncenter|order confirmation/i,
};
// the real sender, Hide My Email undone
const pkcReal = f => (typeof mbReal === 'function' ? mbReal(f) : String(f || '').toLowerCase());
const pkcIsPkc = (real, raw, name) => /@([a-z0-9-]+\.)*pokemon(center)?\.com$/.test(real) || (/pokemon(center)?[._]com/i.test(raw) && /@(icloud|me|mac)\.com$|privaterelay/i.test(raw)) || (/^pok[eé]mon center$/i.test(String(name || '').trim()) && !/narvar|reddit|turnto/i.test(raw));
const PKC_FW = /^(\s*(fw|fwd|tr|wg|rv)\s*:\s*)+/i;
// one header row from /api/imap/headers → the address it was sent to.
// Forwarded mail: Outlook's forwarding keeps Pokémon Center as the sender and the Outlook address in To (read as usual);
// an Outlook rule that forwards ("FW: …") sends it from the Outlook address itself — that address is the account.
// Those whose subject alone can't tell go in fwq, and their text is checked after (see pkcFwBodies).
function pkcRow(r, inbox, fwq, user) {
  const [uidv, ts, fname, from, to0, subj0, , , list] = r;
  const real = pkcReal(from);
  let to = to0, subj = subj0 || '';
  if (!pkcIsPkc(real, from, fname)) {
    if (!PKC_FW.test(subj)) return false;
    const inner = subj.replace(PKC_FW, ''), fwd = String(real || '').toLowerCase();
    if (!fwd || fwd === String(user || '').toLowerCase()) { if (fwq && !/order|ship|deliver|track/i.test(inner)) fwq.push({ r, inbox }); return false; }   // you forwarded it yourself: the text says to whom
    if (PKC_RX.acct.test(inner) || PKC_RX.optin.test(inner)) { to = fwd; subj = inner; return pkcPut(uidv, ts, real, to, subj, false, inbox); }
    // clearly another store's email (Target, Walmart, an order #…): no need to open it
    const st = typeof Parser !== 'undefined' ? Parser.detectStore('', inner, '') : 'other';
    if (st !== 'other' && st !== 'pokemoncenter') return false;
    if (fwq) fwq.push({ r, inbox });
    return false;
  }
  if (!to) return false;
  return pkcPut(uidv, ts, real, to, subj, list, inbox);
}
let PKC_IDX = null;   // email → entry, while a check runs
function pkcPut(uidv, ts, real, to, s, list, inbox) {
  const em = String(to).toLowerCase(), L = pkcList();
  let x = PKC_IDX ? PKC_IDX.get(em) : L.find(y => y.id === em);
  if (!x) { x = { id: em, email: em, news: 0, orders: 0, inbox: inbox || '' }; L.push(x); PKC_IDX && PKC_IDX.set(em, x); }
  s = s || '';
  const mark = (k, t) => { if (!x[k] || t > x[k]) x[k] = t; };
  if (PKC_RX.acct.test(s)) mark('acct', ts);
  else if (PKC_RX.unsub.test(s)) mark('unsub', ts);
  else if (PKC_RX.optin.test(s)) mark('optin', ts);
  else if (PKC_RX.order.test(s)) { x.orders++; mark('lastOrder', ts); }
  else if (/^info@/.test(real)) { }   // shipping updates, password resets…
  else if (/^pokemon@/.test(real) || (list && /pokemon/.test(real))) { x.news++; mark('lastNews', ts); }   // a newsletter came = it's on the list
  x.inbox = x.inbox || inbox || ''; x.updatedAt = Date.now();
  return true;
}
const pkcNews = x => { const on = Math.max(x.optin || 0, x.lastNews || 0); return !!on && on > (x.unsub || 0); };
// lookups, rebuilt once per page draw (not once per row)
let PKC_MAP = null;
function pkcMaps() {
  const mail = new Map(), prof = new Map(), cat = new Map();
  for (const x of pkcList()) mail.set(normEmail(x.email), x);
  const isP = p => { const c = p.categoryId || ''; if (!cat.has(c)) cat.set(c, PKC_NAME.test(catName(c))); return cat.get(c) || PKC_NAME.test(p.name || ''); };
  const list = state.profiles.filter(isP);
  for (const p of list) if (p.email) { const k = normEmail(p.email); if (!prof.has(k)) prof.set(k, []); prof.get(k).push(p); }
  return (PKC_MAP = { mail, prof, list });
}
const pkcMail = em => em ? (PKC_MAP || pkcMaps()).mail.get(normEmail(em)) || null : null;
// a profile made for Pokémon Center: its category or its name says PKC / Pokémon
const PKC_NAME = /\bpkc\b|pok[eé]mon|pokemoncenter/i;
const pkcIsProfile = p => PKC_NAME.test(catName(p.categoryId)) || PKC_NAME.test(p.name || '');
const pkcProfiles = () => (PKC_MAP || pkcMaps()).list;
const pkcProfilesFor = em => (PKC_MAP || pkcMaps()).prof.get(normEmail(em)) || [];

// "FW: …" emails: the forwarded text starts with the original From / Sent / To / Subject lines
function pkcFwInfo(m) {
  const t = String(m.text || '').slice(0, 20000) || String(m.html || '').replace(/<br\s*\/?>|<\/(p|div|tr)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').slice(0, 20000);
  const fm = t.match(/(?:^|\n)[\s>*]*(?:From|Von|De|Da)\s*:\s*\**([^\n]*)/i);
  if (!fm) return null;
  const fromLine = fm[1], addr = (fromLine.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0].toLowerCase();
  const real = pkcReal(addr);
  if (!pkcIsPkc(real, addr, fromLine.replace(/<.*$/, '').replace(/["*]/g, '').trim())) return null;
  const after = t.slice(fm.index, fm.index + 1500);
  const tm = after.match(/\n[\s>*]*(?:To|An|À|A)\s*:\s*\**([^\n]*)/i), sm = after.match(/\n[\s>*]*(?:Subject|Betreff|Objet|Oggetto)\s*:\s*\**([^\n]*)/i);
  const to = tm && (tm[1].match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/) || [''])[0].toLowerCase();
  return { real, to, subj: sm ? sm[1].replace(/\*+/g, '').trim() : '' };
}
async function pkcFwBodies(a, q, nm) {
  let found = 0; q = q.sort((x, y) => y.r[0] - x.r[0]).slice(0, 400);
  for (let i = 0; i < q.length; i += 40) {
    PKC.prog = `${nm}: checking forwarded emails ${Math.min(i + 40, q.length)} of ${q.length}`; pkcRepaint();
    const part = q.slice(i, i + 40);
    let res; try { res = await api('/api/imap/bodies', { account: accPayload(a), uids: part.map(x => x.r[0]), maxBytes: 30000 }); } catch (_) { continue; }
    for (const m of res.messages || []) {
      const it = part.find(x => x.r[0] === m.uid); if (!it) continue;
      const f = pkcFwInfo(m); if (!f) continue;
      const [uidv, ts, , from] = it.r;
      const to = f.to || pkcReal(from);
      if (to && to !== String(a.user || '').toLowerCase() && pkcPut(uidv, ts, f.real, to, f.subj || String(it.r[5] || '').replace(PKC_FW, ''), false, it.inbox)) found++;
    }
  }
  return found;
}
async function pkcScan(manual) {
  if (!state.settings.pkcV4) { state.pkcAccts = []; state.settings.pkcScanned = 0; state.settings.pkcV4 = 1; for (const a of state.imapAccounts || []) a.pkcUid = 0; }   // the first version missed Hide My Email mail: read everything again
  if (PKC.busy) return; const accs = (state.imapAccounts || []).filter(a => a.enabled !== false && a.host && a.user);
  if (!accs.length) { if (manual) toast('Connect an inbox in Settings → Email first'); return; }
  PKC.busy = true; PKC.prog = 'Searching your inboxes…'; PKC.errs = []; pkcRepaint(true);
  PKC_IDX = new Map(pkcList().map(x => [x.id, x]));
  let found = 0;
  try {
    for (const a of accs) {
      const nm = a.label || a.user;
      try {
        PKC.prog = `${nm}: listing emails…`; pkcRepaint();
        // every email's sender + subject (not a server search: Hide My Email rewrites senders, and servers search them differently)
        const fresh = !a.pkcUid || (a.pkcV || 0) < 4;
        let r = await api('/api/imap/uids', fresh ? { account: accPayload(a) } : { account: accPayload(a), after: a.pkcUid });
        if (a.pkcUv !== r.uidValidity || (a.pkcV || 0) < 4) {
          a.pkcUv = r.uidValidity; a.pkcUid = 0; a.pkcV = 4;
          if (!fresh) r = await api('/api/imap/uids', { account: accPayload(a) });   // the inbox was rebuilt: read it all once
        }
        let need = r.uids.filter(u => u > (a.pkcUid || 0)); const fwq = [];
        // already loaded on the Emails page: use those, fetch only the rest
        const c = typeof mbCacheGet === 'function' ? await mbCacheGet(a.id + '|' + (a.folder || 'INBOX')) : null;
        if (c && Array.isArray(c.rows) && String(c.validity || '') === String(r.uidValidity || '')) {
          const want = new Set(need);
          for (const row of c.rows) if (want.has(row[0])) { want.delete(row[0]); if (pkcRow(row, nm, fwq, a.user)) found++; }
          need = [...want];
        }
        need.sort((p, q) => q - p);   // newest first
        for (let i = 0; i < need.length; i += 1000) {
          PKC.prog = `${nm}: reading ${Math.min(i + 1000, need.length).toLocaleString()} of ${need.length.toLocaleString()} emails`; pkcRepaint();
          const h = await api('/api/imap/headers', { account: accPayload(a), uids: need.slice(i, i + 1000) });
          for (const row of h.rows) if (pkcRow(row, nm, fwq, a.user)) found++;
          await new Promise(r => setTimeout(r, 0));   // let the page breathe between batches
        }
        if (fwq.length) found += await pkcFwBodies(a, fwq, nm);
        a.pkcUid = r.uids.reduce((m, u) => u > m ? u : m, a.pkcUid || 0);
        a.pkcAt = Date.now(); a.pkcErr = '';
      } catch (e) { a.pkcErr = e.message || 'failed'; PKC.errs.push(`${nm}: ${a.pkcErr}`); }
    }
    if (PKC.errs.length < accs.length) state.settings.pkcScanned = Date.now();
    save();
    if (manual) toast(PKC.errs.length ? 'Couldn’t check ' + PKC.errs[0] : found ? `Read ${plural(found, 'Pokémon Center email')}` : 'Up to date — no new Pokémon Center emails');
  } finally { PKC.busy = false; PKC.prog = ''; PKC_IDX = null; PKC_MAP = null; pkcRepaint(true); }
}
function pkcRepaint(full) {
  const pg = $('#pg-pkc'); if (!pg || pg.hidden) return;
  if (!full && PKC.busy && pg.querySelector('.pkcstat')) { pg.querySelector('.pkcstat').textContent = PKC.prog; return; }
  PAGES.pkc.render();
}
// after every email sync (new mail only, so it's quick)
(function () {
  if (typeof syncAll !== 'function' || syncAll.__pkc) return;
  const s0 = syncAll;
  syncAll = async function () {
    const r = await s0.apply(this, arguments);
    const due = state.settings.pkcScanned && Date.now() - (PKC.lastAuto || 0) > 30 * 6e4;   // only new mail, at most every 30 minutes
    if (due && (state.imapAccounts || []).length) { PKC.lastAuto = Date.now(); pkcScan(false).catch(() => { }); }
    return r;
  };
  syncAll.__pkc = true;
})();

const pkcYes = (t, label) => `<span class="pkcyes">✓ ${label || ''}${t ? `<span class="faint"> ${esc(fmtDate(t, { year: true }))}</span>` : ''}</span>`;
const pkcNo = t => `<span class="pkcno">${t}</span>`;
const pkcNewsCell = x => !x ? pkcNo('No emails') : pkcNews(x) ? pkcYes(x.optin || 0, x.optin ? 'Subscribed' : 'Getting newsletters') : x.unsub && x.unsub > Math.max(x.optin || 0, x.lastNews || 0) ? pkcNo('Unsubscribed ' + esc(fmtDate(x.unsub, { year: true }))) : pkcNo('Not subscribed');
const pkcAcctCell = x => !x ? pkcNo('No emails') : x.acct ? pkcYes(x.acct, 'Made') : pkcNo('No welcome email');

PAGES.pkc = {
  render() {
    const pg = $('#pg-pkc'); if (!pg) return;
    pkcMaps();
    if (!PKC.slim) { PKC.slim = 1; let n = 0; for (const x of pkcList()) if (x.seen) { delete x.seen; n++; } if (n) save(); }   // older versions kept a long list per address
    const q = PKC.q.trim().toLowerCase(), M = pkcList(), P = pkcProfiles();
    const lim = PKC.lim || 150, more = n => n > lim ? `<button class="sm pkcmore" id="pkcMore">Show ${Math.min(n - lim, 300)} more of ${n.toLocaleString()}</button>` : '';
    const hasP = x => pkcProfilesFor(x.email).length > 0;
    const MF = { all: () => true, ready: x => x.acct && pkcNews(x), nonews: x => !pkcNews(x), noacct: x => !x.acct, noprof: x => !hasP(x) };
    const pm = p => pkcMail(p.email);
    const PF = { all: () => true, ready: p => { const x = pm(p); return !!(x && x.acct && pkcNews(x)); }, nonews: p => { const x = pm(p); return !x || !pkcNews(x); }, noacct: p => { const x = pm(p); return !x || !x.acct; } };
    const mc = Object.fromEntries(Object.keys(MF).map(k => [k, M.filter(MF[k]).length]));
    const pc = Object.fromEntries(Object.keys(PF).map(k => [k, P.filter(PF[k]).length]));
    const accs = (state.imapAccounts || []).filter(a => a.enabled !== false && a.host);
    const when = state.settings.pkcScanned;
    const status = PKC.busy ? esc(PKC.prog) : when ? 'Checked ' + esc(ago(when)) : accs.length ? 'Not checked yet' : 'No inbox connected';
    let body = '';
    if (PKC.tab === 'mail') {
      let L = M.filter(MF[PKC.f] || MF.all);
      if (q) L = L.filter(x => [x.email, ...pkcProfilesFor(x.email).map(p => p.name)].join(' ').toLowerCase().includes(q));
      PKC.cur = L.map(x => x.email);
      L.sort((a, b) => (+!!(b.acct && pkcNews(b)) - +!!(a.acct && pkcNews(a))) || (b.acct || 0) - (a.acct || 0) || a.email.localeCompare(b.email));
      body = `<div class="pkcbar"><div class="chips">${[['all', 'All'], ['ready', 'Account + newsletter'], ['nonews', 'Not subscribed'], ['noacct', 'No account email'], ['noprof', 'No PKC profile']].map(([k, l]) => `<button class="chip ${PKC.f === k ? 'on' : ''}" data-pf="${k}">${l}<span class="n">${mc[k]}</span></button>`).join('')}</div></div>
        ${L.length ? `<div class="pkclist"><div class="pkchead small muted"><span>Email (from Pokémon Center’s emails)</span><span>Account</span><span>Newsletter</span><span>Last newsletter</span><span>PKC profile</span></div>
        ${L.slice(0, lim).map(x => { const ps = pkcProfilesFor(x.email); return `<div class="pkcrow"><div class="pkcem mono" title="${esc(x.email)}">${esc(x.email)}</div>
          <div data-l="Account">${pkcAcctCell(x)}</div><div data-l="Newsletter">${pkcNewsCell(x)}</div>
          <div data-l="Last newsletter" class="small">${x.lastNews ? esc(fmtDate(x.lastNews, { year: true })) + ` <span class="faint">· ${plural(x.news, 'email')}</span>` : '<span class="faint">—</span>'}</div>
          <div data-l="PKC profile" class="small">${ps.length ? `<span class="pkcprof">${esc(ps.map(p => p.name || 'Untitled').join(', '))}</span>` : '<span class="faint">None</span>'}</div></div>`; }).join('')}</div>${more(L.length)}`
          : pkcEmpty(M.length)}`;
    } else {
      let L = P.filter(PF[PKC.pf] || PF.all);
      if (q) L = L.filter(p => [p.name, p.email, catName(p.categoryId)].join(' ').toLowerCase().includes(q));
      L.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { numeric: true }));
      PKC.cur = L.map(p => p.email);
      body = `<div class="pkcbar"><div class="chips">${[['all', 'All'], ['ready', 'Account + newsletter'], ['nonews', 'Not subscribed'], ['noacct', 'No account email']].map(([k, l]) => `<button class="chip ${PKC.pf === k ? 'on' : ''}" data-ppf="${k}">${l}<span class="n">${pc[k]}</span></button>`).join('')}</div></div>
        ${L.length ? `<div class="pkclist"><div class="pkchead pkcph small muted"><span>Profile</span><span>Email</span><span>Account</span><span>Newsletter</span><span>Card</span></div>
        ${L.slice(0, lim).map(p => { const x = pm(p); return `<div class="pkcrow pkcph"><div class="pkcem"><b>${esc(p.name || 'Untitled')}</b> <span class="small faint">· ${esc(catName(p.categoryId))}</span></div>
          <div data-l="Email" class="mono small pkcem" title="${esc(p.email || '')}">${esc(p.email || '—')}</div>
          <div data-l="Account">${pkcAcctCell(x)}</div><div data-l="Newsletter">${pkcNewsCell(x)}</div>
          <div data-l="Card" class="small">${p.cardNumber ? cardMask(p.cardNumber) : '<span class="faint">—</span>'}</div></div>`; }).join('')}</div>${more(L.length)}`
          : `<div class="empty"><div class="big">🗂️</div><b>${P.length ? 'None match' : 'No PKC profiles yet'}</b><div class="small muted" style="max-width:460px;margin:6px auto 0">A profile counts as made for Pokémon Center when its category or its name has “PKC” or “Pokémon” in it.</div></div>`}`;
    }
    pg.innerHTML = `<div class="pagehead"><h1>PKC</h1><span class="sub">Pokémon Center accounts, newsletter and profiles</span><div class="spacer"></div>
        <span class="small faint pkcstat">${status}</span><button class="sm" id="pkcCopy">Copy emails</button><button class="primary sm" id="pkcScan" ${PKC.busy ? 'disabled' : ''}>${PKC.busy ? 'Checking…' : 'Check inboxes'}</button></div>
      ${PKC.errs.length ? `<div class="card pkcerr small">⚠ Couldn’t check: ${PKC.errs.map(esc).join('<br>')}</div>` : ''}
      <div class="pkcsum">
        <button class="pkcbox ${PKC.tab === 'mail' ? 'on' : ''}" data-pt="mail"><span class="small muted">Subscribed · from emails</span><b>${M.filter(x => pkcNews(x)).length}</b><span class="small faint">${plural(M.filter(x => x.acct).length, 'account')} made · ${plural(M.length, 'address', 'addresses')}</span></button>
        <button class="pkcbox ${PKC.tab === 'prof' ? 'on' : ''}" data-pt="prof"><span class="small muted">PKC profiles</span><b>${P.length}</b><span class="small faint">${P.filter(p => { const x = pm(p); return x && pkcNews(x); }).length} subscribed · ${P.filter(p => !pm(p)).length} no emails</span></button>
      </div>
      <div class="toolbar"><input class="search" data-search id="pkcQ" placeholder="Search email, profile…  ( / )" value="${esc(PKC.q)}"></div>
      ${body}`;
    pg.querySelectorAll('[data-pt]').forEach(b => b.onclick = () => { PKC.tab = b.dataset.pt; PKC.lim = 0; this.render(); });
    pg.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => { PKC.f = b.dataset.pf; PKC.lim = 0; this.render(); });
    pg.querySelectorAll('[data-ppf]').forEach(b => b.onclick = () => { PKC.pf = b.dataset.ppf; PKC.lim = 0; this.render(); });
    if ($('#pkcMore')) $('#pkcMore').onclick = () => { PKC.lim = lim + 300; this.render(); };
    $('#pkcQ').oninput = debounce(() => { PKC.q = $('#pkcQ').value; PKC.lim = 0; this.render(); setTimeout(() => { const i = $('#pkcQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 250);
    $('#pkcScan').onclick = () => pkcScan(true);
    $('#pkcCopy').onclick = () => { const t = PKC.cur.filter(Boolean); t.length ? copyText([...new Set(t)].join('\n'), plural(new Set(t).size, 'email')) : toast('No emails in this list'); };
    if (!state.settings.pkcScanned && !PKC.busy && !PKC.errs.length && accs.length) pkcScan(false);
  },
};
function pkcEmpty(any) {
  return `<div class="empty"><div class="big">📬</div><b>${any ? 'None match' : 'No Pokémon Center emails found yet'}</b><div class="small muted" style="max-width:480px;margin:6px auto 0">Pokémon Center emails each address once when an account is made and once when it joins their newsletter. “Check inboxes” searches all your connected inboxes for every email from them and lists each address here. Only real emails count — not profiles or saved logins.</div></div>`;
}
