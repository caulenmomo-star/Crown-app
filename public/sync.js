/* Kingpin - email sync engine, auto-sync, notifications, live tracking. */
'use strict';
const READER_VER = 11; // 11: cancellations that only say so inside the email (Costco), 5: cancellation reasons, 6-8: pre-order payments (declined / updated, linked to the original order), 9: Menards, 10: which inbox each order came to
let syncing = false, syncTimer = null, syncNextAt = 0;
const syncingIds = new Set(), syncProgress = {};
const MAX_SEEN = 40000;
// Online, every request signs in to the mailbox again, so use bigger batches and more at once.
const batchSize = () => CLOUD ? 30 : 20, parallel = () => CLOUD ? 6 : 3;
let seenSet = null, seenArr = null;
function seen() { if (!seenSet || seenArr !== state.seenIds) { seenSet = new Set(state.seenIds); seenArr = state.seenIds; } return seenSet; }
function markSeen(id) {
  if (!id || seen().has(id)) return;
  state.seenIds.push(id); seenSet.add(id);
  if (state.seenIds.length > MAX_SEEN) { state.seenIds.splice(0, state.seenIds.length - MAX_SEEN); seenSet = null; }
}
function addUnparsed(m, reason, store) {
  if (state.unparsed.some(u => u.messageId === m.messageId)) return;
  if (!Parser.looksLikeOrderMail(m.subject, store || Parser.detectStore(m.from, m.subject, ''))) return; // promos etc. never get listed
  if (isIgnoredSender(m.from)) return;
  state.unparsed.unshift({ messageId: m.messageId, subject: m.subject || '(no subject)', from: m.from || '', date: m.date || '', reason });
  if (state.unparsed.length > 200) state.unparsed.length = 200;
}
function softRefresh() {
  const a = document.activeElement;
  if (a && $('#main').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) renderNav(); else refresh();
}
function setSyncStat() {
  const el = $('#syncStat'); if (!el) return;
  const accs = state.imapAccounts.filter(a => a.enabled !== false);
  let kind = '', text = 'Email sync off';
  if (!SERVER && state.imapAccounts.length) { kind = 'warn'; text = 'Email sync needs the helper'; }
  else if (syncing) { kind = 'busy'; text = 'Syncing email…'; }
  else if (accs.length) {
    const bad = accs.filter(a => a.lastResult && a.lastResult.error);
    const last = Math.max(0, ...accs.map(a => a.lastSync || 0));
    if (bad.length) { kind = 'bad'; text = plural(bad.length, 'inbox') + ' need attention'; }
    else { kind = last ? 'ok' : 'warn'; text = last ? 'Email synced ' + ago(last) : 'Not synced yet'; }
  }
  el.innerHTML = `<span class="dot ${kind}"></span><span class="ellipsis">${esc(text)}</span>`;
  const sd = $('#syncDot'); if (sd) { sd.className = 'sdot ' + kind; }
  const sb = $('#syncNowNav'); if (sb) { sb.title = text; sb.classList.toggle('spin', kind === 'busy'); }
  el.style.cursor = 'pointer'; el.onclick = () => go('inboxes');
}
setInterval(() => { if (cryptoKey) setSyncStat(); }, 30000);
let progressTimer = 0;
function showProgress() { if (progressTimer) return; progressTimer = setTimeout(() => { progressTimer = 0; if (route.page === 'inboxes' && cryptoKey) PAGES.inboxes.render(); }, 250); }

/* Which stores an inbox reads. a.stores: [] or missing = every store. A sync can also be for just some stores (the
   manual "Sync now" asks). Each store remembers how far through the inbox it has been read (a.storeUid; a.allUid for
   "every store"), so a store left out of one sync is caught up the next time it's included - nothing is missed. */
