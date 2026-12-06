/* Kingpin - Pokémon Center accounts (a tab in Raffles). Pokémon Center sends one email when an account is made
   ("Welcome to your Pokémon Center account.") and another when the address opts in to their emails ("Welcome to the
   Pokémon Center"). Kingpin searches every inbox for mail from pokemon.com — all of it, not just recent — reads only the
   senders / subjects, and lists each address with: account made, on the newsletter, last newsletter, orders. */
'use strict';
const PKC = { f: 'all', busy: false, last: 0, prog: '' };
const pkcList = () => (state.pkcAccts = state.pkcAccts || []);
const PKC_RX = {
  acct: /welcome to your pok[eé]mon center account|your pok[eé]mon center account (is|has been) (created|active)|thank you for creating an account/i,
  optin: /^welcome to (the )?pok[eé]mon center\b(?! account)|thank(s| you) for (opting in|subscribing|signing up)|you.?re (now )?subscribed|subscription confirmed/i,
  unsub: /unsubscribed|you.?ve been removed|subscription (has been )?(cancel|remov|end)/i,
  order: /thank you for shopping at pokemoncenter|order confirmation/i,
};
// one header row from /api/imap/headers → the account it was sent to
function pkcRow(r, inbox) {
  const [, ts, , from, to, subj, , , list] = r;
  if (!/(^|[.@])pokemon(center)?\.com$/i.test(String(from).split('@')[1] || '') || !to) return;
  const em = String(to).toLowerCase(), L = pkcList();
  let x = L.find(y => y.id === em);
  if (!x) { x = { id: em, email: em, news: 0, orders: 0, inbox: inbox || '' }; L.push(x); }
  const s = subj || '';
  const mark = (k, t) => { if (!x[k] || t > x[k]) x[k] = t; };
  if (PKC_RX.acct.test(s)) mark('acct', ts);
  else if (PKC_RX.unsub.test(s)) mark('unsub', ts);
  else if (PKC_RX.optin.test(s)) mark('optin', ts);
  else if (PKC_RX.order.test(s)) { x.orders++; mark('lastOrder', ts); }
  else if (/^info@/i.test(from)) { }   // shipping updates, password resets…
  else if (/^pokemon@/i.test(from) || (list && !/^info@/i.test(from))) { x.news++; mark('lastNews', ts); }   // a newsletter came = it's on the list
  x.inbox = x.inbox || inbox || '';
  x.updatedAt = Date.now();
}
// on the list: an opt-in or a newsletter, newer than any unsubscribe
const pkcNews = x => { const on = Math.max(x.optin || 0, x.lastNews || 0); return on && on > (x.unsub || 0); };
const pkcSaved = x => (state.accounts || []).find(a => normEmail(a.email || '') === normEmail(x.email));

async function pkcScan(manual) {
  if (PKC.busy) return; const accs = (state.imapAccounts || []).filter(a => a.enabled !== false && a.host && a.user);
  if (!accs.length) { if (manual) toast('Connect an inbox in Settings → Email first'); return; }
  PKC.busy = true; PKC.prog = 'Searching…'; pkcRepaint();
  let added = 0, errs = [];
  try {
    for (const a of accs) {
      try {
        const r = await api('/api/imap/from', { account: accPayload(a), from: 'pokemon.com' });
        if (a.pkcUv !== r.uidValidity) { a.pkcUv = r.uidValidity; a.pkcUid = 0; }
        const need = r.uids.filter(u => u > (a.pkcUid || 0)).sort((p, q) => q - p).slice(0, 8000);   // newest first
        for (let i = 0; i < need.length; i += 1000) {
          PKC.prog = `${a.label || a.user}: ${Math.min(i + 1000, need.length)} of ${need.length}`; pkcRepaint();
          const h = await api('/api/imap/headers', { account: accPayload(a), uids: need.slice(i, i + 1000) });
          for (const row of h.rows) pkcRow(row, a.label || a.user);
          added += h.rows.length;
        }
        if (r.uids.length) a.pkcUid = Math.max(a.pkcUid || 0, ...r.uids);
      } catch (e) { errs.push(`${a.label || a.user}: ${e.message}`); }
    }
    PKC.last = Date.now(); state.settings.pkcScanned = PKC.last; save();
    if (manual) toast(errs.length ? errs[0] : added ? `Read ${plural(added, 'Pokémon Center email')}` : 'Up to date — no new Pokémon Center emails');
  } finally { PKC.busy = false; PKC.prog = ''; pkcRepaint(); }
}
function pkcRepaint() { if (RF.tab === 'pkc' && $('#pg-raffles') && !$('#pg-raffles').hidden) PAGES.raffles.render(); }
// after every email sync (new mail only, so it's quick); a full look once when the tab is first opened
(function () {
  if (typeof syncAll !== 'function' || syncAll.__pkc) return;
  const s0 = syncAll;
  syncAll = async function () { const r = await s0.apply(this, arguments); if ((state.imapAccounts || []).length) pkcScan(false).catch(() => { }); return r; };
  syncAll.__pkc = true;
})();

