/* Kingpin - stay unlocked on this device. With it on, opening Kingpin (the phone app, a new tab, the desktop app)
   goes straight in instead of asking for the password every time. The unlock key is kept in this browser's own
   storage as a key that can't be read out (only used), and the online access key is sealed with a second one.
   Lock / Sign out forgets it, so the next open asks for the password again. It never leaves this device. */
'use strict';
const Stay = (() => {
  const PREF = 'crown.stay', DB = 'kingpin-stay', OS = 's', ID = 'v1';
  const pref = () => { try { const v = localStorage.getItem(PREF); return v === null ? true : v === '1'; } catch (_) { return false; } };
  const setPref = on => { try { localStorage.setItem(PREF, on ? '1' : '0'); } catch (_) { } };
  const ok = () => typeof indexedDB !== 'undefined' && window.crypto && crypto.subtle;
  function db() {
    return new Promise((res, rej) => { const r = indexedDB.open(DB, 1); r.onupgradeneeded = () => r.result.createObjectStore(OS); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async function op(mode, fn) {
    const d = await db();
    try { return await new Promise((res, rej) => { const t = d.transaction(OS, mode), s = t.objectStore(OS), r = fn(s); t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); }
    finally { d.close(); }
  }
  const get = () => op('readonly', s => s.get(ID));
  const put = v => op('readwrite', s => s.put(v, ID));
  const del = () => op('readwrite', s => s.delete(ID));
  const mode = () => CLOUD ? (cloudInfo.accounts ? 'acct' : 'cloud') : 'local';

  // after a successful unlock: remember it (if the box is ticked) or forget it (if not)
  async function afterUnlock() {
    const box = ['#lockStay', '#acStay'].map(s => $(s)).find(b => b && b.offsetParent !== null);
    if (box) setPref(box.checked);
    if (pref()) await remember(); else await forget();
  }
  async function remember() {
    if (!ok() || !cryptoKey || !salt) return;
    try {
      const old = await get().catch(() => null);
      const wrap = (old && old.wrap) || await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrap, enc.encode(JSON.stringify({ auth: authKey || '', email: acctEmail || '' })));
      await put({ key: cryptoKey, wrap, iv, ct, salt: b64e(salt), mode: mode(), at: Date.now() });
    } catch (e) { console.warn('stay unlocked: not saved', e); }
  }
  async function forget() { if (ok()) { try { await del(); } catch (_) { } } }
  function off() { setPref(false); return forget(); }
  function on() { setPref(true); return cryptoKey ? remember() : Promise.resolve(); }

  // at start: open straight away if this device was left unlocked
  async function resume() {
    if (!ok() || !pref()) return false;
    let rec; try { rec = await get(); } catch (_) { return false; }
    if (!rec || !rec.key || rec.mode !== mode()) return false;
    let sec;
    try { sec = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, rec.wrap, rec.ct))); } catch (_) { await forget(); return false; }
    const bad = async () => { cryptoKey = null; authKey = null; acctEmail = null; baseJSON = null; state = blankState(); await forget(); return false; };
    try {
      if (rec.mode === 'acct') return await Account.resume(rec.key, b64d(rec.salt), sec.auth, sec.email);
      if (rec.mode === 'cloud') {
        authKey = sec.auth;
        const r = await api('/api/vault');
        let data; try { data = await decryptWithKey(r.vault, rec.key); } catch (_) { return bad(); }
        cryptoKey = rec.key; salt = b64d(r.vault.salt); state = migrate(data); rev = r.rev; baseJSON = JSON.stringify(data); cloudExists = true;
      } else {
        const cands = await loadBlob(); let data = null, used = null;
        for (const c of cands) { try { data = await decryptWithKey(c, rec.key); used = c; break; } catch (_) { } }
        if (!data) return bad();
        cryptoKey = rec.key; salt = b64d(used.salt); state = migrate(data);
        if (cands.length > 1) save();
        if (bc) bc.postMessage({ type: 'unlocked', tab: TAB_ID });
      }
      $('#lock').hidden = true; $('#acct').hidden = true; $('#app').hidden = false; $('#noServerBanner').hidden = SERVER;
      lastActivity = Date.now(); applyRoute(); if (typeof onUnlocked === 'function') onUnlocked();
      return true;
    } catch (e) {
      // the password was changed elsewhere / access removed: ask again. Offline: keep it for next time.
      if (e && e.data && (e.data.auth || e.data.needCode)) return bad();
      cryptoKey = null; authKey = null; acctEmail = null; console.warn('stay unlocked: could not open', e);
      return false;
    }
  }
  const boxHtml = id => `<label class="check staybox"><input type="checkbox" id="${id}" ${pref() ? 'checked' : ''}> <span>Keep me unlocked on this device</span></label>`;
  return { pref, afterUnlock, save: remember, forget, off, on, resume, boxHtml, supported: ok };
})();