const inboxStores = a => (a.stores && a.stores.length ? a.stores.slice() : null);
const storeWanted = (sel, key) => !sel || sel.includes(key) || (String(key).startsWith('shop:') && sel.includes('__shopify')) || (key === 'other' && sel.includes('__other'));
function storeLabel(k) { if (k === '__shopify') return 'Any Shopify store'; if (k === '__other') return 'Other stores'; const s = Parser.STORES.find(x => x.key === k); return s ? s.label : k; }
const trackedWanted = (tracked, key) => !tracked || tracked.has(key) || (String(key).startsWith('shop:') && tracked.has('__shopify'));
// Order emails a store selection left unread, per store — so Kingpin can say “23 Walmart emails were skipped” and fix it in one tap.
function noteSkip(store, a, why, mid) {
  if (!store || store === 'other' || !mid) return;
  state.storeSkips = state.storeSkips || {};
  const k = String(store).startsWith('shop:') ? '__shopify' : store;
  const e = state.storeSkips[k] = state.storeSkips[k] || { mids: [], inboxes: [], why: [] };
  if (!e.mids.includes(mid)) { e.mids.push(mid); if (e.mids.length > 400) e.mids.splice(0, e.mids.length - 400); }
  if (!e.inboxes.includes(a.id)) e.inboxes.push(a.id);
  if (!e.why.includes(why)) e.why.push(why);
  e.at = Date.now();
}
// Turn a skipped store back on (in Settings and on the inboxes that left it out) and read its emails again.
async function trackSkippedStore(k) {
  const e = (state.storeSkips || {})[k]; if (!e) return;
  const S = state.settings;
  if (S.trackedStores && S.trackedStores.length && !S.trackedStores.includes(k)) S.trackedStores.push(k);
  const ids = e.inboxes.filter(id => state.imapAccounts.some(a => a.id === id));
  state.imapAccounts.forEach(a => { if (ids.includes(a.id) && a.stores && a.stores.length && !a.stores.includes(k)) a.stores.push(k); });
  delete state.storeSkips[k]; save(); refresh();
  const days = Math.max(30, ...state.imapAccounts.filter(a => ids.includes(a.id)).map(a => a.lookback || 60));
  toast(`Tracking ${storeLabel(k)} — reading its emails…`);
  await syncAll(true, ids.length ? ids : undefined, { stores: [k], days, full: true, internal: true });
}
function dismissSkippedStore(k) { if (state.storeSkips) { delete state.storeSkips[k]; state.settings.skipIgnore = [...new Set([...(state.settings.skipIgnore || []), k])]; save(); refresh(); } }
// The banner: only for stores you haven't said “no thanks” to
function storeSkipsHtml() {
  const ign = new Set(state.settings.skipIgnore || []);
  const list = Object.entries(state.storeSkips || {}).filter(([k, e]) => !ign.has(k) && e.mids.length);
  return list.map(([k, e]) => {
    const where = e.why.includes('settings') && !(state.settings.trackedStores || []).includes(k) ? 'it’s not on your tracked stores in Settings' : 'it’s turned off for ' + (e.inboxes.map(id => { const a = state.imapAccounts.find(x => x.id === id); return a ? (a.label || a.user) : null; }).filter(Boolean).join(', ') || 'an inbox');
    return `<div class="card skipnote" data-skip="${esc(k)}" style="margin-bottom:12px;border-color:var(--selLine);background:var(--selBg);display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <div style="flex:1;min-width:200px"><b>${plural(e.mids.length, storeLabel(k) + ' order email')} skipped</b><div class="small muted">Kingpin left ${e.mids.length === 1 ? 'it' : 'them'} unread because ${esc(where)}.</div></div>
      <div class="hstack" style="gap:8px"><button class="sm primary" data-skipon="${esc(k)}">Track ${esc(storeLabel(k))}</button><button class="sm ghost" data-skipoff="${esc(k)}">Keep it off</button></div></div>`;
  }).join('');
}
function wireStoreSkips(root) {
  (root || document).querySelectorAll('[data-skipon]').forEach(b => b.onclick = () => trackSkippedStore(b.dataset.skipon));
  (root || document).querySelectorAll('[data-skipoff]').forEach(b => b.onclick = () => dismissSkippedStore(b.dataset.skipoff));
}
function storesText(sel) { return !sel ? 'All stores' : sel.map(storeLabel).join(', '); }
function storeUidFor(a, sel) {
  if (a.allUid === undefined && a.storeUid === undefined && a.lastUid) a.allUid = a.lastUid;   // inboxes from before per-store syncing read everything
  const all = a.allUid || 0;
  if (!sel) return all;
  return Math.min(...sel.map(k => Math.max(all, (a.storeUid || {})[k] || 0)));
}
async function syncAccount(a, totals, opts) {
  opts = opts || {};
  const sel = opts.stores !== undefined ? opts.stores : inboxStores(a);
  const fromUid = storeUidFor(a, sel);
  syncingIds.add(a.id); syncProgress[a.id] = 'looking for order emails…'; showProgress();
  const res = { found: 0, created: 0, updated: 0, error: '' };
  // a store this inbox hasn't read yet goes back as far as the first sync did
  const since = opts.days ? new Date(Date.now() - opts.days * 864e5) : a.lastSync && fromUid ? new Date(a.lastSync - 3 * 864e5) : new Date(Date.now() - (a.lookback || 60) * 864e5);
  const tracked = state.settings.trackedStores && state.settings.trackedStores.length ? new Set(state.settings.trackedStores) : null;
  const label = a.label || a.user;
  const acc = accPayload(a);
  const process = m => {
    let rf = null;
    try { rf = Parser.raffleInfo(m); } catch (e) { console.error('raffle read failed', e); }
    if (rf) {
      if (!storeWanted(sel, rf.store) || (tracked && !trackedWanted(tracked, rf.store))) return;
      markSeen(m.messageId);
      if (typeof rfRecord === 'function' && rfRecord(rf, label) && rf.state === 'won') totals.raffles = (totals.raffles || 0) + 1;
      return;
    }
    let p = null;
    try { p = Parser.parseOrderEmail(m); } catch (e) { markSeen(m.messageId); console.error('parse failed', e); addUnparsed(m, 'reader error'); return; }
    if (p && !storeWanted(sel, p.store)) { if (!opts.internal) noteSkip(p.store, a, 'inbox', m.messageId); return; }   // another store: left unread for the sync that includes it
    if (p && tracked && !trackedWanted(tracked, p.store)) { noteSkip(p.store, a, 'settings', m.messageId); return; }   // same when Settings tracks only some stores
    markSeen(m.messageId);
    if (!p) return;
    res.found++;
    const out = applyEmail(p, label, { reapply: !!opts.reapply, inbox: a.id });
    if (out.ignored) { res.found--; return; }
    if (out.skipped) { addUnparsed(m, out.skipped, p.store); return; }
    if (out.created) { res.created++; totals.created++; if (isDead(out.order)) totals.createdDead = (totals.createdDead || 0) + 1; }
    else if (out.changed) {
      res.updated++; totals.updated++;
      const s = out.order.status; if (s === 'shipped' || s === 'ready' || s === 'out') totals.shipped++; else if (s === 'delivered') totals.delivered++; else if (isDead(out.order)) totals.cancelled++;
    }
  };
  try {
    const incremental = !opts.days && fromUid && a.uidValidity && a.folderSynced === (a.folder || 'INBOX');
    const scan = await api('/api/imap/scan', { account: acc, since: dayKey(since), afterUid: incremental ? fromUid : 0, uidValidity: incremental ? a.uidValidity : '', keywords: Parser.SUBJECT_KEYWORDS, patterns: Parser.SUBJECT_PATTERNS });
    if (!cryptoKey) return res;
    const skip = opts.fresh ? new Set() : seen();
    // When re-reading, only re-download emails for orders that are still on their way (to fix dates / statuses).
    const activeMids = new Set(); if (opts.reapply) state.orders.filter(isActive).forEach(o => (o.messageIds || []).forEach(m => activeMids.add(m)));
    const seenAll = seen();
    // Decide from the subject + sender alone whether an email is worth downloading at all.
    const todo = scan.candidates.filter(c => {
      // the sender usually says which store it is - skip other stores without downloading them
      if (sel || tracked) {
        const g = Parser.detectStore(c.from, c.subject, '');
        const orderish = !!Parser.classifyStatus(c.subject);
        if (g !== 'other' && sel && !storeWanted(sel, g)) { if (orderish && !opts.internal) noteSkip(g, a, 'inbox', c.mid); return false; }
        if (g !== 'other' && tracked && !trackedWanted(tracked, g)) { if (orderish) noteSkip(g, a, 'settings', c.mid); return false; }
      }
      if (activeMids.has(c.mid)) return true;
      if (!opts.full && (skip.has(c.mid) || (opts.reapply && seenAll.has(c.mid)))) return false;
      const rfMaybe = Parser.raffleSubject(c.subject) && Parser.detectStore(c.from, c.subject, '') !== 'other';
      if (rfMaybe && !(c.from && isIgnoredSender(c.from))) return true;
      const junk = !Parser.classifyStatus(c.subject) || (c.from && isIgnoredSender(c.from)) || (c.from && !state.settings.trackUnknown && Parser.isNonStoreSender(c.from, c.subject));
      if (junk) { markSeen(c.mid); return false; }
      return true;
    });
    let done = 0, failedMin = Infinity, failMsg = '';
    const B = batchSize(); const chunks = []; for (let i = 0; i < todo.length; i += B) chunks.push(todo.slice(i, i + B));
    const total = todo.length;
    syncProgress[a.id] = total ? `reading 0 of ${total}` : ''; showProgress();
    let next = 0;
    const worker = async () => {
      while (next < chunks.length && cryptoKey) {
        const chunk = chunks[next++];
        try {
          const r = await api('/api/imap/bodies', { account: acc, uids: chunk.map(c => c.uid) });
          if (!cryptoKey) return;
          for (const m of r.messages) { if (m.error) { failedMin = Math.min(failedMin, m.uid); failMsg = m.error; } else process(m); }
          const later = r.deferred || [];
          if (later.length) chunks.push(chunk.filter(c => later.includes(c.uid))); // too big for one trip — fetch the rest next
          done += chunk.length - later.length;
        } catch (e) { failedMin = Math.min(failedMin, ...chunk.map(c => c.uid)); failMsg = e.message; done += chunk.length; }
        syncProgress[a.id] = `reading ${done} of ${total}`; showProgress();
      }
    };
    await Promise.all(Array.from({ length: Math.min(parallel(), chunks.length) }, worker));
    if (!cryptoKey) return res;
    const newValidity = scan.uidValidity || '';
    a.folderSynced = a.folder || 'INBOX';
    // retry ones that failed next time (and anything after them)
    const upTo = failedMin < Infinity ? failedMin - 1 : scan.maxUid || 0;
    if (failedMin < Infinity) res.error = `Couldn’t download some emails (${failMsg}). They’ll be retried next sync.`;
    if (a.uidValidity && newValidity && a.uidValidity !== newValidity && !incremental) { a.storeUid = {}; a.allUid = 0; }
    a.uidValidity = newValidity;
    if (!sel) { a.allUid = Math.max(incremental ? a.allUid || 0 : 0, upTo); a.storeUid = {}; }
    else { a.storeUid = a.storeUid || {}; sel.forEach(k => { a.storeUid[k] = Math.max(incremental ? storeUidFor(a, [k]) : 0, upTo); }); }
    a.lastUid = Math.max(a.allUid || 0, ...Object.values(a.storeUid || {}), 0);
    a.lastStores = sel;
    // this sync read these stores for this inbox: their “skipped” emails aren't waiting any more
    if (state.storeSkips && failedMin === Infinity) for (const k of Object.keys(state.storeSkips)) {
      const e = state.storeSkips[k];
      if (storeWanted(sel, k) && trackedWanted(tracked, k) && e.inboxes.includes(a.id)) { e.inboxes = e.inboxes.filter(x => x !== a.id); if (!e.inboxes.length) delete state.storeSkips[k]; }
    }
    a.lastSync = Date.now(); a.lastResult = Object.assign({ at: Date.now(), mode: scan.mode, scanned: scan.scanned }, res);
  } catch (e) {
    res.error = e.message; a.lastResult = Object.assign({ at: Date.now() }, res);
  } finally {
    syncingIds.delete(a.id); delete syncProgress[a.id];
    state.syncLog.unshift({ at: Date.now(), label, found: res.found, created: res.created, updated: res.updated, error: res.error });
    if (state.syncLog.length > 60) state.syncLog.length = 60;
  }
  return res;
}
async function syncAll(manual, ids, opts) {
  if (!cryptoKey) return;
  if (!SERVER) { if (manual) toast('Email sync needs Kingpin’s helper — open Kingpin with Start Kingpin'); return; }
  if (syncing) { if (manual) toast('Already syncing…'); return; }
  const accs = state.imapAccounts.filter(a => ids ? ids.includes(a.id) : a.enabled !== false);
  if (!accs.length) { if (manual) toast(state.imapAccounts.length ? 'All inboxes are paused' : 'Add an inbox first'); return; }
  // "Sync now": pick the stores for this sync (automatic syncs use each inbox's saved stores)
  if (opts && opts.ask) {
    const pick = await pickSyncStores(accs);
    if (!pick || !cryptoKey) return;
    opts = Object.assign({}, opts, { stores: pick.stores });
    if (pick.remember) { accs.forEach(a => { a.stores = pick.stores ? pick.stores.slice() : []; }); save(); }
  }
  if (syncing) { if (manual) toast('Already syncing…'); return; }
  syncing = true; clearTimeout(syncTimer); setSyncStat(); softRefresh();
  const totals = { created: 0, updated: 0, shipped: 0, delivered: 0, cancelled: 0 };
  const before = accs.map(a => JSON.stringify([a.lastResult && a.lastResult.error, a.uidValidity, a.lastSync ? 1 : 0])).join();
  let foundAny = false;
  const errors = [];
  try { await Promise.all(accs.map(async a => { const r = await syncAccount(a, totals, opts); if (r.found) foundAny = true; if (r.error) errors.push((a.label || a.user) + ': ' + r.error); })); }
  finally { syncing = false; }
  if (!cryptoKey) return;
  lastUndo = null; if (typeof relinkCheckouts === 'function') relinkCheckouts(); invalidateStats();
  const after = accs.map(a => JSON.stringify([a.lastResult && a.lastResult.error, a.uidValidity, a.lastSync ? 1 : 0])).join();
  if (foundAny || before !== after || pendingSave || manual) save(); // nothing new = nothing to save
  if (typeof rematchScans === 'function' && rematchScans()) save();
  scheduleSync(); setSyncStat(); softRefresh();
  if (typeof Alerts !== 'undefined') Alerts.run();
  setTimeout(() => refreshStaleTracking(), 1500);
  const parts = [];
  if (totals.raffles) parts.push(`🎟️ ${plural(totals.raffles, 'raffle win')} to check out`);
  if (totals.created) parts.push(plural(totals.created, 'new order'));
  if (totals.shipped) parts.push(totals.shipped + ' shipped');
  if (totals.delivered) parts.push(totals.delivered + ' delivered');
  if (totals.cancelled) parts.push(totals.cancelled + ' cancelled');
  const otherUpd = totals.updated - totals.shipped - totals.delivered - totals.cancelled; if (otherUpd > 0) parts.push(plural(otherUpd, 'update'));
  if (typeof notifScan === 'function' && notifScan()) save();
  const deadNote = (totals.cancelled || totals.createdDead) && state.settings.hideDead !== false ? ' — cancelled ones are in the Cancelled tab' : '';
  if (manual) toast(errors.length ? errors[0] : parts.length ? 'Sync done: ' + parts.join(', ') + deadNote : 'Sync done — nothing new', totals.raffles && !errors.length ? { ms: 9000, action: 'Show', onAction: () => { RF.tab = 'won'; go('raffles'); } } : deadNote && !errors.length ? { ms: 8000, action: 'Show', onAction: () => { OF.status = 'cancelled'; OF.page = 0; go('orders'); if (PAGES.orders) PAGES.orders.render(); } } : undefined);
}
async function rescan(id, days) {
  const a = state.imapAccounts.find(x => x.id === id); if (!a) return;
  if (!await ask(`Re-read every order email from the last ${days} days of ${a.label || a.user}?\n\nThis refills totals, items, pictures, addresses and tracking. Nothing is duplicated, but orders you deleted from that period will come back.`)) { if (route.page === 'inboxes') PAGES.inboxes.render(); return; }
  syncAll(true, [id], { days, fresh: true, reapply: true, full: true }).then(() => { if (!cryptoKey) return; regroupHouses(); state.orders.forEach(fillImages); autoLinkAll(); invalidateStats(); save(); refresh(); });
}
function scheduleSync() {
  clearTimeout(syncTimer); syncNextAt = 0;
  const m = state.settings.autoSyncMin;
  if (!SERVER || !cryptoKey || !m || !state.imapAccounts.some(a => a.enabled !== false)) return;
  syncNextAt = Date.now() + m * 60000;
  syncTimer = setTimeout(() => { if (document.visibilityState === 'hidden') { scheduleSync(); return; } syncAll(false); }, m * 60000);
}
function onUnlocked() {
  if (typeof pfImportPending === 'function' && KP_FORM_REPLY) setTimeout(pfImportPending, 900);
  if (typeof takeStockxPending === "function") takeStockxPending();
  if (typeof syncProfileCards === "function" && syncProfileCards()) save();
  if (typeof notifScan === "function" && (notifScan() || NF.snapChanged)) { NF.snapChanged = false; save(); } // catch up on what changed since last time
  if (typeof maybeShowIosTip === 'function') setTimeout(maybeShowIosTip, 2500);
  if (state.settings.theme) applyTheme(state.settings.theme);
  if (typeof maybeShowChangelog === 'function') maybeShowChangelog();
  if (typeof desktopOfferImport === 'function') setTimeout(desktopOfferImport, 1200);
  if (typeof nfOffer === 'function') setTimeout(nfOffer, 1800);
  if (typeof bgSync === 'function') setTimeout(() => bgSync(true), 5000);
  // Drop anything in "couldn't read" that isn't a real-looking store order email (old builds listed promos there).
  const keepUn = state.unparsed.filter(u => Parser.looksLikeOrderMail(u.subject, Parser.detectStore(u.from, u.subject, '')) && !isIgnoredSender(u.from));
  if (keepUn.length !== state.unparsed.length) { state.unparsed = keepUn; save(); }
  if (state.ordersVer !== 2 && state.orders.length) {
    const merged = mergeSameNumber(); state.ordersVer = 2; invalidateStats(); save(); refresh();
    // Re-read recent emails once with the improved reader so delivery dates and delivered statuses get corrected.
    if (SERVER && state.imapAccounts.some(a => a.enabled !== false)) setTimeout(() => syncAll(false, null, { days: 45, fresh: true, reapply: true }), 2500);
    const junk = state.orders.filter(isSuspicious).length, dup = suggestedDuplicates().length;
    if (merged || junk || dup) setTimeout(() => toast(`Cleanup: merged ${plural(merged, 'duplicate order')}${junk || dup ? ` · ${junk + dup} more to review on the Orders page` : ''}`), 800);
  }
  // arrival dates only come from shipping emails / carrier tracking; confirmation guesses become "original order said"
  if (state.etaVer !== 3 && state.orders.length) { cleanEtas(); pruneUnparsed(); state.etaVer = 3; invalidateStats(); save(); refresh(); }
  if (state.houseVer !== 4 && state.orders.length) { regroupHouses(); invalidateStats(); save(); refresh(); }
  // 0.4.0: the email reader was rebuilt against real store emails (totals, items + pictures, addresses, tracking,
  // out-for-delivery). Re-read every order email once so existing orders fill in, then relink profiles and houses.
  const needReread = state.readerVer !== READER_VER;
  if (needReread) { if (SERVER && state.imapAccounts.some(a => a.enabled !== false)) setTimeout(() => rereadAll(true), 1500); else if (!state.imapAccounts.length) state.readerVer = READER_VER; }
  // one time: data made before auto-lock had a default gets 15 minutes (can be set back to Never in Settings)
  if (!state.settings.lockDefault) { if (!state.settings.autoLockMin) state.settings.autoLockMin = 15; state.settings.lockDefault = 1; save(); }
  if (state.syncVer !== 1) { if (!state.settings.autoSyncMin) state.settings.autoSyncMin = 5; state.syncVer = 1; save(); }
  // catch up right away: email (which also refreshes carrier tracking) and then live tracking. Kingpin can't read
  // anything while it's locked, so waiting for the next scheduled sync left orders and arrival dates out of date.
  setTimeout(() => { if (cryptoKey && SERVER && !syncing && !rereading && state.readerVer === READER_VER && state.imapAccounts.some(a => a.enabled !== false && Date.now() - (a.lastSync || 0) > 60000)) syncAll(false); }, 1200);
  setTimeout(() => refreshStaleTracking(), 4000);
  setTimeout(() => { if (cryptoKey && typeof refreshPrices === 'function') refreshPrices(false, true); }, 9000);
  // keep TCGplayer median prices fresh on a 6-hour cycle while the app is open.
  // The heartbeat ticks every 30 min; refreshPrices self-gates on the 6h throttle, so it only fetches once 6h have passed.
  if (!window._priceTimer) window._priceTimer = setInterval(() => { if (cryptoKey && typeof refreshPrices === 'function') refreshPrices(false, true); if (cryptoKey && typeof refreshLinkPrices === 'function') refreshLinkPrices(false); }, 30 * 60e3);
  setTimeout(() => { if (cryptoKey && typeof refreshLinkPrices === 'function') refreshLinkPrices(false); }, 12000);
  setSyncStat(); scheduleSync();
  const m = state.settings.autoSyncMin; const accs = state.imapAccounts.filter(a => a.enabled !== false);
  // always catch up when Kingpin is opened (the schedule only controls checks while it stays open)
  if (!needReread && SERVER && accs.length && accs.some(a => !a.lastSync || Date.now() - a.lastSync > Math.max(1, m || 2) * 60000)) setTimeout(() => syncAll(false), 2500);
}
// Re-read every order email in the lookback window with the current reader and refresh every order, house and link.
// Runs once automatically after a reader upgrade (it waits for any sync already running, never skips), and from the
// "Re-read all order emails" button. Only marked done when every inbox read without errors, so it retries otherwise.
let rereading = false;
// Older readers glued words onto order numbers ("102003655603099ARE" from "...#102003655603099are about to ship").
// Re-derive each email order's number from its email subjects so the pieces merge back into one order.
function fixOrderNumbers() {
  let n = 0;
  for (const o of state.orders) {
    if (o.source !== 'email' || !o.orderNumber) continue;
    const cur = Parser.normOrderNo(o.orderNumber);
    for (const e of o.emails || []) {
      const v = Parser.extractOrderNumber(e.subject || '', ''); const nv = Parser.normOrderNo(v);
      if (nv && nv !== cur && nv.length >= 6 && cur.startsWith(nv) && /^[A-Z]+$/.test(cur.slice(nv.length))) { o.orderNumber = v; n++; break; }
    }
    if (/^\d{6,}[A-Z]{2,}$/.test(Parser.normOrderNo(o.orderNumber))) { o.orderNumber = Parser.normOrderNo(o.orderNumber).replace(/[A-Z]+$/, ''); n++; }
  }
  return n;
}
async function rereadAll(auto) {
  if (rereading || !cryptoKey || !SERVER) return; rereading = true;
  try {
    const accs = state.imapAccounts.filter(a => a.enabled !== false); if (!accs.length) return;
    for (let i = 0; i < 1200 && syncing; i++) await new Promise(r => setTimeout(r, 500)); // wait for a running sync to finish
    if (!cryptoKey) return;
    const dropped = dropPaymentOnlyOrders(), fixed = fixOrderNumbers(), merged0 = mergeSameNumber(); if (dropped) { invalidateStats(); save(); } if (fixed || merged0) { invalidateStats(); save(); refresh(); }
    toast(auto ? 'Kingpin’s email reader was upgraded — re-reading your order emails to fill in totals, items, pictures and addresses…' : 'Re-reading all order emails…');
    const days = Math.min(180, Math.max(60, ...accs.map(a => a.lookback || 60), state.settings.firstLookback || 60));
    await syncAll(false, accs.map(a => a.id), { days, fresh: true, reapply: true, full: true });
    if (!cryptoKey) return;
    const failed = accs.filter(a => a.lastResult && a.lastResult.error);
    fixOrderNumbers(); mergeSameNumber(); cleanEtas(); pruneUnparsed(); regroupHouses(); state.orders.forEach(fillImages); autoLinkAll(); pruneHouses(); invalidateStats();
    if (!failed.length) state.readerVer = READER_VER;
    save(); refresh();
    const withPics = state.orders.filter(o => (o.items || []).some(i => i.image)).length, inHouse = state.orders.filter(o => o.houseId).length;
    toast(failed.length ? `Re-read finished with problems: ${failed[0].lastResult.error} — it will try again next time` : `Re-read finished — ${inHouse} of ${plural(state.orders.length, 'order')} in houses, ${withPics} with pictures`);
  } finally { rereading = false; }
}
function onLocked() { clearTimeout(syncTimer); syncNextAt = 0; seenSet = null; }
// catch up right away when you come back to Kingpin
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible' || !cryptoKey || syncing || rereading || !SERVER) return; const m = state.settings.autoSyncMin; const accs = state.imapAccounts.filter(a => a.enabled !== false); if (accs.length && accs.some(a => Date.now() - (a.lastSync || 0) > 60000)) syncAll(false); if (typeof refreshPrices === 'function') refreshPrices(false, true); });
$('#syncNowNav').onclick = () => syncAll(true, null, { ask: true });
$('#scanNav').onclick = () => openUniversalScanner();
Scan.wire(); wireNotifs(); wireAco(); wirePriceReview(); wireItemDlg(); wireSaleDlg(); wireExpDlg(); wireFix(); wireAccDlg(); wireAccImport(); wireCardDlg(); wireCardAdd(); wireCardScan(); wireSelRange(); wireNoAutofill(); wireCtxMenu(); wireNews(); wirePhoneFit(); wireCardAssign(); wireBuilder(); $('#buildBtn').onclick = openBuilder; $('#addrBtn').onclick = () => openAddresses(view !== 'all' ? view : state.categories[0].id); wireUpdates();

