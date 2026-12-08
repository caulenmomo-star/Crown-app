/* Kingpin - Orders & Houses: data model, email ingestion, profile linking, house grouping, pages, dialogs. */
'use strict';

/* ================= data helpers ================= */
const profileById = id => state.profiles.find(p => p.id === id);
const houseById = id => state.houses.find(h => h.id === id);
const houseOrders = id => state.orders.filter(o => o.houseId === id);
const houseLabel = h => h ? (h.nickname || h.addr1 || 'Unknown house') : '—';
const houseAddr = h => h ? [h.addr1, [h.city, [h.state, h.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')].filter(Boolean).join(', ') : '';
const orderAddr = o => [o.addr1, o.addr2, o.city, [o.state, o.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
// For short lists: drop the brand prefix most items share ("Pokémon Trading Card Game: ...") so the part that tells them apart shows.
const shortName = n => { const t = String(n || '').replace(/^\s*pok[eé]mon\s+(?:trading\s+card\s+game|tcg)\s*[:\-–—]\s*/i, '').replace(/^\s*pok[eé]mon\s+(?:trading\s+card\s+game|tcg)\s+(?=\S)/i, '').trim(); return t.length >= 6 ? t : String(n || ''); };
const shortTitle = o => { if (!o.items || !o.items.length) return o.subject || ''; const q = o.items.length === 1 ? (Number(o.items[0].qty) || 1) : 0; return (q > 1 ? q + '× ' : '') + shortName(o.items[0].name) + (o.items.length > 1 ? ` +${o.items.length - 1} more` : ''); };
const orderTitle = o => o.items && o.items.length ? o.items[0].name + (o.items.length > 1 ? ` +${o.items.length - 1} more` : '') : (o.subject || '');
const orderImage = o => ((o.items || []).find(i => i.image) || {}).image || '';
// Product picture in a fixed frame; if the store's image can't load, the empty frame stays (no broken-image icon).
// broken item pictures are removed (done here instead of inline onerror="" so the strict security policy allows it)
document.addEventListener('error', e => { const t = e.target; if (t && t.tagName === 'IMG' && t.parentElement && t.parentElement.classList.contains('thumb')) t.remove(); }, true);
document.addEventListener('click', e => { if (e.target.closest('[data-nohouse]')) OF.house = '__none'; }, true);
const thumb = (src, cls) => `<span class="thumb ${cls || ''}${src ? '' : ' none'}">${src ? `<img src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
const itemCount = o => sum(o.items || [], qtyOf);
const cancelledCount = o => sum(o.items || [], i => Number(i.cancelledQty) || 0);
function findOrder(no, store) {
  const n = Parser.normOrderNo(no); if (!n) return null;
  // Long order numbers are unique on their own - match them no matter which store an email got tagged with.
  if (n.length >= 8) return state.orders.find(o => Parser.normOrderNo(o.orderNumber) === n) || null;
  return state.orders.find(o => Parser.normOrderNo(o.orderNumber) === n && (!store || !o.store || store === 'other' || o.store === 'other' || o.store === store)) || null;
}
function newOrder(fields) {
  return Object.assign({ id: uid(), orderNumber: '', store: 'other', status: 'placed', orderDate: new Date().toISOString(), total: null, items: [], recipientEmail: '', name: '', addr1: '', addr2: '', city: '', state: '', zip: '', houseId: '', profileId: '', profileLink: '', last4: '', tracking: [], eta: '', deliveredAt: '', notes: '', history: [], emails: [], messageIds: [], source: 'manual', createdAt: Date.now(), updatedAt: Date.now() }, fields || {});
}
function setStatus(o, status, date, source, note) {
  if (!STATUS[status]) return false;
  const prev = o.status;
  o.history.push({ status, date: date || new Date().toISOString(), source: source || 'manual', note: note || '' });
  o.history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  o.status = status;
  if (status === 'delivered' && !o.deliveredAt) o.deliveredAt = date || new Date().toISOString();
  return prev !== status;
}

/* ---------- houses ---------- */
function titleAddr(s) { return String(s || '').replace(/\b([a-z])([a-z]*)/gi, (m, a, b) => /^(ne|nw|se|sw|n|s|e|w|po)$/i.test(m) ? m.toUpperCase() : a.toUpperCase() + b.toLowerCase()); }
const HSIG = new WeakMap();
function houseSigOf(h) { const st = h.addr1 + '|' + h.zip; let c = HSIG.get(h); if (!c || c.st !== st) { c = { st, sig: Parser.houseSig(h.addr1, h.zip) }; HSIG.set(h, c); } return c.sig; }
// Find the house for an address: an exact earlier match (incl. houses you merged by hand), else the same house
// number + ZIP with a close street - so jigged ("XQZ 11662 S 2670 W"), misspelled ("Suoth") and unit variants all land together.
function findHouse(sig, key, prefer) {
  if (prefer && ((prefer.keys || []).includes(key) || Parser.sameHouse(houseSigOf(prefer), sig))) return prefer;
  return state.houses.find(h => (h.keys || []).includes(key)) || state.houses.find(h => Parser.sameHouse(houseSigOf(h), sig)) || null;
}
function resolveHouse(o) {
  // No address in the emails (Amazon, PlayStation, cancellations)? Use the linked profile's shipping address.
  let src = o; o.houseVia = '';
  if (!Parser.houseSig(o.addr1, o.zip) && o.profileId) {
    const p = profileById(o.profileId);
    if (p && Parser.houseSig(p.shipAddr1, p.shipZip)) { src = { addr1: p.shipAddr1, zip: p.shipZip, city: p.shipCity, state: p.shipState }; o.houseVia = 'profile'; }
  }
  const sig = Parser.houseSig(src.addr1, src.zip);
  if (!sig) { o.houseId = ''; return null; }
  const key = Parser.houseKey(src.addr1, src.zip);
  let h = findHouse(sig, key, houseById(o.houseId));
  if (!h) { h = { id: uid(), keys: [key], addr1: titleAddr(Parser.cleanStreet(src.addr1)), city: titleAddr(src.city), state: String(src.state || '').toUpperCase(), zip: Parser.zip5(src.zip), nickname: '', notes: '', createdAt: Date.now() }; state.houses.push(h); }
  else if (!(h.keys || []).includes(key)) (h.keys = h.keys || []).push(key);
  if (h.keys.length > 40) h.keys = h.keys.slice(-40);
  if (!h.zip && src.zip) h.zip = Parser.zip5(src.zip);
  if (!h.city && src.city) h.city = titleAddr(src.city);
  if (!h.state && src.state) h.state = String(src.state).toUpperCase();
  o.houseId = h.id; return h;
}
// Regroup every order by street address only (apt / unit / line 2 ignored). Keeps nicknames and notes,
// merging houses that turn out to be the same street. Also moves any unit stuck in an order's address 1 into address 2.
const isIgnoredSender = from => { const k = Parser.senderKey(from); return !!k && (state.settings.ignoredSenders || []).includes(k); };
// Fold order `o` into `keep` (same order seen twice). Keeps every email, history entry, item and tracking number.
function mergeOrderInto(keep, o) {
  for (const m of o.messageIds || []) if (!keep.messageIds.includes(m)) keep.messageIds.push(m);
  for (const e of o.emails || []) if (!keep.emails.some(x => x.messageId === e.messageId)) keep.emails.push(e);
  for (const h of o.history || []) if (!keep.history.some(x => x.date === h.date && x.status === h.status)) keep.history.push(h);
  keep.history.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if ((STATUS[o.status] || {}).r > (STATUS[keep.status] || {}).r) keep.status = o.status;
  // an arrival date travels with where it came from; the confirmation's guess stays separate
  if (!keep.eta && o.eta) Object.assign(keep, { eta: o.eta, etaEnd: o.etaEnd || '', etaFrom: o.etaFrom || '', etaAt: o.etaAt || '', etaLocked: o.etaLocked });
  if (!keep.estEta && o.estEta) Object.assign(keep, { estEta: o.estEta, estEtaEnd: o.estEtaEnd || '', estFrom: o.estFrom || '', estAt: o.estAt || '' });
  for (const f of ['orderNumber', 'total', 'deliveredAt', 'name', 'addr1', 'addr2', 'city', 'state', 'zip', 'recipientEmail', 'last4', 'houseId', 'notes']) if ((keep[f] == null || keep[f] === '') && o[f]) keep[f] = o[f];
  if (o.profileLink === 'manual' && keep.profileLink !== 'manual') { keep.profileId = o.profileId; keep.profileLink = 'manual'; } else if (!keep.profileId && o.profileId) { keep.profileId = o.profileId; keep.profileLink = o.profileLink; }
  if ((!keep.store || keep.store === 'other') && o.store && o.store !== 'other') keep.store = o.store;
  if (o.orderDate && (!keep.orderDate || o.orderDate < keep.orderDate)) keep.orderDate = o.orderDate;
  if (!keep.items.length && o.items.length) keep.items = o.items;
  if (o.cancels) keep.cancels = Object.assign({}, o.cancels, keep.cancels || {});
  if (o.cancelDeduct && !keep.cancelDeduct) keep.cancelDeduct = o.cancelDeduct;
  for (const t of o.tracking || []) if (!keep.tracking.some(x => x.number === t.number)) keep.tracking.push(t);
  if (o.preorder) keep.preorder = true;
  if (o.releaseDate && (!keep.releaseDate || (o.releaseAt || '') > (keep.releaseAt || ''))) { keep.releaseDate = o.releaseDate; keep.releaseAt = o.releaseAt || ''; }
  for (const e of o.payEvents || []) { keep.payEvents = keep.payEvents || []; if (!keep.payEvents.some(x => (e.mid && x.mid === e.mid) || (x.kind === e.kind && x.date === e.date))) keep.payEvents.push(e); }
  if (keep.payEvents) keep.payEvents.sort((x, y) => String(x.date).localeCompare(String(y.date)));
  if (o.payFixedAt && (!keep.payFixedAt || o.payFixedAt > keep.payFixedAt)) keep.payFixedAt = o.payFixedAt;
  if (o.source === 'email' || keep.source === 'email') keep.source = 'email';
  if ((o.inboxIds || []).length) keep.inboxIds = [...new Set([...(keep.inboxIds || []), ...o.inboxIds])];
  keep.updatedAt = Date.now();
  state.orders = state.orders.filter(x => x.id !== o.id);
}
// Same order number twice = definitely the same order.
function mergeSameNumber() {
  const by = new Map(); let n = 0;
  for (const o of state.orders.slice()) {
    const k = Parser.normOrderNo(o.orderNumber); if (k.length < 5) continue;
    const keep = by.get(k);
    if (keep && (k.length >= 8 || keep.store === o.store || keep.store === 'other' || o.store === 'other')) { const [a, b] = (keep.emails.length >= o.emails.length) ? [keep, o] : [o, keep]; mergeOrderInto(a, b); by.set(k, a); n++; }
    else by.set(k, o);
  }
  return n;
}
// Likely duplicates that need a human look: an order with no order number (added by hand / pasted from a bot)
// that matches an email order from the same store within 2 days with the same total or item.
function suggestedDuplicates() {
  const out = [], used = new Set();
  const loose = state.orders.filter(o => !Parser.normOrderNo(o.orderNumber));
  for (const a of loose) {
    const da = toDate(a.orderDate); if (!da) continue;
    const name = ((a.items[0] || {}).name || '').toLowerCase().slice(0, 30);
    const m = state.orders.find(b => b !== a && b.id !== a.notDupOf && !used.has(b.id) && Parser.normOrderNo(b.orderNumber) && (b.store === a.store || a.store === 'other' || b.store === 'other') &&
      Math.abs((toDate(b.orderDate) || 0) - da) <= 2 * 864e5 &&
      ((a.total != null && b.total != null && Math.abs(a.total - b.total) < 0.02) || (name && (b.items || []).some(i => String(i.name || '').toLowerCase().includes(name)))));
    if (m) { out.push([m, a]); used.add(m.id); used.add(a.id); }
  }
  return out;
}
// Orders that came from email but don't look like real store orders under the current rules.
function isSuspicious(o) {
  if (o.source !== 'email' || o.keepAnyway) return false;
  if (o.store === 'other' && !state.settings.trackUnknown) return true;
  if ((o.emails || []).length && o.emails.every(e => isIgnoredSender(e.from))) return true;
  if ((o.emails || []).length && o.emails.every(e => !Parser.classifyStatus(e.subject))) return true;
  return false;
}
let cleanTab = 'dupes';
function openCleanup() { cleanTab = suggestedDuplicates().length || !state.orders.some(isSuspicious) ? 'dupes' : 'junk'; renderCleanup(); openDlg('dlgClean'); }
function renderCleanup() {
  const dup = suggestedDuplicates(), junk = state.orders.filter(isSuspicious);
  $('#cleanTabs').innerHTML = `<button class="tab ${cleanTab === 'dupes' ? 'on' : ''}" data-ct="dupes">Possible duplicates (${dup.length})</button><button class="tab ${cleanTab === 'junk' ? 'on' : ''}" data-ct="junk">Not real orders (${junk.length})</button>`;
  const row = o => `<div style="flex:1;min-width:0"><div class="ellipsis">${esc(orderTitle(o)) || '#' + esc(o.orderNumber || '—')}</div><div class="small muted ellipsis">${Parser.storeInfo(o.store).label} · ${o.orderNumber ? '#' + esc(o.orderNumber) : 'no order #'} · ${fmtDate(o.orderDate)} · ${fmtMoney(o.total)} · ${esc({ email: 'from email', manual: 'added by you', bot: 'bot paste', import: 'imported' }[o.source] || o.source)}</div></div>`;
  if (cleanTab === 'dupes') {
    $('#cleanBody').innerHTML = dup.length ? `<div class="small muted" style="margin-bottom:10px">Each pair looks like the same checkout recorded twice — usually a bot paste or hand-added order plus the email for it. Merging keeps everything from both.</div>` + dup.map(([a, b], i) => `<div class="card" style="margin-bottom:10px;padding:12px"><div class="li" style="border:none;padding:4px 0">${row(a)}</div><div class="li" style="border:none;padding:4px 0">${row(b)}</div><div class="hstack" style="margin-top:6px"><button class="sm primary" data-merge="${i}">Merge into one</button><button class="sm" data-notdup="${i}">Not duplicates</button></div></div>`).join('') + `<button class="primary" id="mergeAll">Merge all ${dup.length}</button>`
      : '<div class="empty sm">No duplicates found. 👑<br><span class="small">Orders with the same order number are merged automatically.</span></div>';
  } else {
    const senders = {}; junk.forEach(o => (o.emails || []).forEach(e => { const k = Parser.senderKey(e.from); if (k) senders[k] = (senders[k] || 0) + 1; }));
    $('#cleanBody').innerHTML = junk.length ? `<div class="small muted" style="margin-bottom:10px">These came from emails that don't look like store orders (unknown senders, promos, receipts). Remove them, or keep any that are real.</div>
      <div class="list">${junk.map(o => `<div class="li">${row(o)}<button class="sm" data-keep="${o.id}">Keep</button><button class="sm danger" data-del="${o.id}">Remove</button></div>`).join('')}</div>
      <div class="hstack" style="margin-top:12px"><button class="primary danger" id="delJunk">Remove all ${junk.length}</button></div>
      ${Object.keys(senders).length ? `<div class="section">Ignore future emails from</div><div class="chips">${Object.entries(senders).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `<button class="chip" data-ign="${esc(k)}">${esc(k)} <span class="n">${n}</span></button>`).join('')}</div>` : ''}`
      : '<div class="empty sm">Everything looks like a real order. 👑</div>';
  }
}
$('#cleanTabs').onclick = e => { const b = e.target.closest('[data-ct]'); if (b) { cleanTab = b.dataset.ct; renderCleanup(); } };
$('#cleanBody').onclick = async e => {
  const d = e.target.closest('button'); if (!d) return; const ds = d.dataset;
  const dup = suggestedDuplicates();
  if (ds.merge != null) { snapshot('merge orders'); const [a, b] = dup[+ds.merge]; mergeOrderInto(a, b); autoLink(a); resolveHouse(a); }
  else if (ds.notdup != null) { dup[+ds.notdup][1].orderNumber = dup[+ds.notdup][1].orderNumber || ''; dup[+ds.notdup][1].notDupOf = dup[+ds.notdup][0].id; }
  else if (d.id === 'mergeAll') { snapshot('merge orders'); dup.forEach(([a, b]) => { mergeOrderInto(a, b); autoLink(a); resolveHouse(a); }); }
  else if (ds.keep) { const o = state.orders.find(x => x.id === ds.keep); if (o) o.keepAnyway = true; }
  else if (ds.del) { snapshot('remove order'); state.orders = state.orders.filter(x => x.id !== ds.del); }
  else if (d.id === 'delJunk') { if (!await ask('Remove all of these?')) return; snapshot('remove non-orders'); state.orders = state.orders.filter(o => !isSuspicious(o)); }
  else if (ds.ign) { const s = state.settings; s.ignoredSenders = Array.from(new Set([...(s.ignoredSenders || []), ds.ign])); toast('Emails from ' + ds.ign + ' will be ignored'); }
  else return;
  pruneHouses(); invalidateStats(); save(); renderCleanup(); refresh(); if (lastUndo && !ds.ign && !ds.keep && !ds.notdup) toast('Done', { undo: true });
};
function regroupHouses() {
  for (const o of state.orders) {
    const su = Parser.splitUnit(o.addr1);
    if (su.unit) { o.addr1 = su.street; o.addr2 = [su.unit, o.addr2].filter(Boolean).join(', '); }
  }
  // fold together houses that are really the same address (jigs, typos, unit variants)
  const merged = new Map(), kept = [];
  for (const h of state.houses) {
    h.addr1 = titleAddr(Parser.cleanStreet(h.addr1) || h.addr1);
    const sig = houseSigOf(h);
    const keep = sig && kept.find(k => Parser.sameHouse(houseSigOf(k), sig));
    if (keep) {
      merged.set(h.id, keep.id);
      keep.keys = Array.from(new Set([...(keep.keys || []), ...(h.keys || [])]));
      if (!keep.nickname && h.nickname) keep.nickname = h.nickname;
      if (!keep.discord && h.discord) keep.discord = h.discord;
      if (h.notes && !(keep.notes || '').includes(h.notes)) keep.notes = [keep.notes, h.notes].filter(Boolean).join('\n');
    } else kept.push(h);
  }
  state.houses = kept;
  for (const o of state.orders) { if (merged.has(o.houseId)) o.houseId = merged.get(o.houseId); resolveHouse(o); }
  // show each house under the spelling most of its orders use
  for (const h of state.houses) {
    const n = {}; houseOrders(h.id).forEach(o => { if (o.houseVia) return; const c = titleAddr(Parser.cleanStreet(o.addr1)); if (c) n[c] = (n[c] || 0) + 1; });
    const best = Object.entries(n).sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
    if (best && Parser.sameHouse(Parser.houseSig(best[0], h.zip), houseSigOf(h))) h.addr1 = best[0];
  }
  pruneHouses();
  state.houseVer = 4;
}
// An arrival date is only real if it came from a shipping email or live carrier tracking (or you typed it).
// Anything else (old builds copied the order confirmation's guess) becomes "originally estimated".
function cleanEtas() {
  let n = 0;
  for (const o of state.orders) {
    if (!o.eta || o.etaLocked) continue;
    const ok = / tracking$/.test(o.etaFrom || '') || (!!o.etaFrom && ['shipped', 'out', 'ready'].includes(Parser.classifyStatus(o.etaFrom)));
    if (ok) continue;
    if (!o.estEta) Object.assign(o, { estEta: o.eta, estEtaEnd: o.etaEnd || '', estFrom: o.etaFrom || '', estAt: o.etaAt || '' });
    Object.assign(o, { eta: '', etaEnd: '', etaFrom: '', etaAt: '' }); n++;
  }
  return n;
}
// Drop "couldn't read" entries for emails that did get read since.
function pruneUnparsed() { const got = new Set(state.orders.flatMap(o => o.messageIds || [])); const before = state.unparsed.length; state.unparsed = state.unparsed.filter(u => !got.has(u.messageId)); return before - state.unparsed.length; }
function pruneHouses() { const used = new Set(state.orders.map(o => o.houseId)); state.houses = state.houses.filter(h => used.has(h.id) || h.nickname || h.notes); }

/* ---------- profile linking ---------- */
// Gmail ignores dots and "+tags", so caulen.momo+t1@gmail.com is the same inbox as caulenmomo@gmail.com.
function normEmail(e) {
  e = String(e || '').toLowerCase().trim(); const m = e.match(/^([^@+]+)(?:\+[^@]*)?@(.+)$/); if (!m) return e;
  let u = m[1], d = m[2]; if (d === 'gmail.com' || d === 'googlemail.com') { u = u.replace(/\./g, ''); d = 'gmail.com'; }
  return u + '@' + d;
}
const lc = v => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Score every profile against what the order emails told us; link only to a clear winner.
// Each profile's matching details, worked out once and reused (fast even with thousands of orders × profiles).
const PSIG = new WeakMap();
function profSig(p) {
  const stamp = [p.email, p.shipAddr1, p.shipAddr2, p.shipZip, p.shipFirst, p.shipLast, p.shipName, p.cardNumber, p.shipCity, (p.l2History || []).length].join('\u0001');
  let c = PSIG.get(p); if (c && c.stamp === stamp) return c;
  const nm = String(p.shipName || '').trim().split(/\s+/);
  c = { stamp, email: normEmail(p.email), house: Parser.houseSig(p.shipAddr1, p.shipZip), unit: Parser.normUnit([Parser.splitUnit(p.shipAddr1).unit, p.shipAddr2].filter(Boolean).join(' ')),
    past: new Set((p.l2History || []).map(x => Parser.normUnit(x.old)).filter(Boolean)), first: lc(p.shipFirst || nm[0]), last: lc(p.shipLast || nm.slice(1).join('')), card: String(p.cardNumber || '').replace(/\D/g, ''), zip: Parser.zip5(p.shipZip), city: lc(p.shipCity) };
  PSIG.set(p, c); return c;
}
function linkScore(p, o, sig) {
  const q = profSig(p); let sc = 0; const how = [];
  if (sig.email && q.email === sig.email) { sc += 4; how.push('email'); }
  if (sig.house && q.house && Parser.sameHouse(q.house, sig.house)) { sc += 3; how.push('address'); if (sig.unit && (q.unit === sig.unit || q.past.has(sig.unit))) sc += 2; }
  else if (sig.house && q.house) sc -= 3; // shipped somewhere else
  if (sig.first && sig.last && q.first === sig.first && q.last === sig.last) { sc += 4; how.push('name'); }
  else {
    if (sig.last && q.last) sc += q.last === sig.last ? 2 : -2;
    if (sig.first && q.first) { if (q.first === sig.first) { sc += 2; how.push('name'); } else sc -= 2; }
  }
  if (sig.last4 && q.card.endsWith(sig.last4)) { sc += 4; how.push('card'); }
  if (sig.zip && q.zip === sig.zip) sc += 1;
  if (sig.city && q.city) sc += q.city === sig.city ? 2 : -2;
  return { sc, how };
}
// Index profiles by the things orders are matched on, so each order is only scored against real candidates.
function buildLinkIndex() {
  const ix = { email: new Map(), house: new Map(), card: new Map(), last: new Map(), first: new Map() };
  const put = (m, k, p) => { if (!k) return; let a = m.get(k); if (!a) m.set(k, a = []); a.push(p); };
  for (const p of state.profiles) { const q = profSig(p); put(ix.email, q.email, p); put(ix.house, q.house && q.house.num, p); put(ix.card, q.card.slice(-4), p); put(ix.last, q.last, p); put(ix.first, q.first, p); }
  return ix;
}
function autoLink(o, ix) {
  if (o.profileLink === 'manual' && profileById(o.profileId)) return;
  ix = ix || buildLinkIndex();
  const parts = String(o.name || '').trim().split(/\s+/).filter(Boolean);
  const sig = {
    email: o.recipientEmail ? normEmail(o.recipientEmail) : '', house: Parser.houseSig(o.addr1, o.zip), unit: o.addr1 ? Parser.normUnit([Parser.splitUnit(o.addr1).unit, o.addr2].filter(Boolean).join(' ')) : '',
    first: lc(parts[0]), last: parts.length > 1 ? lc(parts[parts.length - 1]) : '', last4: o.last4 || '', zip: Parser.zip5(o.zip), city: lc(o.city),
  };
  // an email address shared by lots of profiles (one main inbox) says nothing on its own
  if (sig.email && (ix.email.get(sig.email) || []).length > 3) sig.email = '';
  const cands = new Set([].concat(ix.email.get(sig.email) || [], ix.house.get(sig.house && sig.house.num) || [], ix.card.get(sig.last4) || [], ix.last.get(sig.last) || [], sig.last ? [] : (ix.first.get(sig.first) || [])));
  let best = null, second = 0;
  for (const p of cands) {
    const r = linkScore(p, o, sig); if (r.sc <= 0) continue;
    if (!best || r.sc > best.sc) { second = best ? best.sc : 0; best = { p, sc: r.sc, how: r.how }; } else if (r.sc > second) second = r.sc;
  }
  if (best && best.sc >= 4 && best.sc > second) {
    o.profileId = best.p.id; o.profileLink = ['email', 'address', 'card', 'name'].find(h => best.how.includes(h)) || 'address';
  } else if (o.profileLink && o.profileLink !== 'manual') { o.profileId = ''; o.profileLink = ''; }
  else if (o.profileLink === 'manual' && !profileById(o.profileId)) { o.profileId = ''; o.profileLink = ''; }
}
function autoLinkAll() { const ix = buildLinkIndex(); state.orders.forEach(o => { autoLink(o, ix); resolveHouse(o); }); if (typeof pruneHouses === 'function') pruneHouses(); if (typeof invalidateStats === 'function') invalidateStats(); }
const LINK_LABEL = { email: 'matched by email', address: 'matched by address', card: 'matched by card', name: 'matched by name & town', manual: 'linked by you', bot: 'from bot checkout' };

/* ---------- email ingestion ---------- */
function findByTracking(tracking) {
  const nums = (tracking || []).map(t => t.number).filter(Boolean); if (!nums.length) return null;
  return state.orders.find(o => (o.tracking || []).some(t => nums.includes(t.number))) || null;
}
// Combine item lists from several emails: the confirmation has names + prices, shipping emails often add pictures.
const itemKey = n => String(n || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '').slice(0, 24);
function mergeItems(o, items, authoritative) {
  if (!o.items.length) { o.items = items.map(i => Object.assign({}, i)); return; }
  if (o.itemsLocked) return;
  for (const n of items) {
    const k = itemKey(n.name); const have = o.items.find(i => itemKey(i.name) === k || (k.length >= 12 && (itemKey(i.name).startsWith(k.slice(0, 16)) || k.startsWith(itemKey(i.name).slice(0, 16)))));
    if (have) { if (!have.image && n.image) have.image = n.image; if (have.price == null && n.price != null) have.price = n.price; if (authoritative && n.qty) have.qty = Math.max(0, n.qty - (Number(have.cancelledQty) || 0)); }
    else if (authoritative || o.items.every(i => i.price == null)) o.items.push(Object.assign({}, n));
  }
}
// Some stores (Pokémon Center) send no pictures - borrow one from another order of the same product.
function fillImages(o) {
  const missing = (o.items || []).filter(i => !i.image); if (!missing.length) return;
  for (const it of missing) {
    const k = itemKey(it.name); if (k.length < 10) continue;
    for (const x of state.orders) { if (x === o) continue; const hit = (x.items || []).find(i => i.image && itemKey(i.name) === k); if (hit) { it.image = hit.image; break; } }
  }
}
// Apply a cancellation email to an order's items. Returns 'full' (whole order cancelled) or 'partial'.
// Each email is applied once (re-reading never subtracts twice); the result is remembered per email.
function applyCancel(o, r) {
  o.cancels = o.cancels || {};
  const mid = r.messageId || r.subject + '|' + r.date;
  if (o.cancels[mid]) return o.cancels[mid];
  let kind = r.partial ? 'partial' : 'full';
  const live = (o.items || []).filter(i => qtyOf(i) > 0);
  if (r.items && r.items.length && live.length) {
    const sub = sum(o.items, i => (Number(i.price) || 0) * (qtyOf(i) + (Number(i.cancelledQty) || 0)));
    const ratio = sub > 0 && o.total != null ? Number(o.total) / sub : 1; // spreads tax/shipping across items
    let deduct = 0, matched = 0;
    for (const c of r.items) {
      const k = itemKey(c.name);
      const it = o.items.find(i => qtyOf(i) > 0 && (itemKey(i.name) === k || (k.length >= 12 && (itemKey(i.name).startsWith(k.slice(0, 16)) || k.startsWith(itemKey(i.name).slice(0, 16))))));
      if (!it) continue;
      const q = Math.min(qtyOf(it), Number(c.qty) || 1); if (!q) continue;
      it.qty = qtyOf(it) - q; it.cancelledQty = (Number(it.cancelledQty) || 0) + q; matched++;
      if (it.price != null) deduct += Number(it.price) * q * ratio;
    }
    if (matched) {
      kind = o.items.every(i => qtyOf(i) === 0) ? 'full' : 'partial';
      if (kind === 'partial' && deduct && o.total != null && !o.totalLocked) { deduct = Math.round(deduct * 100) / 100; o.total = Math.max(0, Math.round((Number(o.total) - deduct) * 100) / 100); o.cancelDeduct = Math.round(((Number(o.cancelDeduct) || 0) + deduct) * 100) / 100; }
    }
  }
  o.cancels[mid] = kind; return kind;
}
function applyEmail(r, accountLabel, opts) {
  // r = Parser.parseOrderEmail(...) result. opts.reapply = re-read an email we've seen before (rescan) to refresh dates/status.
  opts = opts || {};
  if (isIgnoredSender(r.from)) return { ignored: true };
  if (r.store === 'other' && !state.settings.trackUnknown) return { ignored: true };
  let o = r.orderNumber ? findOrder(r.orderNumber, r.store) : null;
  // Shipping / delivery emails often have only a tracking number - match those to the order that has it.
  if (!o) o = findByTracking(r.tracking);
  // A pre-order payment email ("update your payment" / "payment updated") belongs to the order you already have,
  // even when its email shows the order number differently - never make a second order out of it.
  if (!o && r.payment) o = matchPayOrder(r);
  let created = false;
  if (!o) {
    if (r.payment && !r.orderNumber) return { skipped: 'payment email for an order that isn’t in Kingpin' };
    if (!r.orderNumber) return { skipped: 'no order number' };
    const st0 = r.status === 'cancelled' && r.partial ? 'placed' : r.status;
    o = newOrder({ orderNumber: r.orderNumber, store: r.store, status: st0, orderDate: r.date, source: 'email', history: [] });
    if (r.payment) { o.status = 'confirmed'; o.preorder = true; }
    else if (st0 === r.status) o.history.push({ status: r.status, date: r.date, source: 'email', note: r.subject });
    if (r.status === 'delivered') o.deliveredAt = r.date;
    state.orders.push(o); created = true;
  }
  // which inbox(es) this order's emails came to (the dashboard can show one inbox or several)
  if (opts.inbox) { o.inboxIds = o.inboxIds || []; if (!o.inboxIds.includes(opts.inbox)) o.inboxIds.push(opts.inbox); }
  const seenBefore = !!r.messageId && o.messageIds.includes(r.messageId);
  if (seenBefore && !opts.reapply) return { order: o, created: false, changed: false };
  const before = o.status, beforeEta = o.eta;
  if (seenBefore) { const e0 = o.emails.find(e => e.messageId === r.messageId); if (e0) e0.status = r.status; }   // read again with a better reader
  if (!seenBefore) {
    if (r.messageId) o.messageIds.push(r.messageId);
    o.emails.push({ messageId: r.messageId, subject: r.subject, date: r.date, status: r.status, from: r.from, inbox: accountLabel || '' });
  }
  // Cancellation emails: work out whether the whole order or just some items were cancelled.
  let cancelKind = '';
  if (r.status === 'cancelled') { cancelKind = applyCancel(o, r); if (r.cancelReason) o.cancelReason = r.cancelReason; }
  if (r.payment) {
    // a payment step on the pre-order, not a status change ("Charge failed", "Payment updated")
    if (!o.history.some(h => h.status === 'pay' && h.kind === r.payment && h.date === r.date)) { o.history.push({ status: 'pay', kind: r.payment, date: r.date, source: 'email', note: r.subject }); o.history.sort((a, b) => String(a.date).localeCompare(String(b.date))); }
    if (created) o.statusAt = r.date;
  } else if (cancelKind === 'partial') {
    if (!o.history.some(h => h.status === 'partial' && h.date === r.date)) { o.history.push({ status: 'partial', date: r.date, source: 'email', note: r.subject }); o.history.sort((a, b) => String(a.date).localeCompare(String(b.date))); }
    if (created) o.statusAt = r.date;
  } else if (!created) {
    const rankNew = STATUS[r.status].r, rankOld = (STATUS[o.status] || STATUS.placed).r;
    const already = o.history.some(h => h.status === r.status && h.date === r.date);
    if (rankNew > rankOld || (rankNew === rankOld && r.status !== o.status && r.date >= (o.statusAt || ''))) { setStatus(o, r.status, r.date, 'email', r.subject); o.statusAt = r.date; }
    else if (!already) { o.history.push({ status: r.status, date: r.date, source: 'email', note: r.subject }); o.history.sort((a, b) => String(a.date).localeCompare(String(b.date))); }
  } else o.statusAt = r.date;
  if (r.store && r.store !== 'other' && (!o.store || o.store === 'other')) o.store = r.store;
  if (r.orderNumber && !o.orderNumber) o.orderNumber = r.orderNumber;
  // an older reader glued words onto the number ("…539ARE"): take the clean number from this email
  else if (r.orderNumber && o.orderNumber !== r.orderNumber) { const a = Parser.normOrderNo(o.orderNumber), b = Parser.normOrderNo(r.orderNumber); if (b.length >= 6 && a.startsWith(b) && /^[A-Z]+$/.test(a.slice(b.length))) o.orderNumber = r.orderNumber; }
  if (r.date && (!o.orderDate || r.date < o.orderDate)) o.orderDate = r.date;
  // pre-order emails: flag the order, remember the release date and every declined / paid payment email
  if (r.preorder && !o.preorder) o.preorder = true;
  if (r.releaseDate && (!o.releaseAt || r.date >= o.releaseAt)) { o.releaseDate = r.releaseDate; o.releaseAt = r.date; }
  if (r.payment === 'declined' || r.payment === 'paid') {
    o.payEvents = o.payEvents || [];
    if (!o.payEvents.some(e => (r.messageId && e.mid === r.messageId) || (e.kind === r.payment && e.date === r.date))) { o.payEvents.push({ kind: r.payment, date: r.date, subject: r.subject, mid: r.messageId || '', last4: r.last4 || '', deadline: r.payment === 'declined' ? r.payDeadline || '' : '' }); o.payEvents.sort((x, y) => String(x.date).localeCompare(String(y.date))); }
  }
  const payMail = !!r.payment && !created;
  if (r.total != null && r.status !== 'cancelled' && !payMail && (o.total == null || r.status === 'confirmed' && r.totalKind !== 'payment' && o.source === 'email' && !o.totalLocked)) o.total = Math.round((r.total - (Number(o.cancelDeduct) || 0)) * 100) / 100;
  if (r.items && r.items.length && r.status !== 'cancelled') mergeItems(o, r.items, r.status === 'confirmed' && !payMail);
  else if (r.items && r.items.length && cancelKind === 'full' && !o.items.length) o.items = r.items.map(i => Object.assign({}, i));
  if (r.to && !o.recipientEmail) o.recipientEmail = r.to;
  if (r.last4 && (!o.last4 || (r.payment === 'paid' && payMail))) o.last4 = r.last4; // an updated card replaces the old last 4
  if (r.name && !o.name) o.name = r.name;
  if (r.address && r.address.addr1 && !o.addr1) Object.assign(o, { addr1: r.address.addr1, addr2: r.address.addr2, city: r.address.city, state: r.address.state, zip: r.address.zip });
  if (r.address && r.address.name && !o.name) o.name = r.address.name;
  if (r.address && !o.addr1 && !o.city && r.address.city) Object.assign(o, { city: r.address.city, state: r.address.state || o.state });
  // The newest email wins for the arrival date (a shipping email beats the original estimate, even if read out of order).
  // Only a shipping email (shipped / out for delivery / ready for pickup) sets the real arrival date. The date in an
  // order confirmation is just the store's first guess, kept separately as "originally estimated".
  if (r.eta && ['shipped', 'out', 'ready'].includes(r.status) && !o.etaLocked && (!o.etaAt || r.date >= o.etaAt)) { o.eta = r.eta; o.etaEnd = r.etaEnd || ''; o.etaAt = r.date; o.etaFrom = r.subject; }
  else if (r.eta && (r.status === 'confirmed' || r.status === 'placed') && (!o.estAt || r.date >= o.estAt)) { o.estEta = r.eta; o.estEtaEnd = r.etaEnd || ''; o.estAt = r.date; o.estFrom = r.subject; }
  if (r.status === 'delivered') {
    const when = r.deliveredOn && r.deliveredOn !== dayKey(new Date(r.date)) ? r.deliveredOn + 'T12:00:00' : r.date;
    if (!o.deliveredAt || o.deliveredAt === o.eta || when < o.deliveredAt || !o.deliveredFromEmail) { o.deliveredAt = when; o.deliveredFromEmail = true; }
  }
  for (const t of r.tracking || []) if (!o.tracking.some(x => x.number === t.number)) o.tracking.push({ number: t.number, carrier: t.carrier });
  fillImages(o); autoLink(o); resolveHouse(o);
  o.updatedAt = Date.now();
  return { order: o, created, changed: created || before !== o.status || beforeEta !== o.eta, from: before };
}

// Find the order a payment email is about when its order number didn't match: same store and same account email,
// still open, placed before the email; the item, total and order number (one inside the other) break ties.
function matchPayOrder(r) {
  const when = r.date || new Date().toISOString(), to = normEmail(r.to || ''), no = Parser.normOrderNo(r.orderNumber || '');
  const itemWords = new Set((r.items || []).flatMap(i => String(i.name || '').toLowerCase().split(/\W+/).filter(w => w.length > 3)));
  let best = null, bestScore = 0;
  for (const o of state.orders) {
    if (isDead(o) || o.status === 'delivered' || (o.orderDate && o.orderDate > when)) continue;
    if (r.store && r.store !== 'other' && o.store && o.store !== 'other' && o.store !== r.store) continue;
    let sc = 0; const on = Parser.normOrderNo(o.orderNumber || '');
    if (no && on && no.length >= 5 && on.length >= 5 && (on.includes(no) || no.includes(on))) sc += 5;
    if (to && o.recipientEmail && normEmail(o.recipientEmail) === to) sc += 3;
    if (r.last4 && o.last4 && r.last4 === o.last4) sc += 1;
    if (r.total != null && o.total != null && Math.abs(r.total - o.total) < 0.02) sc += 2;
    if (itemWords.size && (o.items || []).some(i => String(i.name || '').toLowerCase().split(/\W+/).filter(w => itemWords.has(w)).length >= 2)) sc += 2;
    if (isPreorderOrder(o)) sc += 1;
    if (sc > bestScore || (sc === bestScore && best && String(o.orderDate) > String(best.orderDate))) { best = o; bestScore = sc; }
  }
  return bestScore >= 4 ? best : null;
}
// Words for one history entry, used by the order timeline and the dashboard's recent activity
function histLabel(h) {
  if (h.status === 'pay') return h.kind === 'declined' ? 'Pre-order charge failed — needs a new payment method' : h.kind === 'paid' ? 'Payment updated — charged, pre-order secured' : h.kind === 'fixed' ? 'You updated the payment method' : 'Pre-order card will be charged soon';
  if (h.status === 'partial') return 'Some items cancelled';
  return (STATUS[h.status] || {}).l || h.status;
}
function histColor(h) {
  if (h.status === 'pay') return h.kind === 'declined' ? '#ef5b5b' : h.kind === 'paid' ? '#3ecf8e' : h.kind === 'fixed' ? '#f5a524' : '#7c8cff';
  return h.status === 'partial' ? '#ef5b5b' : (STATUS[h.status] || STATUS.placed).c;
}
// Orders that a payment email made on its own (Kingpin 0.12.0 did this when it couldn't find the original).
// Removed before a re-read, which then attaches those emails to the original pre-order.
function dropPaymentOnlyOrders() {
  const only = o => o.source === 'email' && (o.emails || []).length && o.emails.every(e => ['declined', 'paid', 'reminder'].includes(Parser.paymentEvent(e.subject || '', ''))) && o.profileLink !== 'manual' && !o.notes;
  const n = state.orders.filter(only).length; if (n) state.orders = state.orders.filter(o => !only(o)); return n;
}

/* ================= shared order list ================= */
function orderMiniList(orders, opts) {
  if (!orders.length) return `<div class="empty sm">${esc((opts && opts.empty) || 'No orders.')}</div>`;
  return `<div class="list">${orders.map(o => `<div class="li click mini" data-order="${o.id}">
    <div class="mdate small muted">${fmtDate(o.orderDate)}</div>${thumb(orderImage(o), 'sm')}
    <div class="mmain"><div class="t2" title="${esc(orderTitle(o))}">${esc(shortTitle(o)) || '<span class="muted">Order ' + esc(o.orderNumber) + '</span>'}</div><div class="small muted ellipsis mmeta"><span class="mdate2">${fmtDate(o.orderDate)} · </span>${Parser.storeInfo(o.store).label} · #${esc(o.orderNumber || '—')}${o.name ? ' · ' + esc(o.name) : ''}</div></div>
    <div class="mend"><div class="mtot">${fmtMoney(o.total)}</div><div class="mst">${statusBadge(o.status)}${cancelChip(o)}</div></div></div>`).join('')}</div>`;
}
document.addEventListener('click', e => { const r = e.target.closest('[data-order]'); if (r && !r.closest('#profOrders') && !e.target.closest('input,button,a,select')) { const d = r.closest('dialog'); if (d && d.id !== 'dlgOrder') d.close(); openOrder(r.dataset.order); } });

/* ================= orders page ================= */
const OF = { q: '', status: 'all', store: '', profile: '', house: '', range: 'all', sort: 'date', dir: -1, page: 0 };
let oSelected = new Set(), oSelMode = false;
// Cards (pictures, progress bar) or Table — your pick is remembered on this device; phones start on cards
const oView = () => { try { const v = localStorage.getItem('crown.oview'); if (v === 'cards' || v === 'table') return v; } catch (_) { } return isCompact() ? 'cards' : 'table'; };
// where an order is, in words: "In transit · Arrives tomorrow"
function orderWhen(o) {
  const tk = todayKey(), rel = k => { const r = relDay(k); return /^(today|tomorrow|yesterday)$/i.test(r) ? r.toLowerCase() : fmtDate(k, { weekday: true }); };
  if (o.status === 'delivered') { const d = o.deliveredAt ? dayKey(toDate(o.deliveredAt)) : o.eta; return { cls: 's-delivered', step: 4, t: 'Delivered' + (d ? ' · ' + rel(d) : '') }; }
  if (isDead(o)) { const c = o.status === 'cancelled' && typeof cancelInfo === 'function' ? cancelInfo(o) : null; return { cls: 's-dead', step: 0, t: STATUS[o.status].l + (c ? ' · ' + CANCEL_KINDS[c.kind].l.toLowerCase() : '') }; }
  const late = o.eta && o.eta < tk;
  if (o.status === 'out') return { cls: 's-transit', step: 3, t: 'Out for delivery · arrives today' };
  if (o.status === 'ready') return { cls: 's-transit', step: 3, t: 'Ready for pickup' };
  if (o.status === 'shipped') return late ? { cls: 's-late', step: 3, t: 'Running late · was due ' + rel(o.eta) } : { cls: 's-transit', step: 3, t: 'In transit' + (o.eta ? ' · arrives ' + rel(o.eta) : '') };
  return { cls: 's-confirmed', step: 1, t: (o.status === 'confirmed' ? 'Confirmed' : 'Placed') + (o.eta && !late ? ' · arrives ' + rel(o.eta) : ' · waiting to ship') };
}
// phones: one slim row per order (picture · name · store and date · progress | price · status), so a screen shows ~8
const oPhone = () => window.matchMedia('(max-width:760px)').matches;
function orderRowHtml(o) {
  const w = orderWhen(o), img = orderImage(o), n = itemCount(o), tot = orderSpend(o) || Number(o.total) || 0;
  const sc = isDead(o) ? 'var(--danger)' : w.cls === 's-delivered' ? 'var(--ok)' : w.cls === 's-late' ? 'var(--warn)' : (STATUS[o.status] || STATUS.placed).c;
  const short = w.t.split(' · ')[0];
  const pre = typeof preChip === 'function' ? preChip(o) : '';
  return `<div class="ocard orow ${w.cls} ${oSelected.has(o.id) ? 'sel' : ''}" data-oid="${o.id}" style="--sc:${sc}"><span class="ocheck"></span>
    <div class="opic${img ? '' : ' none'}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '📦'}</div>
    <div class="omain"><div class="otitle">${esc(shortTitle(o)) || 'Order #' + esc(o.orderNumber || '—')}</div>
      <div class="ometa">${storeBadge(o.store)}<span>· ${esc(fmtDate(o.orderDate))}</span></div>
      <div class="oprog ${isDead(o) ? 'dead' : w.step === 4 ? 'done' : ''}">${[0, 1, 2, 3].map(i => `<i class="${isDead(o) ? (i === 0 ? 'on' : '') : i < w.step ? 'on' : ''}"></i>`).join('')}</div></div>
    <div class="oside"><div class="oprice">${fmtMoney(tot)}</div><div class="ostat2" title="${esc(w.t)}"><i></i>${esc(short)}</div>${pre}</div></div>`;
}
function orderCardHtml(o) {
  if (oPhone()) return orderRowHtml(o);
  const w = orderWhen(o), img = orderImage(o), n = itemCount(o), tot = orderSpend(o) || Number(o.total) || 0, h = houseById(o.houseId), p = profileById(o.profileId);
  const first = (o.items || [])[0], each = n === 1 && first && first.price != null ? null : (o.items || []).length === 1 && first && first.price != null ? Number(first.price) : null;
  const steps = ['Ordered', 'Shipped', 'In transit', 'Delivered'];
  return `<div class="ocard ${oSelected.has(o.id) ? 'sel' : ''}" data-oid="${o.id}"><span class="ocheck"></span>
    <div class="otop"><div class="opic${img ? '' : ' none'}">${img ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '📦'}</div>
      <div class="omain"><div class="otitle">${esc(shortTitle(o)) || 'Order #' + esc(o.orderNumber || '—')}</div><div class="ometa">${storeBadge(o.store)}<span class="mono">#${esc(o.orderNumber || '—')}</span><span>· ${esc(fmtDate(o.orderDate))}</span></div></div></div>
    <div class="hstack" style="gap:6px"><span class="ostat ${w.cls}"><i style="background:${(STATUS[o.status] || STATUS.placed).c}"></i>${esc(w.t)}</span>${typeof preChip === 'function' ? preChip(o) : ''}</div>
    ${isDead(o) ? '' : `<div class="oprog ${w.step === 4 ? 'done' : ''}">${steps.map((_, i) => `<i class="${i < w.step ? 'on' : ''}"></i>`).join('')}</div><div class="osteps">${steps.map((t, i) => `<span class="${i < w.step ? 'on' : ''}">${t}</span>`).join('')}</div>`}
    <div class="ofoot"><span class="oprice">${fmtMoney(tot)}</span><span class="ounit">${plural(n, 'unit')}${each != null ? ' · ' + fmtMoney(each) + ' ea' : n > 1 && tot ? ' · ' + fmtMoney(tot / n) + ' avg' : ''}</span><span class="owhere" title="${esc([h && houseLabel(h), p && p.name].filter(Boolean).join(' · '))}">${h ? '⌂ ' + esc(houseLabel(h)) : p ? esc(p.name || '') : ''}</span></div></div>`;
}
// The sidebar always opens the full, unfiltered list; filters only stick when you set them on the page itself.
function resetPageFilters(page) {
  if (page === 'orders') { Object.assign(OF, { q: '', status: 'all', store: '', profile: '', house: '', range: 'all', page: 0 }); oSelected.clear(); }
  if (page === 'profiles' && typeof issuesOnly !== 'undefined') { issuesOnly = false; pFilter = 'all'; }
  if (page === 'houses') HF.q = '';
  if (page === 'packages' && typeof PK !== 'undefined') { PK.q = ''; PK.f = ''; PK.limit = 120; }
}
function activeFilterText() {
  const f = [];
  if (OF.status !== 'all') f.push((STATUS_TABS.find(t => t[0] === OF.status) || [, OF.status])[1]);
  if (OF.store) f.push(Parser.storeInfo(OF.store).label);
  if (OF.profile) f.push(OF.profile === '__none' ? 'not linked to a profile' : 'profile ' + ((profileById(OF.profile) || {}).name || '?'));
  if (OF.house) f.push(OF.house === '__none' ? 'no address' : 'house ' + houseLabel(houseById(OF.house)));
  if (OF.range !== 'all') f.push((RANGE_OPTS.find(r => r[0] === OF.range) || [, OF.range])[1].toLowerCase());
  if (OF.q) f.push('search “' + OF.q + '”');
  return f;
}
const RANGE_OPTS = [['all', 'All time'], ['today', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year']];
function rangeBounds(r) {
  const now = new Date(), start = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (r === 'today') return [start(now), null];
  if (/^\d+$/.test(r)) return [new Date(start(now).getTime() - (Number(r) - 1) * 864e5), null];
  if (r === 'month') return [new Date(now.getFullYear(), now.getMonth(), 1), null];
  if (r === 'lastmonth') return [new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 1)];
  if (r === 'year') return [new Date(now.getFullYear(), 0, 1), null];
  return [null, null];
}
function inRange(iso, r) { const [a, b] = rangeBounds(r); const d = toDate(iso); if (!d) return r === 'all'; return (!a || d >= a) && (!b || d < b); }
const STATUS_TABS = [['all', 'All'], ['active', 'Active'], ['shipped', 'In transit'], ['delivered', 'Delivered'], ['cancelled', 'Cancelled']];
function statusTabMatch(o, t) { if (t === 'all') return true; if (t === 'active') return isActive(o); if (t === 'shipped') return inTransit(o); if (t === 'cancelled') return isDead(o); return o.status === t; }
function filteredOrders(ignoreStatus) {
  const q = OF.q.trim().toLowerCase();
  return state.orders.filter(o => {
    if (!ignoreStatus && !statusTabMatch(o, OF.status)) return false;
    if (OF.store && o.store !== OF.store) return false;
    if (OF.profile === '__none' ? o.profileId : OF.profile && o.profileId !== OF.profile) return false;
    if (OF.house === '__none' ? o.houseId : OF.house && o.houseId !== OF.house) return false;
    if (!inRange(o.orderDate, OF.range)) return false;
    if (!q) return true;
    const p = profileById(o.profileId);
    return [o.orderNumber, o.name, o.recipientEmail, orderAddr(o), o.notes, p && p.name, Parser.storeInfo(o.store).label, ...(o.items || []).map(i => i.name), ...(o.tracking || []).map(t => t.number)].some(v => String(v || '').toLowerCase().includes(q));
  });
}
function sortOrders(list) {
  const k = OF.sort, d = OF.dir;
  const val = o => ({ date: o.orderDate || '', store: Parser.storeInfo(o.store).label, no: o.orderNumber, item: orderTitle(o).toLowerCase(), total: Number(o.total) || 0, status: (STATUS[o.status] || {}).r || 0, profile: (profileById(o.profileId) || {}).name || '~', house: houseLabel(houseById(o.houseId)), eta: o.deliveredAt || o.eta || '' }[k]);
  return list.slice().sort((a, b) => { const x = val(a), y = val(b); return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * d; });
}
PAGES.orders = {
  render() {
    const pg = $('#pg-orders');
    const base = filteredOrders(true);
    const list = sortOrders(base.filter(o => statusTabMatch(o, OF.status)));
    for (const id of [...oSelected]) if (!state.orders.some(o => o.id === id)) oSelected.delete(id);
    // "All" leaves cancelled orders out unless you ask for them (they're one tap away, and in the Cancelled tab)
    const hideDead = state.settings.hideDead !== false && OF.status === 'all', deadN = hideDead ? list.filter(isDead).length : 0;
    const rows = hideDead ? list.filter(o => !isDead(o)) : list;
    const PER = 100, pages = Math.max(1, Math.ceil(rows.length / PER)); OF.page = clamp(OF.page, 0, pages - 1);
    const shown = rows.slice(OF.page * PER, OF.page * PER + PER);
    const stores = Array.from(new Set(state.orders.map(o => o.store))).sort();
    const usedHouses = state.houses.filter(h => houseOrders(h.id).length);
    const cols = [['date', 'Date'], ['store', 'Store'], ['no', 'Order #', 'c-no'], ['item', 'Items'], ['total', 'Total', 'right'], ['status', 'Status'], ['profile', 'Profile'], ['house', 'House'], ['eta', 'Arrives']];
    const unlinked = state.orders.filter(o => !o.profileId).length;
    pg.innerHTML = `<div class="pagehead"><h1>Orders</h1><span class="sub">${plural(list.length, 'order')} · ${fmtMoney(sum(list, orderSpend))} spent</span><div class="spacer"></div>
      ${(() => { const n = suggestedDuplicates().length + state.orders.filter(isSuspicious).length; return n ? `<button id="oClean" style="border-color:var(--warnLine);color:var(--warnText)">Clean up (${n})</button>` : ''; })()}
      <button id="oBot">Paste bot checkout</button><button id="oImp">Import</button><button id="oExp">Export</button>${trackingReady() ? '<button id="oTrack">Refresh tracking</button>' : ''}${state.orders.length ? '<button class="danger" id="oClearAll">Clear all orders</button>' : ''}<button class="primary" id="oAdd">+ Add order</button></div>
      ${(() => { const live = list.filter(o => !isDead(o)), si = stickInfo(list), arriving = live.filter(o => !['delivered'].includes(o.status) && o.eta && o.eta >= todayKey()).length; return list.length ? `<div class="hero ohero"><div class="hero-l">Spent${OF.range !== 'all' ? ' · ' + esc((RANGE_OPTS.find(r => r[0] === OF.range) || [, ''])[1].toLowerCase()) : ''}</div><div class="hero-v">${fmtMoney(sum(list, orderSpend))}</div><div class="hero-s">${plural(list.length, 'order')}${activeFilterText().length ? ' matching your filters' : ''}</div>
        <div class="hero-tiles"><div class="htile"><span>Units</span><b>${sum(live, itemCount)}</b><i>${plural(live.length, 'live order')}</i></div><div class="htile"><span>Went through</span><b>${si.rate == null ? '—' : si.rate + '%'}</b><i>${si.stuck} shipped${si.pending ? ' · ' + si.pending + ' pending' : ''}</i></div><div class="htile"><span>Arriving</span><b>${arriving}</b><i>${list.filter(o => o.status === 'delivered').length} delivered</i></div><div class="htile"><span>Cancelled</span><b>${si.dead}</b><i>${list.length ? Math.round(si.dead / list.length * 100) : 0}% of orders</i></div></div></div>` : ''; })()}
      <div class="toolbar"><div class="searchrow"><input class="search" data-search id="oQ" placeholder="Search order #, item, name, address, tracking…  ( / )" value="${esc(OF.q)}"><button class="phoneonly" id="oSelMode">${oSelMode || oSelected.size ? 'Done' : 'Select'}</button></div>
        <div class="pills" id="oRange">${[['today', 'Today'], ['7', '7D'], ['30', '30D'], ['90', '90D'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['all', 'All time']].map(([v, l]) => `<button class="chip ${OF.range === v ? 'on' : ''}" data-rg="${v}">${l}</button>`).join('')}</div>
        <div class="chips" id="oStatusTabs">${STATUS_TABS.map(([k, l]) => `<button class="chip ${OF.status === k ? 'on' : ''}" data-st="${k}">${l}<span class="n">${base.filter(o => statusTabMatch(o, k)).length}</span></button>`).join('')}</div></div>
      <div class="toolbar">
        <select id="oStore"><option value="">All stores</option>${stores.map(s => `<option value="${esc(s)}" ${OF.store === s ? 'selected' : ''}>${esc(Parser.storeInfo(s).label)}</option>`).join('')}</select>
        <select id="oProf"><option value="">All profiles</option><option value="__none" ${OF.profile === '__none' ? 'selected' : ''}>Not linked (${unlinked})</option>${state.profiles.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })).map(p => `<option value="${p.id}" ${OF.profile === p.id ? 'selected' : ''}>${esc(p.name || 'Untitled')}</option>`).join('')}</select>
        <select id="oHouse"><option value="">All houses</option><option value="__none" ${OF.house === '__none' ? 'selected' : ''}>No address</option>${usedHouses.map(h => `<option value="${h.id}" ${OF.house === h.id ? 'selected' : ''}>${esc(houseLabel(h))}</option>`).join('')}</select>
        ${OF.status === 'all' ? `<label class="check hidedead"><input type="checkbox" id="oHideDead" ${state.settings.hideDead !== false ? 'checked' : ''}> Hide cancelled${hideDead && deadN ? ` <span class="faint">(${deadN})</span>` : ''}</label>` : ''}
        ${OF.q || OF.store || OF.profile || OF.house || OF.range !== 'all' || OF.status !== 'all' ? '<button class="ghost sm" id="oReset">Reset filters</button>' : ''}
      </div>
      ${activeFilterText().length ? `<div class="note warn" style="margin:0 0 10px;display:flex;align-items:center;gap:10px"><span style="flex:1">Showing only: <b>${esc(activeFilterText().join(' · '))}</b> — ${list.length} of ${state.orders.length} orders</span><button class="sm" id="oReset2">Show all orders</button></div>` : ''}
      <div class="selbar" ${oSelected.size ? '' : 'hidden'}><strong>${oSelected.size} selected</strong><button class="sm primary" id="oEditSel">Edit selected</button>
        <select id="oSetStatus"><option value="">Set status…</option>${STATUSES.map(s => `<option value="${s.k}">${s.l}</option>`).join('')}</select>
        <select id="oSetProf"><option value="">Link to profile…</option><option value="__auto">Auto-match again</option><option value="__none">Unlink</option>${state.profiles.map(p => `<option value="${p.id}">${esc(p.name || 'Untitled')}</option>`).join('')}</select>
        <button class="sm danger" id="oDel">Delete</button><div class="spacer"></div><button class="sm ghost" id="oClear">Clear selection</button></div>
      <div class="hstack" style="margin:0 0 10px;justify-content:space-between"><div class="seg" id="oView"><button data-ov="cards" class="${oView() === 'cards' ? 'on' : ''}">Cards</button><button data-ov="table" class="${oView() === 'table' ? 'on' : ''}">Table</button><button data-ov="calendar">Calendar</button><button data-ov="houses">Houses</button></div>
        <select id="oSort" style="width:auto">${[['date', 'Newest first'], ['eta', 'Arriving soonest'], ['total', 'Biggest total'], ['status', 'Status'], ['store', 'Store']].map(([k, l]) => `<option value="${k}" ${OF.sort === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${oView() === 'cards' ? `<div class="olist ${oSelMode || oSelected.size ? 'selmode' : ''}">${shown.map(orderCardHtml).join('')}</div>${rows.length ? '' : list.length ? `<div class="empty">${plural(list.length, 'order')} here, all cancelled. <button class="sm" data-showdead>Show cancelled</button></div>` : `<div class="empty">${state.orders.length ? 'No orders match these filters.' : 'No orders yet. Connect an inbox on the <a href="#inboxes">Inboxes</a> page and Kingpin will pull them in automatically, or add / import / paste them here.'}</div>`}` : ''}
      <div class="tablewrap ${oSelMode || oSelected.size ? 'selmode' : ''}" ${oView() === 'cards' ? 'hidden' : ''}><table class="otable"><thead><tr><th class="cb"><input type="checkbox" title="Select all (⌘A / Ctrl+A) · Shift-click to select a range" id="oAll" ${shown.length && shown.every(o => oSelected.has(o.id)) ? 'checked' : ''} aria-label="Select all"></th>${cols.map(([k, l, c]) => `<th class="sort ${c || ''}" data-sort="${k}">${l}${OF.sort === k ? `<span class="arr">${OF.dir > 0 ? '▲' : '▼'}</span>` : ''}</th>`).join('')}<th class="c-trk">Tracking</th></tr></thead>
      <tbody>${shown.map(o => { const p = profileById(o.profileId), h = houseById(o.houseId); return `<tr data-oid="${o.id}" class="${oSelected.has(o.id) ? 'sel' : ''}">
        <td class="cb"><input type="checkbox" data-ocb="${o.id}" ${oSelected.has(o.id) ? 'checked' : ''} aria-label="Select"></td>
        <td class="c-date">${fmtDate(o.orderDate)}</td><td class="c-store">${storeBadge(o.store)}<div class="mono small faint c-no2">${esc(o.orderNumber || '')}</div></td><td class="mono small c-no">${esc(o.orderNumber || '—')}</td>
        <td class="c-item" style="max-width:320px" title="${esc((o.items || []).map(i => i.qty + '× ' + i.name).join('\n'))}"><div class="itemcell">${thumb(orderImage(o), 'sm')}<span class="ellipsis">${esc(shortTitle(o)) || '<span class="faint">—</span>'}</span></div></td>
        <td class="right c-tot">${fmtMoney(orderSpend(o) || o.total)}</td><td class="c-st">${statusBadge(o.status)}${cancelChip(o)}${typeof preChip === 'function' ? preChip(o) : ''}${cancelledCount(o) && !isDead(o) ? `<div class="small" style="color:var(--danger)">${cancelledCount(o)} item${cancelledCount(o) > 1 ? 's' : ''} cancelled</div>` : ''}</td>
        <td class="c-prof">${p ? esc(p.name || 'Untitled') : '<span class="faint dash">—</span>'}</td>
        <td class="ellipsis c-house" style="max-width:180px">${h ? esc(houseLabel(h)) : '<span class="faint dash">—</span>'}</td>
        <td class="c-eta ${!o.eta && o.status !== 'delivered' ? 'est' : ''}">${o.status === 'delivered' ? `<span style="color:var(--ok)">${fmtDate(o.deliveredAt || o.eta)}</span>` : isDead(o) ? '<span class="faint dash">—</span>' : o.eta ? (o.eta < todayKey() ? `<span style="color:var(--warn)" title="Past the expected date and no delivery email yet">${fmtDate(o.eta)} · late</span>` : `${fmtDate(o.eta)} <span class="faint small">${relDay(o.eta)}</span>`) : o.estEta ? `<span class="faint small" title="Not shipped yet — the order confirmation estimated this">not shipped · est. ${fmtDate(o.estEta)}</span>` : '<span class="faint dash">—</span>'}</td>
        <td class="c-trk">${(o.tracking || []).slice(0, 1).map(t => `<a href="${esc(t.live && t.live.publicUrl || Parser.trackingUrl(t.number, t.carrier))}" target="_blank" rel="noopener" class="small">${esc(t.carrier || 'Track')}</a>`).join('')}${o.tracking.length > 1 ? ` <span class="faint small">+${o.tracking.length - 1}</span>` : ''}</td></tr>`; }).join('')}</tbody></table>
      ${rows.length ? '' : list.length ? `<div class="empty">${plural(list.length, 'order')} here, all cancelled. <button class="sm" data-showdead>Show cancelled</button></div>` : `<div class="empty">${state.orders.length ? 'No orders match these filters.' : 'No orders yet. Connect an inbox on the <a href="#inboxes">Inboxes</a> page and Kingpin will pull them in automatically, or add / import / paste them here.'}</div>`}</div>
      ${pages > 1 ? `<div class="pager">Page ${OF.page + 1} of ${pages}<button class="sm" id="oPrev" ${OF.page ? '' : 'disabled'}>‹ Prev</button><button class="sm" id="oNext" ${OF.page < pages - 1 ? '' : 'disabled'}>Next ›</button></div>` : ''}`;
    const rr = () => PAGES.orders.render();
    $('#oQ').oninput = debounce(e => { OF.q = e.target.value; OF.page = 0; rr(); setTimeout(() => { const i = $('#oQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 160);
    $('#oRange').onclick = e => { const b = e.target.closest('[data-rg]'); if (b) { OF.range = b.dataset.rg; OF.page = 0; rr(); } };
    $('#oStatusTabs').onclick = e => { const b = e.target.closest('[data-st]'); if (b) { OF.status = b.dataset.st; OF.page = 0; rr(); } };
    $('#oStore').onchange = e => { OF.store = e.target.value; OF.page = 0; rr(); };
    if ($('#oHideDead')) $('#oHideDead').onchange = e => { state.settings.hideDead = e.target.checked; save(); OF.page = 0; rr(); };
    $$('#pg-orders [data-showdead]').forEach(b => b.onclick = () => { state.settings.hideDead = false; save(); rr(); });
    $('#oProf').onchange = e => { OF.profile = e.target.value; OF.page = 0; rr(); };
    $('#oHouse').onchange = e => { OF.house = e.target.value; OF.page = 0; rr(); };
    if ($('#oReset')) $('#oReset').onclick = () => { resetPageFilters('orders'); rr(); };
    if ($('#oReset2')) $('#oReset2').onclick = () => { resetPageFilters('orders'); rr(); };
    if ($('#oPrev')) $('#oPrev').onclick = () => { OF.page--; rr(); };
    if ($('#oNext')) $('#oNext').onclick = () => { OF.page++; rr(); };
    $$('#pg-orders th.sort').forEach(th => th.onclick = () => { const k = th.dataset.sort; if (OF.sort === k) OF.dir *= -1; else { OF.sort = k; OF.dir = ['date', 'total', 'eta', 'status'].includes(k) ? -1 : 1; } rr(); });
    $('#oView').onclick = e => { const b = e.target.closest('[data-ov]'); if (!b) return; const v = b.dataset.ov; if (v === 'calendar' || v === 'houses') { go(v); return; } try { localStorage.setItem('crown.oview', v); } catch (_) { } rr(); };
    $('#oSort').onchange = e => { OF.sort = e.target.value; OF.dir = e.target.value === 'eta' ? 1 : ['store'].includes(e.target.value) ? 1 : -1; rr(); };
    if (pg.querySelector('.olist')) pg.querySelector('.olist').onclick = e => { if (e.target.closest('a')) return; const c = e.target.closest('.ocard'); if (!c) return; const id = c.dataset.oid; if (oSelMode || oSelected.size) { oSelected.has(id) ? oSelected.delete(id) : oSelected.add(id); rr(); return; } openOrder(id); };
    $('#oAll').onchange = e => { shown.forEach(o => e.target.checked ? oSelected.add(o.id) : oSelected.delete(o.id)); rr(); };
    pg.querySelector('tbody').onclick = e => { const cb = e.target.dataset.ocb; if (cb) { e.target.checked ? oSelected.add(cb) : oSelected.delete(cb); rr(); return; } if (e.target.closest('a')) return; const tr = e.target.closest('tr'); if (!tr) return; if ((oSelMode || oSelected.size) && isCompact()) { const id = tr.dataset.oid; oSelected.has(id) ? oSelected.delete(id) : oSelected.add(id); rr(); return; } openOrder(tr.dataset.oid); };
    if ($('#oClear')) $('#oClear').onclick = () => { oSelected.clear(); rr(); };
    $('#oSelMode').onclick = () => { if (oSelMode || oSelected.size) { oSelMode = false; oSelected.clear(); } else oSelMode = true; rr(); };
    if ($('#oEditSel')) $('#oEditSel').onclick = () => meEditOrders();
    if ($('#oSetStatus')) $('#oSetStatus').onchange = e => { const s = e.target.value; if (!s) return; snapshot('set status'); state.orders.forEach(o => { if (oSelected.has(o.id) && o.status !== s) { setStatus(o, s, null, 'manual'); o.updatedAt = Date.now(); } }); save(); refresh(); toast(`Marked ${plural(oSelected.size, 'order')} ${STATUS[s].l.toLowerCase()}`, { undo: true }); };
    if ($('#oSetProf')) $('#oSetProf').onchange = e => { const v = e.target.value; if (!v) return; snapshot('link profile'); state.orders.forEach(o => { if (!oSelected.has(o.id)) return; if (v === '__auto') { o.profileLink = ''; autoLink(o); } else if (v === '__none') { o.profileId = ''; o.profileLink = ''; } else { o.profileId = v; o.profileLink = 'manual'; } resolveHouse(o); }); pruneHouses(); invalidateStats(); save(); refresh(); toast('Updated profile links', { undo: true }); };
    if ($('#oDel')) $('#oDel').onclick = async () => { const n = oSelected.size; if (!await ask(`Delete ${plural(n, 'order')}? If they came from email they won’t come back on the next sync.`)) return; snapshot('delete orders'); state.orders = state.orders.filter(o => !oSelected.has(o.id)); oSelected.clear(); pruneHouses(); save(); refresh(); toast(`Deleted ${plural(n, 'order')}`, { undo: true }); };
    $('#oAdd').onclick = () => openOrder(null);
    if ($('#oClearAll')) $('#oClearAll').onclick = clearAllOrders;
    if ($('#oClean')) $('#oClean').onclick = openCleanup;
    $('#oBot').onclick = openBotPaste; $('#oImp').onclick = openOrderImport; $('#oExp').onclick = () => exportOrders(list);
    if ($('#oTrack')) $('#oTrack').onclick = () => refreshAllTracking();
  },
};
// Wipe every order (and the houses they made) so they can be rebuilt cleanly from email. Undo-able right after.
async function clearAllOrders() {
  const n = state.orders.length; if (!n) return;
  if (!await ask(`Delete all ${plural(n, 'order')}?\n\nThis also clears houses that only came from orders (houses you nicknamed or wrote notes on are kept). Profiles, inboxes and settings stay.\n\nYou can undo right after.`)) return;
  snapshot('clear all orders');
  state.orders = []; state.houses = state.houses.filter(h => h.nickname || h.notes); state.unparsed = [];
  oSelected.clear(); invalidateStats(); save(); refresh();
  toast(`Cleared ${plural(n, 'order')}`, { undo: true });
  const accs = state.imapAccounts.filter(a => a.enabled !== false);
  if (SERVER && accs.length) setTimeout(async () => { if (await ask('Rebuild your orders from your email now?\n\nKingpin will re-read every order email and create fresh orders with totals, items, pictures and houses. (Choose Cancel to keep the list empty.)')) rereadAll(false); }, 400);
}
function exportOrders(list) {
  if (!list.length) { toast('Nothing to export'); return; }
  const rows = list.map(o => { const p = profileById(o.profileId), h = houseById(o.houseId); return { date: dayKey(toDate(o.orderDate) || new Date()), store: Parser.storeInfo(o.store).label, order_number: o.orderNumber, status: STATUS[o.status].l, total: o.total ?? '', items: (o.items || []).map(i => `${i.qty}x ${i.name}${i.price != null ? ' @ ' + i.price : ''}`).join(' | '), item_count: itemCount(o), profile: p ? p.name : '', link: o.profileLink || '', name: o.name, email: o.recipientEmail, address1: o.addr1, address2: o.addr2, city: o.city, state: o.state, zip: o.zip, house: h ? houseLabel(h) : '', eta: o.eta, delivered: o.deliveredAt ? dayKey(toDate(o.deliveredAt)) : '', tracking: (o.tracking || []).map(t => t.number).join(' '), card_last4: o.last4, notes: o.notes }; });
  download(`crown-orders-${stamp()}.csv`, toCSV(Object.keys(rows[0]), rows), 'text/csv'); toast(`Exported ${plural(list.length, 'order')}`);
}

/* ================= order dialog ================= */
let curOrder = null, ordTab = 'overview', ordIsNew = false;
function openOrder(id, tab) {
  ordIsNew = !id;
  const o = id ? state.orders.find(x => x.id === id) : newOrder();
  if (!o) return;
  curOrder = ordIsNew ? o : JSON.parse(JSON.stringify(o));
  ordTab = ordIsNew ? 'edit' : (tab || 'overview');
  renderOrderDlg(); openDlg('dlgOrder');
}
function renderOrderDlg() {
  const o = curOrder;
  $('#ordTitle').textContent = ordIsNew ? 'New order' : (Parser.storeInfo(o.store).label + ' #' + (o.orderNumber || '—'));
  $('#ordBadges').innerHTML = ordIsNew ? '' : statusBadge(o.status) + (o.source ? `<span class="badge">${esc({ email: 'from email', manual: 'added by you', bot: 'bot checkout', import: 'imported' }[o.source] || o.source)}</span>` : '');
  $('#ordTabs').innerHTML = ['overview', 'edit', 'emails'].filter(t => !ordIsNew || t === 'edit').map(t => `<button class="tab ${ordTab === t ? 'on' : ''}" data-tab="${t}">${{ overview: 'Overview', edit: 'Edit', emails: `Emails (${(o.emails || []).length})` }[t]}</button>`).join('');
  $('#ordDelete').hidden = ordIsNew; $('#ordSave').hidden = ordTab !== 'edit';
  const b = $('#ordBody');
  if (ordTab === 'overview') {
    const p = profileById(o.profileId), h = houseById(o.houseId);
    b.innerHTML = `<div class="cols2"><div>
      <div class="kv">
        <div class="k">Store</div><div>${storeBadge(o.store)}</div>
        <div class="k">Order #</div><div class="mono">${esc(o.orderNumber || '—')}</div>
        <div class="k">Placed</div><div>${fmtDT(o.orderDate)}</div>
        <div class="k">Total</div><div><b>${fmtMoney(o.total)}</b>${isDead(o) ? ' <span class="faint small">(not counted — ' + STATUS[o.status].l.toLowerCase() + ')</span>' : ''}</div>
        <div class="k">Status</div><div><select id="ovStatus" style="width:auto">${STATUSES.map(s => `<option value="${s.k}" ${o.status === s.k ? 'selected' : ''}>${s.l}</option>`).join('')}</select></div>
        <div class="k">Pre-order</div><div>${(() => { const real = state.orders.find(x => x.id === o.id) || o, ps = typeof payState === 'function' && isPreorderOrder(real) ? payState(real) : null; return `<label class="check"><input type="checkbox" id="ovPre" ${real.preorder || ps ? 'checked' : ''} ${(real.payEvents || []).some(e => e.kind === 'declined') ? 'disabled' : ''}> ${ps ? esc(PAY_STATES[ps.k].l) : 'This is a pre-order'}</label>${ps && ps.k === 'declined' ? '<button class="sm primary" id="ovPreFix" style="margin-top:6px">✓ I updated it</button>' : ps && ps.k === 'updated' ? '<button class="sm" id="ovPreUndo" style="margin-top:6px">Not updated yet</button>' : ''}`; })()}</div>
        ${o.status === 'cancelled' ? (() => { const real = state.orders.find(x => x.id === o.id) || o, c = cancelInfo(real); return `<div class="k">Cancelled for</div><div><select id="ovWhy" style="width:auto"><option value="">Auto — ${esc(CANCEL_KINDS[c.kind].l)}</option>${Object.entries(CANCEL_KINDS).map(([k, v]) => `<option value="${k}" ${o.cancelWhy === k ? 'selected' : ''}>${esc(v.l)}</option>`).join('')}</select>
          <div class="small faint" style="margin-top:3px">${o.cancelWhy ? 'Set by you' : esc(c.why)}${c.kind === 'limit' ? (c.caught ? ' · on a line 2 while the item got through on another address at this house — the jig didn’t get past the limit' : c.jig ? ' · this line 2 had already got it through, so it’s just maxed — expected' : ' · no line 2, so that’s expected — the house is maxed') : ''}</div></div>`; })() : ''}
${o.bot ? `        <div class="k">Bot checkout</div><div>${esc(botLabel(o.bot.bot))}${o.bot.mode ? ' · ' + esc(o.bot.mode) : ''}${o.bot.profile ? `<div class="small faint">profile “${esc(o.bot.profile)}”${o.bot.account ? ' · ' + esc(o.bot.account) : ''}${o.bot.at ? ' · ' + esc(fmtDT(o.bot.at)) : ''}</div>` : ''}</div>
` : ''}        <div class="k">${o.status === 'delivered' ? 'Delivered' : 'Arrives'}</div><div>${o.status === 'delivered' ? fmtDate(o.deliveredAt || o.eta, { weekday: true }) + (o.deliveredFromEmail || (o.tracking || []).some(t => t.live && t.live.status === 'delivered' && t.live.deliveredOn) ? '' : ' <span class="faint small">(estimated)</span>') : o.eta ? fmtDate(o.eta, { weekday: true }) + (o.etaEnd ? ' – ' + fmtDate(o.etaEnd, { weekday: true }) : '') + ` <span class="faint">${relDay(o.eta)}</span>` + (o.etaFrom ? `<div class="small faint ellipsis" title="${esc(o.etaFrom)}">${/ tracking$/.test(o.etaFrom) ? 'from ' + esc(o.etaFrom) + ' (live)' : 'from shipping email “' + esc(o.etaFrom) + '”'}</div>` : o.etaLocked ? '<div class="small faint">set by you</div>' : '') : isDead(o) ? '—' : `<span class="faint">Not shipped yet</span>`}
          ${o.estEta ? `<div class="small faint" title="${esc(o.estFrom || '')}">Original order said ${fmtDate(o.estEta, { weekday: true })}${o.estEtaEnd ? ' – ' + fmtDate(o.estEtaEnd, { weekday: true }) : ''}</div>` : ''}</div>
        <div class="k">Profile</div><div><select id="ovProf"><option value="">— Not linked —</option>${state.profiles.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true })).map(x => `<option value="${x.id}" ${x.id === o.profileId ? 'selected' : ''}>${esc(x.name || 'Untitled')}</option>`).join('')}</select>
          <div class="small faint" style="margin-top:3px">${o.profileId ? esc(LINK_LABEL[o.profileLink] || '') : 'Pick the profile that checked this out.'}${o.profileLink === 'manual' ? ' · <button class="linkbtn" id="ovAuto">auto-match instead</button>' : ''}</div></div>
        <div class="k">House</div><div>${h ? `<a href="#houses/${h.id}" data-closeorder>${esc(houseLabel(h))}</a>${o.houseVia === 'profile' ? ' <span class="faint small">(from the linked profile)</span>' : ''}` : '<span class="faint">No address yet</span>'}</div>
        <div class="k">Ship to</div><div>${esc(o.name || '')}${o.name ? '<br>' : ''}${esc(orderAddr(o)) || '<span class="faint">—</span>'}</div>
        <div class="k">Sent to</div><div>${esc(o.recipientEmail || '—')}</div>
        <div class="k">Card</div><div>${o.last4 ? '•••• ' + esc(o.last4) : '—'}</div>
      </div>
      <div class="section">Notes</div><textarea id="ovNotes" style="min-height:70px;font-family:inherit;font-size:13px" placeholder="Add a note…">${esc(o.notes)}</textarea>
    </div><div>
      <div class="section" style="margin-top:0">Items (${itemCount(o)}${cancelledCount(o) ? ' · ' + cancelledCount(o) + ' cancelled' : ''})</div>
      ${o.items.length ? `<div class="list">${o.items.map(i => `<div class="li">${thumb(i.image)}<div class="oiname" title="${esc(i.name)}"><b class="oiqty">${qtyOf(i)}×</b> ${esc(shortName(i.name))}${i.cancelledQty ? ` <span class="small" style="color:var(--bad,#ef5b5b)">· ${i.cancelledQty} cancelled</span>` : ''}</div><div class="muted oiprice">${i.price != null ? fmtMoney(i.price) + (qtyOf(i) + (Number(i.cancelledQty) || 0) > 1 ? ' <span class="faint small">ea</span>' : '') : ''}</div></div>`).join('')}</div>` : '<div class="faint small">No items detected. Add them on the Edit tab.</div>'}
      ${o.items.length && !isDead(o) ? `<div class="hstack" style="margin-top:8px;flex-wrap:wrap;gap:6px">${o.invAdded ? '<span class="small faint">✓ In inventory</span>' : `<button class="sm" id="ovInv">＋ Add to inventory</button>`}${state.settings.checkinSince && o.status === 'delivered' ? (orderCheckedIn(o) ? '<span class="small faint">· ✓ Checked in</span>' : '<button class="ghost sm" id="ovCi">Check in</button>') : ''}</div>` : ''}
      <div class="section">Tracking</div>
      ${o.tracking.length ? o.tracking.map((t, i) => `<div class="card" style="padding:10px 12px;margin-bottom:8px"><div class="hstack"><b>${esc(t.carrier || 'Carrier')}</b><a class="mono small" href="${esc(t.live && t.live.publicUrl || Parser.trackingUrl(t.number, t.carrier))}" target="_blank" rel="noopener">${esc(t.number)} ↗</a><div class="spacer"></div>${SERVER ? `<button class="sm" data-live="${i}">${t.live ? '↻ Refresh' : 'Live tracking'}</button>` : ''}</div>
        ${t.liveError && (!t.live || t.liveError.at > t.live.checkedAt) ? `<div class="small" style="margin-top:6px;color:var(--warn)">${esc(t.liveError.msg)}</div>` : ''}
        ${pkOrderBlock(o, t, i)}</div>`).join('') : `<div class="faint small">No tracking numbers yet — they’re added automatically from shipping emails.${trackingReady() ? '' : ' Add a 17TRACK key in Settings → Carrier tracking for live tracking.'}</div>`}
      <div class="section">Timeline</div>
      <div class="timeline">${o.history.length ? o.history.slice().reverse().map(hh => `<div class="tl" style="--c:${histColor(hh)}"><div><b>${esc(histLabel(hh))}</b> <span class="faint small">${fmtDT(hh.date)} · ${esc(hh.source)}</span></div>${hh.note ? `<div class="small muted ellipsis">${esc(hh.note)}</div>` : ''}</div>`).join('') : '<div class="faint small">No history yet.</div>'}</div>
    </div></div>`;
    if ($('#ovWhy')) $('#ovWhy').onchange = e => { const real = state.orders.find(x => x.id === o.id); snapshot('cancel reason'); real.cancelWhy = e.target.value; real.updatedAt = Date.now(); curOrder = JSON.parse(JSON.stringify(real)); invalidateStats(); save(); renderOrderDlg(); refresh(); };
    if ($('#ovPre')) $('#ovPre').onchange = e => { const real = state.orders.find(x => x.id === o.id); if (!real) return; snapshot('pre-order'); real.preorder = e.target.checked; real.updatedAt = Date.now(); curOrder = JSON.parse(JSON.stringify(real)); save(); renderOrderDlg(); refresh(); };
    const preSet = fixed => { const real = state.orders.find(x => x.id === o.id); if (!real) return; snapshot(fixed ? 'card updated' : 'card not updated'); markPayFixed(real, fixed); curOrder = JSON.parse(JSON.stringify(real)); save(); renderOrderDlg(); refresh(); };
    if ($('#ovPreFix')) $('#ovPreFix').onclick = () => preSet(true);
    if ($('#ovPreUndo')) $('#ovPreUndo').onclick = () => preSet(false);
    $('#ovStatus').onchange = e => { const real = state.orders.find(x => x.id === o.id); snapshot('change status'); setStatus(real, e.target.value, null, 'manual'); real.updatedAt = Date.now(); curOrder = JSON.parse(JSON.stringify(real)); save(); renderOrderDlg(); refresh(); };
    $('#ovProf').onchange = e => { const real = state.orders.find(x => x.id === o.id); snapshot('link profile'); real.profileId = e.target.value; real.profileLink = e.target.value ? 'manual' : ''; if (!e.target.value) autoLink(real); resolveHouse(real); pruneHouses(); curOrder = JSON.parse(JSON.stringify(real)); invalidateStats(); save(); renderOrderDlg(); refresh(); };
    if ($('#ovAuto')) $('#ovAuto').onclick = () => { const real = state.orders.find(x => x.id === o.id); real.profileLink = ''; real.profileId = ''; autoLink(real); resolveHouse(real); pruneHouses(); curOrder = JSON.parse(JSON.stringify(real)); invalidateStats(); save(); renderOrderDlg(); refresh(); };
    if ($('#ovInv')) $('#ovInv').onclick = () => { const real = state.orders.find(x => x.id === o.id); snapshot('add to inventory'); const n = addOrderToInventory(real); curOrder = JSON.parse(JSON.stringify(real)); save(); renderOrderDlg(); toast(`Added ${plural(n, 'unit')} to inventory`, { undo: true }); };
    if ($('#ovCi')) $('#ovCi').onclick = () => { const real = state.orders.find(x => x.id === o.id); checkIn(real, null, 'manual'); curOrder = JSON.parse(JSON.stringify(real)); save(); renderOrderDlg(); Alerts.run(); };
    $('#ovNotes').onchange = e => { const real = state.orders.find(x => x.id === o.id); real.notes = e.target.value; curOrder.notes = real.notes; save(); };
    $$('#ordBody [data-live]').forEach(btn => btn.onclick = () => liveTrack(o.id, +btn.dataset.live, btn));
    $$('#ordBody [data-closeorder]').forEach(a => a.onclick = () => closeDlg('dlgOrder'));
  } else if (ordTab === 'edit') {
    const v = k => esc(o[k] ?? '');
    const dt = toDate(o.orderDate) || new Date();
    b.innerHTML = `<div class="fgrid">
      <div><label>Store</label><select id="oeStore">${(String(o.store || '').startsWith('shop:') ? [Parser.storeInfo(o.store)] : []).concat(Parser.STORES.slice().sort((a, b) => a.key === 'other' ? 1 : b.key === 'other' ? -1 : a.label.localeCompare(b.label))).map(s => `<option value="${esc(s.key)}" ${o.store === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
      <div><label>Order #</label><input id="oeNo" value="${v('orderNumber')}"></div>
      <div><label>Status</label><select id="oeStatus">${STATUSES.map(s => `<option value="${s.k}" ${o.status === s.k ? 'selected' : ''}>${s.l}</option>`).join('')}</select></div>
      <div><label>Total ($)</label><input id="oeTotal" inputmode="decimal" value="${o.total ?? ''}"></div>
      <div><label>Order date</label><input id="oeDate" type="date" value="${dayKey(dt)}"></div>
      <div><label>Arrives (ETA)</label><input id="oeEta" type="date" value="${v('eta')}"></div>
      <div><label>Delivered on</label><input id="oeDel" type="date" value="${o.deliveredAt ? dayKey(toDate(o.deliveredAt)) : ''}"></div>
      <div><label>Card last 4</label><input id="oeL4" maxlength="4" inputmode="numeric" value="${v('last4')}"></div>
    </div>
    <div class="section">Shipping</div><div class="fgrid">
      <div class="s2"><label>Recipient name</label><input id="oeName" value="${v('name')}"></div><div class="s2"><label>Sent to email</label><input id="oeEmail" value="${v('recipientEmail')}"></div>
      <div class="s2"><label>Address 1</label><input id="oeA1" value="${v('addr1')}"></div><div class="s2"><label>Address 2</label><input id="oeA2" value="${v('addr2')}"></div>
      <div class="s2"><label>City</label><input id="oeCity" value="${v('city')}"></div><div><label>State</label><input id="oeState" value="${v('state')}"></div><div><label>ZIP</label><input id="oeZip" value="${v('zip')}"></div>
    </div>
    <div class="section">Items <span style="text-transform:none;letter-spacing:0;font-weight:400">— one per line: <code>2 x Item name | 49.99</code></span></div>
    <textarea id="oeItems" style="min-height:90px">${esc((o.items || []).map(i => `${qtyOf(i)} x ${i.name}${i.price != null ? ' | ' + i.price : ''}`).join('\n'))}</textarea>
    <div class="section">Tracking numbers <span style="text-transform:none;letter-spacing:0;font-weight:400">— one per line</span></div>
    <textarea id="oeTrk" style="min-height:60px">${esc((o.tracking || []).map(t => t.number).join('\n'))}</textarea>
    <div class="section">Notes</div><textarea id="oeNotes" style="min-height:60px;font-family:inherit;font-size:13px">${esc(o.notes)}</textarea>`;
  } else {
    b.innerHTML = (o.emails || []).length ? `<div class="list">${o.emails.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(m => `<div class="li"><div style="width:120px" class="small muted">${fmtDT(m.date)}</div><div style="flex:1;min-width:0"><div class="ellipsis">${esc(m.subject)}</div><div class="small faint ellipsis">${esc(m.from)}${m.inbox ? ' · ' + esc(m.inbox) : ''}</div></div>${statusBadge(m.status)}</div>`).join('')}</div>` : '<div class="empty sm">No emails for this order — it was added by hand, imported, or pasted from a bot.</div>';
  }
}
$('#ordTabs').onclick = e => { const t = e.target.closest('.tab'); if (!t) return; ordTab = t.dataset.tab; renderOrderDlg(); };
function parseItemsText(t) {
  return String(t || '').split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const m = l.match(/^(\d{1,4})\s*[x×]\s*(.+?)(?:\s*\|\s*\$?([\d,]+(?:\.\d{1,2})?))?$/i);
    if (m) return { qty: +m[1], name: m[2].trim(), price: m[3] != null ? Number(m[3].replace(/,/g, '')) : null };
    const m2 = l.match(/^(.+?)(?:\s*\|\s*\$?([\d,]+(?:\.\d{1,2})?))?$/);
    return { qty: 1, name: m2[1].trim(), price: m2[2] != null ? Number(m2[2].replace(/,/g, '')) : null };
  });
}
$('#ordSave').onclick = async () => {
  const o = curOrder; const g = id => $('#' + id).value.trim();
  const no = g('oeNo');
  const dupe = no && state.orders.find(x => x.id !== o.id && Parser.normOrderNo(x.orderNumber) === Parser.normOrderNo(no));
  if (dupe && !await ask(`Another order already has #${no}. Save anyway?`)) return;
  snapshot(ordIsNew ? 'add order' : 'edit order');
  const real = ordIsNew ? o : state.orders.find(x => x.id === o.id);
  const tot = g('oeTotal').replace(/[$,]/g, '');
  if (g('oeEta') !== (real.eta || '')) real.etaLocked = !!g('oeEta');
  const oldItemsText = (real.items || []).map(i => `${qtyOf(i)} x ${i.name}${i.price != null ? ' | ' + i.price : ''}`).join('\n');
  const itemsChanged = $('#oeItems').value.trim() !== oldItemsText.trim();
  const oldTotal = real.total;
  const newItems = itemsChanged ? parseItemsText($('#oeItems').value).map(n => { const was = (real.items || []).find(i => itemKey(i.name) === itemKey(n.name)); return was && was.image ? Object.assign(n, { image: was.image }) : n; }) : real.items;
  if (itemsChanged) real.itemsLocked = true;
  Object.assign(real, { store: g('oeStore'), orderNumber: no, total: tot === '' ? null : (Number.isFinite(Number(tot)) ? Math.round(Number(tot) * 100) / 100 : real.total), eta: g('oeEta'), last4: g('oeL4').replace(/\D/g, '').slice(-4), name: g('oeName'), recipientEmail: g('oeEmail').toLowerCase(), addr1: g('oeA1'), addr2: g('oeA2'), city: g('oeCity'), state: g('oeState').toUpperCase(), zip: g('oeZip'), notes: $('#oeNotes').value, items: newItems, updatedAt: Date.now() });
  if (real.total !== oldTotal) real.totalLocked = real.total != null;
  const dVal = g('oeDate'); if (dVal && dVal !== dayKey(toDate(real.orderDate) || new Date())) { const d = parseDay(dVal); const old = toDate(real.orderDate) || new Date(); d.setHours(old.getHours(), old.getMinutes()); real.orderDate = d.toISOString(); }
  const del = g('oeDel'); real.deliveredAt = del ? (dayKey(toDate(real.deliveredAt) || new Date(0)) === del ? real.deliveredAt : parseDay(del).toISOString()) : '';
  const nums = $('#oeTrk').value.split(/\s*\n\s*/).map(s => s.replace(/\s+/g, '').toUpperCase()).filter(Boolean);
  real.tracking = nums.map(n => real.tracking.find(t => t.number === n) || { number: n, carrier: Parser.detectCarrier(n) });
  const st = g('oeStatus'); if (st !== real.status || ordIsNew) setStatus(real, st, ordIsNew ? real.orderDate : null, 'manual');
  if (ordIsNew) state.orders.push(real);
  autoLink(real); resolveHouse(real); pruneHouses(); invalidateStats();
  save(); refresh(); toast(ordIsNew ? 'Order added' : 'Order saved', { undo: true });
  ordIsNew = false; curOrder = JSON.parse(JSON.stringify(real)); ordTab = 'overview'; renderOrderDlg();
};
$('#ordDelete').onclick = async () => { if (!await ask('Delete this order?')) return; snapshot('delete order'); state.orders = state.orders.filter(x => x.id !== curOrder.id); oSelected.delete(curOrder.id); pruneHouses(); closeDlg('dlgOrder'); save(); refresh(); toast('Order deleted', { undo: true }); };

/* ================= order import (CSV) ================= */
const O_ALIASES = {
  orderNumber: ['order', 'ordernumber', 'orderno', 'orderid', 'ordernum', 'order#', 'confirmation', 'confirmationnumber'],
  store: ['store', 'site', 'retailer', 'website', 'shop', 'merchant'],
  orderDate: ['date', 'orderdate', 'time', 'timestamp', 'placed', 'placedat', 'createdat', 'checkouttime'],
  total: ['total', 'price', 'amount', 'ordertotal', 'cost', 'spent', 'totalprice'],
  status: ['status', 'orderstatus', 'state_'],
  recipientEmail: ['email', 'account', 'recipient', 'recipientemail', 'accountemail'],
  profile: ['profile', 'profilename', 'checkoutprofile'],
  item: ['product', 'item', 'items', 'productname', 'itemname', 'sku', 'description', 'title'],
  qty: ['qty', 'quantity', 'count'],
  tracking: ['tracking', 'trackingnumber', 'trackingno', 'tracking#'],
  name: ['recipientname', 'shipname', 'fullname', 'customer', 'customername'],
  addr1: ['address', 'address1', 'addressline1', 'street', 'shippingaddress'],
  addr2: ['address2', 'addressline2', 'apt', 'unit'],
  city: ['city'], state: ['state', 'province'], zip: ['zip', 'zipcode', 'postal', 'postalcode'],
  eta: ['eta', 'arrives', 'estimateddelivery', 'deliverydate'],
  notes: ['notes', 'note', 'comment'],
};
const O_MAP = {}; for (const [k, arr] of Object.entries(O_ALIASES)) arr.forEach(a => O_MAP[norm(a)] = k);
let oimp = null;
function openOrderImport() { $('#oimpText').value = ''; oimpAnalyze(); openDlg('dlgOrderImport'); }
function oimpAnalyze() {
  const rows = parseDelimited($('#oimpText').value);
  if (rows.length < 2) { oimp = null; $('#oimpPreview').textContent = rows.length ? 'Add at least one data row under the headers.' : ''; $('#oimpMap').innerHTML = ''; $('#oimpGo').disabled = true; return; }
  const headers = rows[0].map(h => String(h).trim()); const map = headers.map(h => O_MAP[norm(h)] || null);
  oimp = { map, rows: rows.slice(1) };
  $('#oimpPreview').innerHTML = `<b>${rows.length - 1}</b> rows found. Column matching:`;
  $('#oimpMap').innerHTML = headers.map((h, i) => `<span class="badge ${map[i] ? '' : 'bad'}">${esc(h)} → ${esc(map[i] || 'ignored')}</span>`).join('');
  $('#oimpGo').disabled = !map.includes('orderNumber') && !map.includes('item');
  if ($('#oimpGo').disabled) $('#oimpPreview').innerHTML += ' <span style="color:var(--danger)">Needs at least an order number or product column.</span>';
}
$('#oimpText').oninput = oimpAnalyze;
$('#oimpFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('#oimpText').value = await f.text(); e.target.value = ''; oimpAnalyze(); };
function statusFromText(s) { s = String(s || '').toLowerCase(); if (!s) return ''; for (const st of STATUSES) if (new RegExp('\\b' + st.k + '\\b').test(s) && st.k !== 'out' || s.includes(st.l.toLowerCase())) return st.k; if (/cancel/.test(s)) return 'cancelled'; if (/ship|transit/.test(s)) return 'shipped'; if (/success|placed|checked/.test(s)) return 'placed'; return Parser.classifyStatus(s) || ''; }
function storeFromText(s) { if (!s) return 'other'; const k = Parser.STORES.find(x => x.key === norm(s) || norm(x.label) === norm(s)); return k ? k.key : Parser.detectStore('', String(s), ''); }
function profileByName(n) { n = String(n || '').trim().toLowerCase(); if (!n) return null; return state.profiles.find(p => String(p.name || '').trim().toLowerCase() === n) || null; }
$('#oimpGo').onclick = () => {
  if (!oimp) return; snapshot('import orders'); let added = 0, updated = 0;
  for (const r of oimp.rows) {
    const v = {}; oimp.map.forEach((k, i) => { if (k && String(r[i] ?? '').trim() !== '') v[k] = String(r[i]).trim(); });
    if (!v.orderNumber && !v.item) continue;
    let o = v.orderNumber ? findOrder(v.orderNumber, v.store ? storeFromText(v.store) : '') : null;
    const isNew = !o;
    if (!o) o = newOrder({ source: 'import', history: [] });
    if (v.orderNumber) o.orderNumber = v.orderNumber;
    if (v.store) o.store = storeFromText(v.store);
    if (v.orderDate) { const d = toDate(v.orderDate) || new Date(v.orderDate); if (d && !Number.isNaN(d.getTime())) o.orderDate = d.toISOString(); }
    if (v.total && (isNew || o.total == null)) { const t = Number(v.total.replace(/[$,]/g, '')); if (Number.isFinite(t)) o.total = t; }
    if (v.item && !o.items.length) o.items = [{ name: v.item, qty: Number(v.qty) || 1, price: o.total != null && (Number(v.qty) || 1) ? Math.round(o.total / (Number(v.qty) || 1) * 100) / 100 : null }];
    for (const k of ['recipientEmail', 'name', 'addr1', 'addr2', 'city', 'state', 'zip', 'notes']) if (v[k] && !o[k]) o[k] = k === 'recipientEmail' ? v[k].toLowerCase() : v[k];
    if (v.eta) { const d = toDate(v.eta); if (d) o.eta = dayKey(d); }
    if (v.tracking) v.tracking.split(/[\s,;]+/).filter(Boolean).forEach(n => { n = n.toUpperCase(); if (!o.tracking.some(t => t.number === n)) o.tracking.push({ number: n, carrier: Parser.detectCarrier(n) }); });
    const st = statusFromText(v.status) || (isNew ? 'placed' : '');
    if (st && (isNew || STATUS[st].r >= STATUS[o.status].r)) setStatus(o, st, isNew ? o.orderDate : null, 'import');
    const p = profileByName(v.profile); if (p) { o.profileId = p.id; o.profileLink = 'manual'; }
    o.updatedAt = Date.now();
    if (isNew) { state.orders.push(o); added++; } else updated++;
    autoLink(o); resolveHouse(o);
  }
  invalidateStats(); closeDlg('dlgOrderImport'); save(); refresh(); toast(`Imported ${plural(added, 'new order')}${updated ? `, updated ${updated}` : ''}`, { undo: true });
};

/* ================= bot checkout paste ================= */
const BOT_KEYS = {
  store: ['site', 'store', 'retailer', 'website', 'module', 'shop'], item: ['product', 'item', 'product name', 'items', 'name', 'title'], price: ['price', 'total', 'amount', 'cost', 'order total'],
  profile: ['profile', 'profile name', 'billing profile', 'profiles'], order: ['order', 'order number', 'order #', 'order id', 'order no', 'order#', 'confirmation'],
  email: ['email', 'account', 'account email'], qty: ['qty', 'quantity'], size: ['size', 'variant', 'sku'],
};
const BOT_LOOKUP = {}; for (const [k, arr] of Object.entries(BOT_KEYS)) arr.forEach(a => BOT_LOOKUP[norm(a)] = k);
function parseBotText(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.replace(/[*_`|>]+/g, '').replace(/^[\s:•\-]+/, '').trim());
  const recs = []; let cur = {};
  const push = () => { if (cur.item || cur.order || cur.profile) recs.push(cur); cur = {}; };
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i]; if (!L) continue;
    let key = null, val = null;
    const m = L.match(/^([A-Za-z #]{2,22}?)\s*[:\-–]\s*(.+)$/);
    if (m && BOT_LOOKUP[norm(m[1])]) { key = BOT_LOOKUP[norm(m[1])]; val = m[2].trim(); }
    else if (BOT_LOOKUP[norm(L)] && i + 1 < lines.length) {
      let j = i + 1; while (j < lines.length && !lines[j]) j++;
      if (j < lines.length && !BOT_LOOKUP[norm(lines[j])]) { key = BOT_LOOKUP[norm(L)]; val = lines[j]; i = j; }
    } else if (/success|checked out|checkout (complete|success)|order placed/i.test(L) && Object.keys(cur).length) { push(); continue; }
    if (!key) continue;
    if (cur[key] != null) push();
    cur[key] = val;
  }
  push();
  return recs.map(r => {
    const price = r.price ? Number(String(r.price).replace(/[^0-9.]/g, '')) : null;
    const orderNo = r.order ? (String(r.order).match(/[A-Z0-9][A-Z0-9\-]{4,}/i) || [''])[0] : '';
    return { store: r.store ? storeFromText(r.store) : 'other', storeText: r.store || '', item: r.item ? r.item + (r.size && !/^\d{6,}$/.test(r.size) ? ' — ' + r.size : '') : '', price: Number.isFinite(price) ? price : null, qty: Number(r.qty) || 1, profileName: r.profile || '', profile: profileByName(r.profile), order: orderNo, email: r.email || '' };
  });
}
let botRecs = [];
function openBotPaste() { $('#botText').value = ''; botPreview(); openDlg('dlgBot'); }
function botPreview() {
  botRecs = parseBotText($('#botText').value);
  $('#botGo').disabled = !botRecs.length;
  $('#botPreview').innerHTML = botRecs.length ? `<div class="small muted" style="margin-bottom:6px">Found ${plural(botRecs.length, 'checkout')}:</div><div class="list">${botRecs.map(r => { const ex = r.order && findOrder(r.order, r.store); return `<div class="li"><div style="flex:1;min-width:0"><div class="ellipsis">${esc(r.item || '(no product)')}</div><div class="small muted">${storeBadge(r.store)} ${r.order ? '#' + esc(r.order) : ''} · ${r.price != null ? fmtMoney(r.price) : 'no price'} · ${typeof acoClientForProfile === 'function' && acoClientForProfile(r.profileName) ? '👥 ACO · ' + esc(acoClientForProfile(r.profileName).name) : r.profile ? '✓ ' + esc(r.profile.name) : r.profileName ? `<span style="color:var(--warn)">profile “${esc(r.profileName)}” not found</span>` : 'no profile'}</div></div><span class="badge">${typeof acoClientForProfile === 'function' && acoClientForProfile(r.profileName) ? 'client checkout' : ex ? 'links to existing order' : 'new order'}</span></div>`; }).join('')}</div>` : ($('#botText').value.trim() ? '<div class="note warn">Couldn’t find any checkout details. Make sure the paste includes labels like Product, Price, Profile or Order.</div>' : '');
}
$('#botText').oninput = debounce(botPreview, 150);
$('#botGo').onclick = () => {
  snapshot('bot checkouts'); let added = 0, linked = 0, aco = 0;
  for (const r of botRecs) {
    // a client's profile: log it under ACO for that client, never as your own order
    const cl = typeof acoClientForProfile === 'function' ? acoClientForProfile(r.profileName) : null;
    if (cl) { const id = 'paste:' + (r.order || uid()); if (!(state.acoCheckouts || []).some(k => k.botId === id || (r.order && k.order === r.order))) { state.acoCheckouts.push({ id: uid(), clientId: cl.id, src: 'paste', botId: id, at: new Date().toISOString(), store: r.store, item: r.item || 'Item', qty: r.qty, price: r.price != null ? Math.round(r.price / r.qty * 100) / 100 : null, profile: r.profileName, bot: '', order: r.order || '', image: '', status: 'success', invoiceId: '', note: 'Pasted', createdAt: Date.now(), updatedAt: Date.now() }); aco++; } continue; }
    let o = r.order ? findOrder(r.order, r.store) : null;
    if (!o) { o = newOrder({ orderNumber: r.order, store: r.store, source: 'bot', history: [] }); setStatus(o, 'placed', o.orderDate, 'bot', 'Pasted bot checkout'); state.orders.push(o); added++; } else linked++;
    if (r.item && !o.items.length) o.items = [{ name: r.item, qty: r.qty, price: r.price != null ? Math.round(r.price / r.qty * 100) / 100 : null }];
    if (r.price != null && o.total == null) o.total = r.price;
    if (r.store !== 'other' && o.store === 'other') o.store = r.store;
    if (r.email && !o.recipientEmail) o.recipientEmail = r.email.toLowerCase();
    if (r.profile) { o.profileId = r.profile.id; o.profileLink = 'manual'; if (!o.addr1 && r.profile.shipAddr1) { Object.assign(o, { name: shipName(r.profile), addr1: r.profile.shipAddr1, addr2: r.profile.shipAddr2, city: r.profile.shipCity, state: r.profile.shipState, zip: r.profile.shipZip }); } }
    o.updatedAt = Date.now(); autoLink(o); resolveHouse(o);
  }
  invalidateStats(); closeDlg('dlgBot'); save(); refresh(); toast(`Added ${plural(added, 'order')}${linked ? `, linked ${linked} existing` : ''}${aco ? ` · ${plural(aco, 'client checkout')} to ACO` : ''}`, { undo: true });
};

/* ================= houses ================= */
const HF = { q: '', sort: 'orders', who: (() => { try { return localStorage.getItem('crown.hwho') || 'ok'; } catch { return 'ok'; } })() };
function houseStats(h) {
  const os = houseOrders(h.id);
  const tally = list => { const names = {}, units = {}, profs = {}; list.forEach(o => { if (o.name) names[o.name] = (names[o.name] || 0) + 1; if (o.addr2) units[o.addr2] = (units[o.addr2] || 0) + 1; if (o.profileId) profs[o.profileId] = (profs[o.profileId] || 0) + 1; }); return { names, units, profs }; };
  const all = tally(os), ok = tally(os.filter(isStuck)); const { names, units, profs } = all;
  const by = {}; STATUSES.forEach(s => by[s.k] = 0); os.forEach(o => by[o.status] = (by[o.status] || 0) + 1);
  const last = os.reduce((a, o) => o.orderDate > a ? o.orderDate : a, '');
  return { os, n: os.length, spent: sum(os, orderSpend), active: os.filter(isActive).length, delivered: by.delivered, dead: by.cancelled + by.refunded, by, names, units, profs, all, ok, last };
}
PAGES.houses = {
  render(arg) {
    if (arg) return renderHouse(arg);
    const pg = $('#pg-houses'); const q = HF.q.trim().toLowerCase();
    let hs = state.houses.map(h => ({ h, s: houseStats(h) })).filter(x => x.s.n || x.h.nickname || x.h.notes);
    const total = hs.length;
    if (q) hs = hs.filter(({ h, s }) => [h.nickname, houseAddr(h), ...Object.keys(s.names), ...Object.keys(s.units)].some(v => String(v || '').toLowerCase().includes(q)));
    const sorters = { orders: (a, b) => b.s.n - a.s.n, spent: (a, b) => b.s.spent - a.s.spent, active: (a, b) => b.s.active - a.s.active || b.s.n - a.s.n, recent: (a, b) => String(b.s.last).localeCompare(String(a.s.last)), az: (a, b) => houseLabel(a.h).localeCompare(houseLabel(b.h), undefined, { numeric: true }) };
    hs.sort(sorters[HF.sort] || sorters.orders);
    const noAddr = state.orders.filter(o => !o.houseId).length;
    pg.innerHTML = `<div class="pagehead"><h1>Houses</h1><span class="sub">${plural(total, 'house')} · grouped by street address only — apt, unit and line 2 ignored</span></div>
      <div class="toolbar"><input class="search" data-search id="hQ" placeholder="Search address, name, unit…  ( / )" value="${esc(HF.q)}">
      <div class="chips">${[['orders', 'Most orders'], ['spent', 'Most spent'], ['active', 'Most active'], ['recent', 'Newest'], ['az', 'A–Z']].map(([k, l]) => `<button class="chip ${HF.sort === k ? 'on' : ''}" data-hs="${k}">${l}</button>`).join('')}</div></div>
      ${noAddr ? `<div class="note" style="margin:0 0 12px">${plural(noAddr, 'order')} ${noAddr === 1 ? 'has' : 'have'} no shipping address yet, so ${noAddr === 1 ? 'it isn’t' : 'they aren’t'} in a house. Addresses come from order confirmation emails. <a href="#orders" data-nohouse>See them</a></div>` : ''}
      ${hs.length ? `<div class="housegrid">${hs.map(({ h, s }) => `<div class="house" data-house="${h.id}">
        <div class="t ellipsis">${esc(houseLabel(h))}</div><div class="a ellipsis">${esc(h.nickname ? houseAddr(h) : [h.city, [h.state, h.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '))}</div>
        <div class="stats"><div><b>${s.n}</b>orders</div><div><b>${fmtMoney(s.spent, true)}</b>spent</div><div><b>${s.active}</b>active</div><div><b>${Object.keys((HF.who === 'all' ? s.all : s.ok).names).length}</b>names</div></div>
        <div class="bar">${STATUSES.filter(st => s.by[st.k]).map(st => `<span title="${st.l}: ${s.by[st.k]}" style="width:${s.by[st.k] / s.n * 100}%;background:${st.c}"></span>`).join('')}</div>
        <div class="small faint" style="margin-top:8px">${s.last ? 'Last order ' + fmtDate(s.last) : ''}</div></div>`).join('')}</div>` : `<div class="empty">${total ? 'No houses match.' : 'No houses yet. Houses are created automatically from the shipping address on your order emails.'}</div>`}`;
    $('#hQ').oninput = debounce(e => { HF.q = e.target.value; PAGES.houses.render(); const i = $('#hQ'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 160);
    pg.querySelector('.toolbar .chips').onclick = e => { const b = e.target.closest('[data-hs]'); if (b) { HF.sort = b.dataset.hs; PAGES.houses.render(); } };
    pg.onclick = e => { const c = e.target.closest('[data-house]'); if (c) go('houses', c.dataset.house); };
  },
};
function renderHouse(id) {
  const pg = $('#pg-houses'); const h = houseById(id);
  pg.onclick = null;
  if (!h) { pg.innerHTML = `<div class="empty">That house no longer exists. <a href="#houses">Back to houses</a></div>`; return; }
  const s = houseStats(h);
  const groups = [['Active', s.os.filter(isActive)], ['Delivered', s.os.filter(o => o.status === 'delivered')], ['Cancelled & refunded', s.os.filter(isDead)]];
  const chipsOf = obj => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, n]) => `<span class="badge">${esc(k)} <span class="faint">${n}</span></span>`).join(' ') || '<span class="faint small">None</span>';
  const others = state.houses.filter(x => x.id !== h.id && houseOrders(x.id).length);
  const W = HF.who === 'all' ? s.all : s.ok;
  pg.innerHTML = `<div class="pagehead"><button class="ghost sm" data-nav="houses">‹ Houses</button><h1>${esc(houseLabel(h))}</h1><span class="sub">${esc(houseAddr(h))}</span><div class="spacer"></div>
    <button id="hNick">${h.nickname ? 'Rename' : 'Give it a nickname'}</button>
    <select id="hMerge" style="width:auto"><option value="">Merge into…</option>${others.map(x => `<option value="${x.id}">${esc(houseLabel(x))}</option>`).join('')}</select></div>
    <div class="kpis">
      <div class="kpi"><div class="l">Orders</div><div class="v">${s.n}</div><div class="d">${sum(s.os.filter(o => !isDead(o)), itemCount)} items</div></div>
      <div class="kpi"><div class="l">Spent</div><div class="v">${fmtMoney(s.spent)}</div></div>
      <div class="kpi"><div class="l">Active</div><div class="v">${s.active}</div></div>
      <div class="kpi"><div class="l">Delivered</div><div class="v">${s.delivered}</div></div>
      <div class="kpi"><div class="l">Cancelled</div><div class="v">${s.dead}</div><div class="d">${(() => { const si = stickInfo(s.os); return si.rate == null ? (si.pending ? si.pending + ' pending' : '') : si.rate + '% stick rate' + (si.pending ? ' · ' + si.pending + ' pending' : ''); })()}</div></div>
    </div>
    <div class="toolbar" style="margin-bottom:8px"><span class="small muted">Names, line 2 and profiles from</span><div class="chips" id="hWho">${[['ok', 'Successful orders'], ['all', 'All orders']].map(([k, l]) => `<button class="chip ${HF.who === k ? 'on' : ''}" data-who="${k}">${l}</button>`).join('')}</div><span class="small faint">${HF.who === 'ok' ? 'shipped or delivered only' : 'includes cancelled and pending'}</span></div>
    <div class="cols3" style="margin-bottom:14px">
      <div class="card"><h3>Names used</h3>${chipsOf(W.names)}</div>
      <div class="card"><h3>Units / line 2 used</h3>${chipsOf(W.units)}</div>
      <div class="card"><h3>Profiles</h3>${Object.keys(W.profs).length ? Object.entries(W.profs).sort((a, b) => b[1] - a[1]).map(([pid, n]) => { const p = profileById(pid); return p ? `<button class="chip" data-prof="${pid}">${esc(p.name || 'Untitled')} <span class="n">${n}</span></button>` : ''; }).join(' ') : '<span class="faint small">No linked profiles</span>'}</div>
    </div>
    <div class="card" style="margin-bottom:14px"><h3>Notes</h3><textarea id="hNotes" style="min-height:60px;font-family:inherit;font-size:13px" placeholder="Gate code, who lives here, drop-off notes…">${esc(h.notes || '')}</textarea></div>
    ${groups.map(([l, os]) => `<div class="card" style="margin-bottom:14px"><h3>${l} <span class="badge">${os.length}</span><span class="spacer"></span>${os.length ? fmtMoney(sum(os, o => isDead(o) ? Number(o.total) || 0 : orderSpend(o))) : ''}</h3>${orderMiniList(os.sort((a, b) => String(b.orderDate).localeCompare(String(a.orderDate))), { empty: 'None' })}</div>`).join('')}`;
  $('#hNick').onclick = async () => { const n = await askText('Nickname for this house', h.nickname || '', { placeholder: 'Leave empty to use the address' }); if (n === null) return; h.nickname = n.trim(); save(); refresh(); };
  $('#hNotes').onchange = e => { h.notes = e.target.value; save(); };
  $('#hMerge').onchange = async e => {
    const to = houseById(e.target.value); if (!to) return;
    if (!await ask(`Move all ${plural(s.n, 'order')} from “${houseLabel(h)}” into “${houseLabel(to)}”? Future emails for this address will go there too.`)) { e.target.value = ''; return; }
    snapshot('merge houses'); s.os.forEach(o => o.houseId = to.id); to.keys = Array.from(new Set([...(to.keys || []), ...(h.keys || [])]));
    if (h.notes) to.notes = [to.notes, h.notes].filter(Boolean).join('\n');
    if (!to.discord && h.discord) to.discord = h.discord;
    state.houses = state.houses.filter(x => x.id !== h.id); save(); go('houses', to.id); toast('Houses merged', { undo: true });
  };
  pg.querySelectorAll('[data-prof]').forEach(b => b.onclick = () => openProfile(b.dataset.prof));
  $('#hWho').onclick = e => { const b = e.target.closest('[data-who]'); if (!b) return; HF.who = b.dataset.who; try { localStorage.setItem('crown.hwho', HF.who); } catch {} const y = window.scrollY; renderHouse(id); window.scrollTo(0, y); };
}
