/* Kingpin - Raffles. Target and Pokémon Center now sell big releases by drawing: you enter, and if you're picked you get an
   email ("You've been selected", "You're invited…") with a deadline to check out. Email sync picks those up here, per
   account, with a countdown, the checkout button from the email, and an alert — and clears each one once its order arrives. */
'use strict';
const RF = { tab: 'won', q: '', timer: 0 };
const rfList = () => (state.raffles = state.raffles || []);
const rfKey = (store, to, product) => [store, String(to || '').toLowerCase().trim(), String(product || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').slice(0, 6).join(' ')].join('|');

// one raffle email → the raffle list (an entry, then a win or a loss for the same account + item)
function rfRecord(r, inboxLabel) {
  const L = rfList(), now = Date.now();
  if (L.some(x => (x.mids || []).includes(r.messageId))) return null;
  const at = Date.parse(r.sentAt) || now;
  const key = rfKey(r.store, r.to, r.product);
  // the same drawing for the same account: the newest email decides (entered → won / lost)
  const nm = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const same = (a, b) => { a = nm(a); b = nm(b); if (!a || !b) return true; const n = Math.min(a.length, b.length); return n >= 10 && a.slice(0, n) === b.slice(0, n); };   // “…Game: Sca” = “…Game: Scarlet & Violet…”
  const to = String(r.to || '').toLowerCase();
  let x = L.find(y => y.key === key) || L.find(y => y.store === r.store && y.to === to && Math.abs(y.at - at) < 30 * 864e5 && y.state === 'entered' && same(y.product, r.product));
  const fresh = !x;
  if (!x) { x = { id: uid(), key, store: r.store, to: String(r.to || '').toLowerCase(), product: r.product, state: r.state, at, mids: [], createdAt: now }; L.unshift(x); }
  if (at >= (x.at || 0) || x.state === 'entered') { x.state = r.state; x.at = at; }
  if (r.product && (!x.product || r.product.length > x.product.length || (x.cut && !r.cut)) && !x.renamed) { x.product = r.product; x.cut = !!r.cut; }
  if (r.image && !x.image) x.image = r.image;
  if (r.deadline) x.deadline = r.deadline;
  if (r.link) x.link = r.link; if (r.code) x.code = r.code;
  x.subject = r.subject; x.inbox = inboxLabel || x.inbox || ''; x.mids.push(r.messageId); x.updatedAt = now;
  if (L.length > 1000) L.length = 1000;
  if (x.state === 'won' && (fresh || !x.notified) && !x.done && (!x.deadline || x.deadline > now)) {
    x.notified = now;
    if (typeof addNotif === 'function') addNotif('raffle', `Raffle won — ${rfStoreLabel(x)}${x.deadline ? ' · check out ' + rfLeft(x.deadline, true) : ''}`, [x.product, x.to].filter(Boolean).join(' · '), 'raffles', 'raffle:' + x.id);
  }
  return x;
}
const rfStoreLabel = x => (Parser.storeInfo(x.store) || {}).label || x.store;
// "2h 14m left" / "by Sat 10:00 AM" / "ended"
function rfLeft(ms, short) {
  const d = ms - Date.now();
  if (d <= 0) return 'ended';
  const m = Math.round(d / 6e4), h = Math.floor(m / 60), dd = Math.floor(h / 24);
  const left = dd >= 2 ? `${dd} days` : h >= 1 ? `${h}h ${m % 60}m` : `${m} min`;
  return short ? `in ${left}` : `${left} left`;
}
const rfWhen = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// the account / profile the raffle was sent to
const rfAccount = x => (state.accounts || []).find(a => a.store === x.store && String(a.email || '').toLowerCase() === x.to) || (state.accounts || []).find(a => String(a.email || '').toLowerCase() === x.to);
const rfProfile = x => { const a = rfAccount(x); return (a && a.profileId && profileById(a.profileId)) || state.profiles.find(p => String(p.email || '').toLowerCase() === x.to); };
// an order from that store to that email after the win = checked out
function rfOrderFor(x) {
  return state.orders.find(o => o.store === x.store && normEmail(o.recipientEmail || o.email || '') === normEmail(x.to) && (Date.parse(o.orderDate) || o.createdAt || 0) >= x.at - 36e5);
}
function rfStatus(x) {
  if (x.state === 'lost') return 'lost';
  if (x.state === 'entered') return 'entered';
  if (x.done === 'skip') return 'skipped';
  if (x.done || x.orderId) return 'bought';
  if (x.deadline && x.deadline < Date.now()) return 'missed';
  return 'todo';
}
// orders that came in since: tick the win off by itself
function rfAutoDone() {
  let n = 0;
  for (const x of rfList()) if (x.state === 'won' && !x.done && !x.orderId) { const o = rfOrderFor(x); if (o) { x.orderId = o.id; x.done = 'ordered'; x.updatedAt = Date.now(); n++; } }
  return n;
}
const rfTodo = () => rfList().filter(x => rfStatus(x) === 'todo').sort((a, b) => (a.deadline || 9e15) - (b.deadline || 9e15));

// reminders as the deadline gets close (2 hours and 30 minutes before)
function rfReminders() {
  if (typeof addNotif !== 'function') return;
  for (const x of rfTodo()) {
    if (!x.deadline) continue;
    const left = x.deadline - Date.now();
    for (const [lim, tag] of [[30 * 6e4, '30m'], [2 * 36e5, '2h']]) if (left > 0 && left <= lim && !(x.reminded || []).includes(tag)) {
      x.reminded = (x.reminded || []).concat(tag);
      addNotif('raffle', `${rfLeft(x.deadline)} to check out — ${rfStoreLabel(x)}`, [x.product, x.to].filter(Boolean).join(' · '), 'raffles', `raffle:${x.id}:${tag}`);
      save(); break;
    }
  }
}

/* ---------- the page ---------- */
PAGES.raffles = {
  render() {
    const pg = $('#pg-raffles'); if (!pg) return;
    if (rfAutoDone()) save();
    setTimeout(rfFixNames, 300);
    const all = rfList(), q = RF.q.trim().toLowerCase();
    const groups = { won: all.filter(x => rfStatus(x) === 'todo'), done: all.filter(x => ['bought', 'skipped'].includes(rfStatus(x))), missed: all.filter(x => rfStatus(x) === 'missed'), entered: all.filter(x => x.state === 'entered'), lost: all.filter(x => x.state === 'lost') };
    groups.won.sort((a, b) => (a.deadline || 9e15) - (b.deadline || 9e15));
    const tabs = [['won', 'To check out'], ['entered', 'Entered'], ['done', 'Checked out'], ['missed', 'Missed'], ['lost', 'Not picked']];
    if (RF.tab === 'pkc') RF.tab = 'won';
    let list = groups[RF.tab] || [];
    if (q) list = list.filter(x => [x.product, x.to, rfStoreLabel(x), (rfProfile(x) || {}).name, x.code].join(' ').toLowerCase().includes(q));
    const soon = groups.won.filter(x => x.deadline && x.deadline - Date.now() < 2 * 36e5).length;
    pg.innerHTML = `<div class="pagehead"><h1>Raffles</h1><span class="sub">${groups.won.length ? `<b style="color:var(--warn)">${plural(groups.won.length, 'win')} to check out</b>${soon ? ` · ${soon} ending within 2 hours` : ''}` : 'Wins from Target, Pokémon Center and other drawings land here'}</span><div class="spacer"></div><button id="rfAdd">+ Add by hand</button></div>
      <div class="toolbar"><input class="search" data-search id="rfQ" placeholder="Search item, email, profile…  ( / )" value="${esc(RF.q)}">
        <div class="chips" id="rfTabs">${tabs.map(([k, l]) => `<button class="chip ${RF.tab === k ? 'on' : ''}" data-rt="${k}">${l}<span class="n">${groups[k].length}</span></button>`).join('')}</div></div>
      ${list.length ? `<div class="rflist">${list.map(rfCard).join('')}</div>` : `<div class="empty"><div class="big">🎟️</div><b>${RF.tab === 'won' ? 'No raffle wins waiting' : 'Nothing here yet'}</b><div class="small muted" style="max-width:460px;margin:6px auto 0">${RF.tab === 'won' ? 'When a store emails one of your accounts that it was picked — “You’ve been selected”, “You’re invited”, an invite code — it shows up here with the deadline and a button to check out, and you get an alert. Email sync reads them from your inboxes.' : ''}</div></div>`}`;
    pg.querySelectorAll('[data-rt]').forEach(b => b.onclick = () => { RF.tab = b.dataset.rt; this.render(); });
    $('#rfQ').oninput = debounce(e => { RF.q = $('#rfQ').value; this.render(); setTimeout(() => { const i = $('#rfQ'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }); }, 200);
    $('#rfAdd').onclick = rfAddByHand;
    pg.querySelectorAll('[data-rfact]').forEach(b => b.onclick = e => { e.stopPropagation(); rfAct(b.dataset.rfact, b.dataset.id); });
    clearInterval(RF.timer);
    RF.timer = setInterval(() => { if (!$('#pg-raffles') || $('#pg-raffles').hidden) { clearInterval(RF.timer); return; } $('#pg-raffles').querySelectorAll('[data-left]').forEach(el => { const ms = +el.dataset.left; el.textContent = rfLeft(ms); el.classList.toggle('urgent', ms - Date.now() < 2 * 36e5); }); }, 30000);
  },
};
function rfCard(x) {
  const st = rfStatus(x), p = rfProfile(x), a = rfAccount(x), o = x.orderId && state.orders.find(y => y.id === x.orderId);
  const urgent = st === 'todo' && x.deadline && x.deadline - Date.now() < 2 * 36e5;
  const name = x.product || x.subject || 'Drawing';
  return `<div class="card rfcard ${st}" data-rf="${x.id}">
    <button class="ghost sm rfx" data-rfact="del" data-id="${x.id}" title="Remove from the list" aria-label="Remove">✕</button>
    <div class="rfhead">${x.image ? `<img class="rfimg" src="${esc(x.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <div class="rftitle">${storeBadge(x.store)}<b class="rfprod">${esc(name)}${x.cut ? '…' : ''}</b>
        ${x.cut ? `<div class="small" style="color:var(--warn)">${esc(rfStoreLabel(x))} cut this name short in the email. <button class="linkbtn" data-rfact="rename" data-id="${x.id}">Name it</button></div>` : `<button class="linkbtn small rfren" data-rfact="rename" data-id="${x.id}">Rename</button>`}
        ${x.subject && x.subject !== name ? `<div class="small faint rfsubj">Email: “${esc(x.subject)}”</div>` : ''}</div></div>
    <div class="rfmeta small">
      <div><span class="muted">Account</span> <span class="mono">${esc(x.to || '—')}</span>${a ? ' <span class="faint">· login saved</span>' : ''}</div>
      ${p ? `<div><span class="muted">Profile</span> ${esc(p.name)}${p.cardNumber ? ` · <span class="mono">•••• ${esc(String(p.cardNumber).slice(-4))}</span>` : ''}</div>` : ''}
      ${x.code ? `<div><span class="muted">Code</span> <b class="mono">${esc(x.code)}</b> <button class="linkbtn" data-rfact="code" data-id="${x.id}">copy</button></div>` : ''}
      <div><span class="muted">${st === 'entered' ? 'Entered' : st === 'lost' ? 'Result' : 'Picked'}</span> ${esc(rfWhen(x.at))}</div>
    </div>
    ${st === 'todo' ? `<div class="rfdead ${urgent ? 'urgent' : ''}">${x.deadline ? `<span class="rfleft" data-left="${x.deadline}">${rfLeft(x.deadline)}</span><span class="small muted">check out by ${esc(rfWhen(x.deadline))}</span>` : `<span class="small muted">No deadline in the email — check it soon.</span> <button class="linkbtn small" data-rfact="deadline" data-id="${x.id}">Set one</button>`}</div>` : ''}
    ${st === 'bought' ? `<div class="small" style="color:var(--good)">✓ ${o ? `Ordered — <a href="#orders" data-rfact="order" data-id="${x.id}">#${esc(o.orderNumber || '')}</a>` : 'Checked out'}</div>` : st === 'missed' ? `<div class="small" style="color:var(--danger)">Deadline passed ${esc(rfWhen(x.deadline))}</div>` : st === 'skipped' ? '<div class="small muted">Skipped</div>' : ''}
    <div class="rfacts">
      ${st === 'todo' ? `${x.link ? `<a class="btn primary sm" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Check out ↗</a>` : `<a class="btn primary sm" href="${esc((Parser.storeInfo(x.store) || {}).url || ('https://www.' + ((Parser.storeInfo(x.store) || {}).domains || ['google.com'])[0]))}" target="_blank" rel="noopener noreferrer">Go to ${esc(rfStoreLabel(x))} ↗</a>`}
        ${a && a.password ? `<button class="sm" data-rfact="login" data-id="${x.id}">Copy login</button>` : ''}
        <button class="sm" data-rfact="done" data-id="${x.id}">Checked out</button><button class="sm ghost" data-rfact="skip" data-id="${x.id}">Skip</button>`
      : `${['bought', 'skipped', 'missed'].includes(st) && x.state === 'won' ? `<button class="sm ghost" data-rfact="undo" data-id="${x.id}">Back to “to check out”</button>` : ''}`}
    </div></div>`;
}
async function rfAct(act, id) {
  const x = rfList().find(y => y.id === id); if (!x) return;
  if (act === 'code') return copyText(x.code, 'Code');
  if (act === 'rename') { const v = await askText('What item is this?', x.product || '', { placeholder: 'e.g. Pokémon TCG: Mega Evolution Ascended Heroes Elite Trainer Box', ok: 'Save' }); if (!v || !v.trim()) return; x.product = v.trim(); x.cut = false; x.renamed = true; }
  if (act === 'login') { const a = rfAccount(x); return copyText(`${a.email}:${a.password}`, 'Login'); }
  if (act === 'order') { const o = state.orders.find(y => y.id === x.orderId); if (o && typeof openOrder === 'function') { go('orders'); setTimeout(() => openOrder(o.id), 120); } return; }
  if (act === 'deadline') {
    const v = await askText('When does checkout close?', '', { placeholder: 'e.g. Dec 6 10am CT · tomorrow 9pm · 24 hours', ok: 'Set' }); if (!v) return;
    const ms = Parser.raffleDeadline(/^(by|until|in|within)\b/i.test(v) ? v : (/^\d+\s*(h|hours?|d|days?|m|min)/i.test(v) ? 'within ' + v : 'by ' + v.replace(/^tomorrow\b/i, rfWhen(Date.now() + 864e5).replace(/,.*$/, ''))), new Date().toISOString());
    if (!ms) { toast('Couldn’t read that — try “Dec 6 10am CT” or “24 hours”'); return; }
    x.deadline = ms; x.reminded = [];
  }
  if (act === 'done') { x.done = 'manual'; }
  if (act === 'skip') { x.done = 'skip'; }
  if (act === 'undo') { x.done = ''; x.orderId = ''; x.undone = true; }
  if (act === 'del') { if (!await ask('Remove this raffle from the list?')) return; state.raffles = rfList().filter(y => y !== x); }
  x.updatedAt = Date.now(); save(); PAGES.raffles.render(); if (typeof renderNav === 'function') renderNav();
}
async function rfAddByHand() {
  const to = await askText('Which account was picked?', '', { placeholder: 'account email', ok: 'Next' }); if (!to) return;
  const product = await askText('What item?', '', { placeholder: 'e.g. 30th Celebration Ultra-Premium Collection', ok: 'Next' });
  const storeK = (await askText('Which store?', 'Pokémon Center', { ok: 'Next' }) || '').trim();
  const sk = (Parser.STORES.find(s => s.label.toLowerCase() === storeK.toLowerCase() || s.key === storeK.toLowerCase().replace(/[^a-z]/g, '')) || {}).key || 'pokemoncenter';
  const dl = await askText('Checkout deadline (optional)', '', { placeholder: 'e.g. Dec 6 10am CT · 24 hours', ok: 'Add' });
  const ms = dl ? Parser.raffleDeadline(/^\d+\s*(h|hours?|d|days?)/i.test(dl) ? 'within ' + dl : 'by ' + dl, new Date().toISOString()) : 0;
  rfRecord({ state: 'won', store: sk, product: product || '', deadline: ms, link: '', code: '', sentAt: new Date().toISOString(), subject: 'Added by hand', to: to.trim(), messageId: 'manual:' + uid() }, 'by hand');
  RF.tab = 'won'; save(); PAGES.raffles.render();
}
let rfFixing = false;
async function rfFixNames() {
  if (rfFixing || typeof api !== 'function') return;
  const todo = rfList().filter(x => !x.fixed && !x.renamed && (x.mids || []).some(m => m && !/^manual:/.test(m)) && (!x.image || x.cut || /(\.{2,}|…)$/.test(x.product || '') || (x.product || '').length < 40)).slice(0, 12);
  if (!todo.length) return;
  const accs = (state.imapAccounts || []).filter(a => a.enabled !== false && a.host && a.user); if (!accs.length) return;
  rfFixing = true; let changed = 0;
  try {
    for (const x of todo) {
      x.fixed = Date.now();
      const mid = (x.mids || []).filter(m => m && !/^manual:/.test(m)).slice(-1)[0];
      const order = accs.slice().sort((a, b) => ((b.label || b.user) === x.inbox) - ((a.label || a.user) === x.inbox));
      for (const a of order) {
        try {
          const s = await api('/api/imap/search', { account: accPayload(a), messageId: mid }); if (!s.uids || !s.uids.length) continue;
          const b = await api('/api/imap/bodies', { account: accPayload(a), uids: s.uids.slice(0, 1), maxBytes: 300000 });
          const m = (b.messages || [])[0]; if (!m) continue;
          const r = Parser.raffleInfo(Object.assign({}, m, { messageId: mid }));
          if (r) { if (r.product && (r.product.length > (x.product || '').length || (x.cut && !r.cut) || /(\.{2,}|…)$/.test(x.product || ''))) { x.product = r.product; x.cut = !!r.cut; changed++; } else if (r.cut) { x.cut = true; changed++; } if (r.image && !x.image) { x.image = r.image; changed++; } if (r.link && !x.link) x.link = r.link; }
          break;
        } catch (_) { }
      }
    }
  } finally { rfFixing = false; save(); if (changed && $('#pg-raffles') && !$('#pg-raffles').hidden) PAGES.raffles.render(); }
}
// the number on the Raffles tab and in the sidebar
function rfBadge() { return rfTodo().length; }
setInterval(() => { if (typeof cryptoKey !== 'undefined' && cryptoKey && state.raffles && state.raffles.length) rfReminders(); }, 60000);
// Home: wins waiting, soonest deadline first
(function () {
  const P = PAGES.dashboard; if (!P || P.__rf) return; const r0 = P.render; P.__rf = true;
  P.render = function () {
    const out = r0.apply(this, arguments);
    const pg = $('#pg-dashboard'), head = pg && pg.querySelector('.pagehead'), todo = rfTodo();
    if (head && todo.length && !pg.querySelector('.rfbanner')) {
      const x = todo[0];
      head.insertAdjacentHTML('afterend', `<div class="card rfbanner"><div style="flex:1;min-width:200px"><b>🎟️ ${plural(todo.length, 'raffle win')} to check out</b><div class="small muted">${esc(rfStoreLabel(x))} · ${esc(x.product || x.to)}${x.deadline ? ` · <b>${esc(rfLeft(x.deadline))}</b>` : ''}</div></div><button class="primary sm" id="rfGo">Open Raffles</button></div>`);
      $('#rfGo').onclick = () => { RF.tab = 'won'; go('raffles'); };
    }
    return out;
  };
})();