function pkcRows() {
  const L = pkcList().slice();
  // logins saved in Kingpin for Pokémon Center that never got a confirmation email
  for (const a of state.accounts || []) if (a.store === 'pokemoncenter' && a.email && !L.some(x => normEmail(x.email) === normEmail(a.email))) L.push({ id: a.email.toLowerCase(), email: a.email.toLowerCase(), news: 0, orders: 0, none: true });
  return L;
}
function pkcCounts(L) {
  return { all: L.length, ready: L.filter(x => x.acct && pkcNews(x)).length, nonews: L.filter(x => x.acct && !pkcNews(x)).length, noacct: L.filter(x => !x.acct).length };
}
function pkcHtml(q) {
  let L = pkcRows(); const c = pkcCounts(L);
  const F = { all: () => true, ready: x => x.acct && pkcNews(x), nonews: x => x.acct && !pkcNews(x), noacct: x => !x.acct };
  L = L.filter(F[PKC.f] || F.all);
  if (q) L = L.filter(x => [x.email, (pkcSaved(x) || {}).profileId && (profileById(pkcSaved(x).profileId) || {}).name].join(' ').toLowerCase().includes(q));
  L.sort((a, b) => (!!(b.acct && pkcNews(b)) - !!(a.acct && pkcNews(a))) || (b.acct || 0) - (a.acct || 0) || a.email.localeCompare(b.email));
  const when = state.settings.pkcScanned;
  const yes = (t, label) => `<span class="pkcyes">✓ ${label || ''}<span class="faint">${t ? ' ' + esc(fmtDate(t, { year: true })) : ''}</span></span>`;
  const no = t => `<span class="pkcno">${t}</span>`;
  return `<div class="pkcbar">
      <div class="chips" id="pkcF">${[['all', 'All'], ['ready', 'Account + newsletter'], ['nonews', 'No newsletter'], ['noacct', 'No account']].map(([k, l]) => `<button class="chip ${PKC.f === k ? 'on' : ''}" data-pf="${k}">${l}<span class="n">${c[k]}</span></button>`).join('')}</div>
      <div class="spacer"></div>
      <span class="small faint">${PKC.busy ? esc(PKC.prog) : when ? 'Checked ' + esc(ago(when)) : 'Not checked yet'}</span>
      <button class="sm" id="pkcCopy" ${L.length ? '' : 'disabled'}>Copy emails</button>
      <button class="sm primary" id="pkcScan" ${PKC.busy ? 'disabled' : ''}>${PKC.busy ? 'Checking…' : 'Check inboxes'}</button></div>
    ${L.length ? `<div class="pkclist"><div class="pkchead small muted"><span>Email</span><span>Account</span><span>Newsletter</span><span>Last newsletter</span><span>Orders</span></div>
      ${L.map(x => { const sv = pkcSaved(x), p = sv && sv.profileId && profileById(sv.profileId); return `<div class="pkcrow">
        <div class="pkcem"><span class="mono">${esc(x.email)}</span>${sv ? `<span class="small faint"> · ${p ? esc(p.name) : 'login saved'}</span>` : ''}</div>
        <div data-l="Account">${x.acct ? yes(x.acct, 'Made') : no(x.none ? 'No email found' : 'No welcome email')}</div>
        <div data-l="Newsletter">${pkcNews(x) ? yes(x.optin || 0, x.optin ? 'Subscribed' : 'Getting them') : x.unsub && x.unsub > Math.max(x.optin || 0, x.lastNews || 0) ? no('Unsubscribed ' + esc(fmtDate(x.unsub, { year: true }))) : no('Not subscribed')}</div>
        <div data-l="Last newsletter" class="small">${x.lastNews ? esc(fmtDate(x.lastNews, { year: true })) + ` <span class="faint">· ${x.news}</span>` : '<span class="faint">—</span>'}</div>
        <div data-l="Orders" class="small">${x.orders ? x.orders : '<span class="faint">0</span>'}</div></div>`; }).join('')}</div>`
      : `<div class="empty"><div class="big">📬</div><b>${pkcList().length || pkcRows().length ? 'None match' : 'No Pokémon Center emails found yet'}</b><div class="small muted" style="max-width:460px;margin:6px auto 0">Pokémon Center emails each address once when an account is made and once when it joins their newsletter. “Check inboxes” searches all your connected inboxes for them (every email ever, sender and subject only) and lists each address here.</div></div>`}`;
}
function pkcWire(pg) {
  pg.querySelectorAll('[data-pf]').forEach(b => b.onclick = () => { PKC.f = b.dataset.pf; PAGES.raffles.render(); });
  $('#pkcScan').onclick = () => pkcScan(true);
  $('#pkcCopy').onclick = () => copyText([...pg.querySelectorAll('.pkcem .mono')].map(e => e.textContent).join('\n'), 'Emails');
  if (!state.settings.pkcScanned && !PKC.busy && (state.imapAccounts || []).length) pkcScan(false);
}