/* ---------- live tracking (EasyPost via helper) ---------- */
const EP_CARRIER = { UPS: 'UPS', USPS: 'USPS', FedEx: 'FedEx', DHL: 'DHLExpress', OnTrac: 'OnTrac', 'Canada Post': 'CanadaPost' };
const carrierKeys = () => { const c = state.settings.carriers || {}; return { ups: c.ups && c.ups.id ? c.ups : null, fedex: c.fedex && c.fedex.id ? c.fedex : null, usps: c.usps && c.usps.id ? c.usps : null }; };
// Is there any way to look packages up? (17TRACK, the carriers' developer keys, an EasyPost key, or the Mac helper trying ups.com)
const s17Key = () => String(state.settings.s17Key || '').trim();
const trackingReady = () => { const k = carrierKeys(); return !!(k.ups || k.fedex || k.usps || s17Key() || state.settings.easypostKey || (SERVER && !CLOUD)); };
const ymdOnly = v => { const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : (v ? dayKey(new Date(v)) : ''); };
// Apply what the carrier says to the order: the real arrival date, out for delivery, delivered (and on which day).
function applyTracking(o) {
  if (isDead(o)) return;
  const live = (o.tracking || []).map(t => t.live).filter(Boolean); if (!live.length) return;
  const pending = live.filter(l => l.status !== 'delivered');
  if (!pending.length && live.length === o.tracking.length) {
    const day = live.map(l => l.deliveredOn).filter(Boolean).sort().pop();
    if (o.status !== 'delivered') setStatus(o, 'delivered', day ? day + 'T12:00:00' : new Date().toISOString(), 'tracking');
    if (day && (!o.deliveredFromEmail || !o.deliveredAt)) o.deliveredAt = day + 'T12:00:00';
    return;
  }
  if (pending.some(l => l.status === 'out_for_delivery') && STATUS[o.status].r < STATUS.out.r) setStatus(o, 'out', new Date().toISOString(), 'tracking');
  else if (pending.some(l => ['in_transit', 'out_for_delivery'].includes(l.status)) && STATUS[o.status].r < STATUS.shipped.r) setStatus(o, 'shipped', new Date().toISOString(), 'tracking');
  // the carrier's estimate is the truth for the arrival date (latest package wins); a date you typed in stays
  const est = pending.map(l => l.est).filter(Boolean).sort().pop();
  if (est && !o.etaLocked && isActive(o)) { o.eta = est; o.etaEnd = ''; o.etaFrom = (pending.find(l => l.est === est) || {}).carrier + ' tracking'; o.etaAt = new Date().toISOString(); }
}
// which carrier a package is with (for rate limits): ups / fedex / usps / other
function trkKind(t) {
  const c = String(t.carrier || '').toUpperCase(), n = String(t.number || '').replace(/\s+/g, '').toUpperCase();
  if (c === 'UPS' || n.startsWith('1Z')) return 'ups';
  if (c === 'USPS' || /^(92|93|94|95)\d{18,24}$|^[A-Z]{2}\d{9}US$/.test(n)) return 'usps';
  if (c.startsWith('FEDEX') || /^(\d{12}|\d{15}|\d{20}|\d{22})$/.test(n)) return 'fedex';
  return 'other';
}
// a carrier that said "too many checks" gets a rest (USPS's free plan allows about 60 an hour)
const TRK_COOL = {};
// who looks a package up: the carrier itself (your developer keys), 17TRACK, or whatever else is set up
const trkRoute = t => carrierKeys()[trkKind(t)] ? trkKind(t) : s17Key() ? 's17' : trkKind(t);
// put what the carrier said on the package and the order (shared by single checks and 17TRACK batches)
function applyLiveResult(o, t, r) {
  const evs = (r.events || []).slice(-40), prev = t.live || null;
  const delDay = r.deliveredOn ? ymdOnly(r.deliveredOn) : r.status === 'delivered' ? ymdOnly((evs.slice(-1)[0] || {}).date) : '';
  const est = r.status === 'delivered' ? '' : ymdOnly(r.est);
  // the first arrival date the carrier gave; a later one means it's running behind
  const firstEst = (prev && (prev.firstEst || prev.est)) || est;
  const text = r.statusText || '';
  // 17TRACK hasn't got anything yet: keep what we already knew, just note that it's been asked
  if (r.pending && prev && !prev.pending) { prev.checkedAt = Date.now(); delete t.liveError; return; }
  t.live = { status: r.status, est, firstEst: firstEst || '', deliveredOn: delDay, carrier: r.carrier || t.carrier || '', text, events: evs, publicUrl: r.publicUrl, checkedAt: Date.now(),
    window: Array.isArray(r.window) && r.window.some(Boolean) ? r.window.slice(0, 2) : null, service: r.service || '', weight: r.weight || '', from: r.from || '', to: r.to || '',
    leftAt: r.leftAt || '', signedBy: r.signedBy || '', problem: r.problem || '', pending: !!r.pending, via: r.source || '',
    changedAt: !prev || prev.status !== r.status || prev.text !== text || prev.est !== est || (prev.events || []).length !== evs.length ? Date.now() : (prev.changedAt || prev.checkedAt || Date.now()) };
  delete t.liveError;
  if (r.carrier && !t.carrier && !r.pending) t.carrier = r.carrier;
  if (r.quotaLeft != null) state.settings.s17Left = r.quotaLeft;
  applyTracking(o);
  // a problem or a later arrival date: worth a notification (out for delivery / delivered come from the order itself)
  if (typeof addNotif === 'function' && !r.pending) {
    const nm = typeof oName === 'function' ? oName(o) : (o.orderNumber || 'Order'), wh = typeof oWhere === 'function' ? oWhere(o) : '';
    let n = null;
    if (r.status === 'exception' && (!prev || prev.status !== 'exception')) n = addNotif('problem', 'Delivery problem: ' + nm, [t.live.problem || text || 'The carrier reported a problem', t.live.carrier, wh].filter(Boolean).join(' · '), 'packages', 'trkx:' + t.number + ':' + (t.live.problem || text));
    else if (prev && prev.est && est && est > prev.est && r.status !== 'delivered') n = addNotif('late', 'Delayed: ' + nm, `Now arriving ${fmtDate(est, { weekday: true })} (was ${fmtDate(prev.est, { weekday: true })})` + (wh ? ' · ' + wh : ''), 'packages', 'delay:' + t.number + ':' + est);
    if (n) renderBell();
  }
  o.updatedAt = Date.now();
}
function noteTrackError(t, msg) {
  t.liveError = { msg, at: Date.now() };
  if (/too many checks/i.test(msg)) { const k = /17TRACK/.test(msg) ? 's17' : trkKind(t); TRK_COOL[k] = Date.now() + (k === 'usps' ? 3600e3 : k === 's17' ? 120e3 : 900e3); }
}
async function liveTrack(orderId, idx, btn, quiet) {
  const o = state.orders.find(x => x.id === orderId); if (!o || !o.tracking[idx]) return false;
  if (!SERVER) { if (!quiet) toast('Live tracking needs Kingpin’s helper running'); return false; }
  const t = o.tracking[idx];
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const r = await api('/api/track', { apiKey: state.settings.easypostKey, carriers: carrierKeys(), s17Key: s17Key(), tracking: t.number, carrier: EP_CARRIER[t.carrier] || '' });
    if (!cryptoKey) return false;
    applyLiveResult(o, t, r); save();
    if ($('#dlgOrder').open && curOrder && curOrder.id === o.id) { curOrder = JSON.parse(JSON.stringify(o)); renderOrderDlg(); }
    if (!quiet) softRefresh();
    return true;
  } catch (e) {
    noteTrackError(t, e.message);
    if (!quiet) toast(e.message); if (btn) { btn.disabled = false; btn.textContent = '↻ Refresh'; } return false;
  }
}
// 17TRACK takes up to 40 numbers a request, so packages going through it are checked together
async function track17Batch(jobs) {
  let n = 0;
  for (let i = 0; i < jobs.length; i += 80) {
    if (!cryptoKey || (TRK_COOL.s17 || 0) > Date.now()) break;
    const part = jobs.slice(i, i + 80).map(([id, k]) => { const o = state.orders.find(x => x.id === id); return o && o.tracking[k] ? { o, t: o.tracking[k] } : null; }).filter(Boolean);
    try {
      const r = await api('/api/track17', { key: s17Key(), items: part.map(x => ({ number: x.t.number, kind: trkKind(x.t) })) });
      if (!cryptoKey) return n;
      if (r.quotaLeft != null) state.settings.s17Left = r.quotaLeft;
      part.forEach(({ o, t }) => {
        const one = (r.results || {})[String(t.number).replace(/\s+/g, '').toUpperCase()];
        if (one && one.ok) { applyLiveResult(o, t, one); n++; } else noteTrackError(t, (one && one.error) || '17TRACK didn’t return anything for this number.');
      });
    } catch (e) { part.forEach(({ t }) => noteTrackError(t, e.message)); if (/Security Key/.test(e.message)) break; }
  }
  if (n || jobs.length) save();
  return n;
}
// how long a package's last check stays fresh: out for delivery or arriving soon gets checked more often
function trackFreshFor(l) {
  if (!l) return 0;
  if (l.pending) return 10 * 60e3; // just added to 17TRACK: look again soon
  if (l.status === 'out_for_delivery') return 30 * 60e3;
  if (l.status === 'exception' || (l.est && l.est <= dayKey(new Date(Date.now() + 864e5)))) return 3600e3;
  if (l.status === 'pre_transit') return 6 * 3600e3;
  return 2 * 3600e3;
}
// After each sync (and when you open Kingpin), quietly check packages that haven't been checked recently.
let trackBusy = false;
async function refreshStaleTracking(force) {
  if (trackBusy || !SERVER || !trackingReady()) return; trackBusy = true;
  try {
    const jobs = [], now = Date.now(), perKind = {};
    state.orders.filter(o => isActive(o) && o.tracking.length).forEach(o => o.tracking.forEach((t, i) => {
      if (t.live && t.live.status === 'delivered') return;
      const route = trkRoute(t);
      if ((TRK_COOL[route] || 0) > now) return; // that carrier (or 17TRACK) asked us to slow down
      if (!force && t.liveError && now - t.liveError.at < 3600e3) return; // don't hammer a failing lookup
      if (force || !t.live || now - (t.live.checkedAt || 0) >= trackFreshFor(t.live)) jobs.push([o.id, i, t.live ? t.live.checkedAt || 0 : 0, route]);
    }));
    jobs.sort((a, b) => a[2] - b[2]);
    // USPS's free plan allows about 60 checks an hour, so take at most 25 USPS packages per round
    const cap = { usps: 25 }, one = jobs.filter(j => j[3] !== 's17' && (perKind[j[3]] = (perKind[j[3]] || 0) + 1) <= (cap[j[3]] || 999)).slice(0, force ? 150 : 60);
    // packages going through 17TRACK: a few big requests instead of one each
    const s17 = jobs.filter(j => j[3] === 's17');
    let n = s17.length ? await track17Batch(force ? s17 : s17.slice(0, 400)) : 0;
    for (let i = 0; i < one.length; i += 4) {
      if (!cryptoKey) return;
      const r = await Promise.all(one.slice(i, i + 4).map(([id, k, , kind]) => (TRK_COOL[kind] || 0) > Date.now() ? false : liveTrack(id, k, null, true)));
      n += r.filter(Boolean).length;
    }
    // delivered a month ago: keep the last few scans only, so your data stays small
    state.orders.forEach(o => (o.tracking || []).forEach(t => { if (t.live && t.live.status === 'delivered' && now - (t.live.checkedAt || 0) > 30 * 864e5 && (t.live.events || []).length > 6) t.live.events = t.live.events.slice(-6); }));
    if (n) { invalidateStats(); softRefresh(); if (typeof Alerts !== 'undefined') Alerts.run(); }
    return n;
  } finally { trackBusy = false; }
}
// while Kingpin is open, keep checking (each package only when it's due, see trackFreshFor)
setInterval(() => { if (cryptoKey) refreshStaleTracking(); }, 15 * 60e3);
async function refreshAllTracking() {
  const total = state.orders.filter(o => isActive(o) && o.tracking.length).reduce((a, o) => a + o.tracking.length, 0);
  if (!total) { toast('No active orders with tracking numbers'); return; }
  if (!trackingReady()) { toast('Add a 17TRACK key in Settings → Carrier tracking first'); return; }
  toast(`Checking ${plural(Math.min(total, 150), 'package')}…`);
  const ok = await refreshStaleTracking(true) || 0;
  softRefresh(); const errs = state.orders.flatMap(o => o.tracking).filter(t => t.liveError && Date.now() - t.liveError.at < 120000);
  toast(`Updated ${plural(ok, 'package')}${errs.length ? ' · ' + errs.length + ' failed: ' + errs[0].liveError.msg : ''}`);
}

/* ---------- "Sync now": which stores? ---------- */
function storeChoices() {
  return Parser.STORES.filter(s => s.key !== 'other').slice().sort((a, b) => a.label.localeCompare(b.label)).map(s => [s.key, s.label]).concat([['__shopify', 'Any Shopify store'], ['__other', 'Other stores']]);
}
// your stores first (the ones your orders come from, most used first), the rest folded away
function storeChipsHtml(id, sel) {
  const all = !sel || !sel.length, ch = storeChoices();
  const cnt = {}; (state.orders || []).forEach(o => { const k = String(o.store || '').startsWith('shop:') ? '__shopify' : o.store; cnt[k] = (cnt[k] || 0) + 1; });
  const mine = new Set([...(sel || []), ...Object.keys(cnt)]);
  if (mine.size < 3) ['target', 'walmart', 'pokemoncenter', 'bestbuy', 'amazon', 'gamestop', 'costco', 'samsclub'].forEach(k => mine.add(k));
  const top = ch.filter(([k]) => mine.has(k)).sort((a, b) => (cnt[b[0]] || 0) - (cnt[a[0]] || 0)), rest = ch.filter(([k]) => !mine.has(k));
  const chip = ([k, l]) => `<button type="button" class="chip ${!all && sel.includes(k) ? 'on' : ''}" data-st="${k}">${esc(l)}</button>`;
  return `<div class="stchips" id="${id}"><div class="chips wrap"><button type="button" class="chip ${all ? 'on' : ''}" data-st="__all">All stores</button>${top.map(chip).join('')}</div>
    ${rest.length ? `<details class="stmore"><summary class="small muted">More stores (${rest.length})</summary><div class="chips wrap" style="margin-top:8px">${rest.map(chip).join('')}</div></details>` : ''}</div>`;
}
// chips: "All stores" or any mix; returns the picker's current choice (null = all)
function wireStoreChips(box, onChange) {
  box.onclick = e => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    const allB = box.querySelector('[data-st="__all"]');
    if (b === allB) { box.querySelectorAll('[data-st]').forEach(x => x.classList.toggle('on', x === allB)); }
    else { b.classList.toggle('on'); const any = box.querySelector('[data-st]:not([data-st="__all"]).on'); allB.classList.toggle('on', !any); }
    if (onChange) onChange(readStoreChips(box));
  };
}
function readStoreChips(box) { if (box.querySelector('[data-st="__all"].on')) return null; const v = [...box.querySelectorAll('[data-st].on')].map(b => b.dataset.st).filter(k => k !== '__all'); return v.length ? v : null; }
function pickSyncStores(accs) {
  return new Promise(resolve => {
    if (!document.getElementById('dlgSyncStores')) document.body.insertAdjacentHTML('beforeend', `<dialog id="dlgSyncStores"><div class="dhead"><span id="ssTitle">Sync which stores?</span><button class="ghost sm x" data-close>✕</button></div>
      <div class="dbody"><div class="small muted" id="ssSub" style="margin-bottom:10px"></div><div id="ssChips"></div>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="ssRemember"> <span id="ssRemLbl"></span></label></div>
      <div class="dfoot"><button data-close>Cancel</button><button class="primary" id="ssGo">Sync</button></div></dialog>`);
    const d = document.getElementById('dlgSyncStores');
    const saved = accs.map(inboxStores), anyAll = saved.some(x => !x);
    const ign = new Set(state.settings.skipIgnore || []);
    const waiting = Object.entries(state.storeSkips || {}).filter(([k, e]) => !ign.has(k) && e.mids.length && e.inboxes.some(id => accs.some(a => a.id === id)));
    const pre = anyAll ? null : [...new Set(saved.flat().concat(waiting.map(([k]) => k)))];
    $('#ssTitle').textContent = accs.length === 1 ? `Sync ${accs[0].label || accs[0].user}` : `Sync ${plural(accs.length, 'inbox', 'inboxes')}`;
    $('#ssSub').textContent = (accs.length === 1 ? `Saved for this inbox (used by automatic syncs): ${storesText(saved[0])}. Pick the stores for this sync.` : 'Pick the stores for this sync. Automatic syncs keep using each inbox’s saved stores.')
      + (waiting.length && !anyAll ? ' Also ticked: ' + waiting.map(([k, e]) => `${storeLabel(k)} (${plural(e.mids.length, 'order email')} waiting)`).join(', ') + '.' : '');
    $('#ssChips').innerHTML = storeChipsHtml('ssPick', pre);
    $('#ssRemLbl').textContent = accs.length === 1 ? 'Also use these for automatic syncs' : 'Save these for all of these inboxes';
    $('#ssRemember').checked = false;
    const upd = sel => { $('#ssGo').textContent = sel ? `Sync ${sel.length === 1 ? storeLabel(sel[0]) : plural(sel.length, 'store')}` : 'Sync all stores'; };
    wireStoreChips($('#ssPick'), upd); upd(pre);
    let done = false;
    const finish = v => { if (done) return; done = true; resolve(v); };
    $('#ssGo').onclick = () => { const v = { stores: readStoreChips($('#ssPick')), remember: $('#ssRemember').checked }; finish(v); closeDlg('dlgSyncStores'); };
    d.addEventListener('close', () => finish(null), { once: true });
    openDlg('dlgSyncStores');
  });
}
// Show the “skipped store emails” banner at the top of Orders and Inboxes
['orders', 'inboxes'].forEach(k => {
  const P = PAGES[k]; if (!P || P.__skips) return;
  const r0 = P.render; P.__skips = true;
  P.render = function () {
    const out = r0.apply(this, arguments);
    const pg = document.getElementById('pg-' + k), head = pg && pg.querySelector('.pagehead');
    if (head && !pg.querySelector('.skipnote')) { const html = storeSkipsHtml(); if (html) { head.insertAdjacentHTML('afterend', html); wireStoreSkips(pg); } }
    return out;
  };
});
