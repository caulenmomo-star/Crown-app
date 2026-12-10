/* Kingpin - teach Kingpin a bot's profile format. Paste (or load) one of the bot's own exports - JSON or CSV - and
   Kingpin works out which value is which (card number, shipping state, "billing same as shipping"…) and how the bot writes
   it (state as "UT" or "Utah", phone as 8015551234 or 801-555-1234, expiry as 12/31…). You check the matches, give it a
   name, and from then on that bot is in Export (exact same layout) and Import (recognized by itself).
   Only the layout is kept - the sample's own card numbers, names and addresses are never stored. */
'use strict';
const CustomFmt = (() => {
  const B = BotFormats;
  const digits = s => String(s ?? '').replace(/\D/g, '');
  const norm = k => String(k || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const luhn = n => { n = digits(n); if (n.length < 13 || n.length > 19) return false; let s = 0; for (let i = 0; i < n.length; i++) { let d = +n[n.length - 1 - i]; if (i % 2) { d *= 2; if (d > 9) d -= 9; } s += d; } return s % 10 === 0; };
  const uuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });

  // what each value can be
  const ADDR = [['first', 'first name'], ['last', 'last name'], ['full', 'full name'], ['a1', 'address'], ['a2', 'address line 2'], ['city', 'city'], ['state', 'state'], ['zip', 'ZIP'], ['country', 'country']];
  const FIELDS = [
    ['', 'Keep the sample’s value'], ['blank', 'Leave empty'],
    ['name', 'Profile name'], ['email', 'Email'], ['emailPassword', 'Email password'], ['phone', 'Phone'], ['notes', 'Notes'],
    ['same', 'Billing same as shipping (yes / no)'], ['one', 'One checkout only (yes / no)'],
    ...ADDR.map(([k, l]) => ['ship.' + k, 'Shipping ' + l]), ...ADDR.map(([k, l]) => ['bill.' + k, 'Billing ' + l]),
    ['card.name', 'Name on card'], ['card.num', 'Card number'], ['card.mm', 'Expiry month'], ['card.yyyy', 'Expiry year'], ['card.exp', 'Expiry (month + year together)'], ['card.cvv', 'CVV'], ['card.brand', 'Card type (Visa…)'],
    ['id', 'A new id'], ['now', 'Date / time made'],
  ];
  const LABEL = Object.fromEntries(FIELDS);

  /* ---------- guessing which value is which ---------- */
  const SEC = p => { const a = p.slice(0, -1).map(norm).join('.'); const last = norm(p[p.length - 1]);
    if (/bill/.test(a) || /^bill/.test(last)) return 'bill';
    if (/ship|deliver/.test(a) || /^ship/.test(last)) return 'ship';
    if (/pay|card|^cc|\.cc|credit/.test(a) || /^(card|cc|credit)/.test(last)) return 'card';
    if (/address/.test(a)) return 'ship';
    return ''; };
  const strip = k => k.replace(/^(shipping|shipto|ship|billing|billto|bill|delivery|payment|card|cc|credit)/, '') || k;
  function guessField(path, val) {
    const sec = SEC(path), raw = norm(path[path.length - 1]), k = strip(raw);
    const T = (re, f) => re.test(k) || re.test(raw) ? f : null;
    // top-level switches and ids
    let f = T(/^(billingsameasshipping|sameasshipping|sameasbilling|samebilling|billingasshipping|samebillingandshippingaddress|samebillingshipping|usesameaddress|billingsame|sameaddress)$/, 'same')
      || T(/^(onetimeuse|onecheckout|onlyonecheckout|onlycheckoutonce|onecheckoutperprofile|singleuse|singlecheckout|onecheckoutonly|checkoutonce)$/, 'one')
      || T(/^(id|uuid|profileid|_id|guid)$/, 'id') || T(/^(createdat|updatedat|created|updated|modified|modifiedat|timestamp|datecreated|lastmodified)$/, 'now')
      || T(/^(notes?|comment|comments)$/, 'notes') || T(/^(emailpassword|emailpass|password|pass|pwd)$/, 'emailPassword') || T(/^(email|emailaddress|mail)$/, 'email')
      || T(/^(phone|phonenumber|phonenum|tel|telephone|mobile|cell)$/, 'phone');
    if (f) return f;
    if (/same/.test(raw) && /bill|ship|address/.test(raw) || /^(use)?(shipping|ship)(for|as)(billing|bill)$|^(use)?(billing|bill)(for|as)(shipping|ship)$/.test(raw)) return 'same';
    // a state / country written as an object: { shortCode: 'UT', name: 'Utah' }
    const parent = norm(path[path.length - 2] || '');
    if (/^(state|province|region|country)$/.test(parent)) {
      const X0 = sec === 'bill' ? 'bill' : 'ship', what = parent === 'country' ? 'country' : 'state';
      if (/^(shortcode|code|abbr|abbreviation|iso|iso2|value|id)$/.test(raw)) return X0 + '.' + what;
      if (/^(name|label|fullname|longname)$/.test(raw)) return X0 + '.' + what;
    }
    // card values with names that can't mean anything else
    f = T(/^(cvv|cvc|cvv2|securitycode|csc|cardcvv|cardcvc|cccvv)$/, 'card.cvv') || T(/^(expmonth|expirationmonth|expirymonth|cardexpmonth|ccexpmonth|cardmonth)$/, 'card.mm')
      || T(/^(expyear|expirationyear|expiryyear|cardexpyear|ccexpyear|cardyear)$/, 'card.yyyy') || T(/^(expiration|expiry|expdate|expirationdate|cardexp|ccexp|cardexpiry)$/, 'card.exp')
      || T(/^(cardnumber|ccnumber|cardno|cardnum|creditcardnumber)$/, 'card.num') || T(/^(nameoncard|cardholder|cardholdername|cardname|holdername)$/, 'card.name') || T(/^(cardtype|cardbrand|cctype)$/, 'card.brand');
    if (f) return f;
    if (sec === 'card' || /^(card|cc|credit)/.test(raw)) {
      f = T(/^(number|num|cardnumber|ccnumber|cardno|pan|no)$/, 'card.num') || T(/^(cvv|cvc|cvv2|securitycode|csc|code|cvn)$/, 'card.cvv')
        || T(/^(expmonth|month|mm|expirationmonth|expmm|expirymonth|exp_month)$/, 'card.mm') || T(/^(expyear|year|yy|yyyy|expirationyear|expyy|expiryyear)$/, 'card.yyyy')
        || T(/^(exp|expiry|expiration|expdate|expirationdate|expires)$/, 'card.exp') || T(/^(holder|name|nameoncard|cardholder|cardholdername|holdername|cardname|fullname)$/, 'card.name')
        || T(/^(type|brand|cardtype|cardbrand|network)$/, 'card.brand');
      if (f) return f;
    }
    if (/^(nameoncard|cardholder|cardholdername)$/.test(raw)) return 'card.name';
    const X = sec === 'bill' ? 'bill' : sec === 'ship' || sec === '' ? 'ship' : null;
    if (X) {
      f = T(/^(firstname|first|fname|givenname|forename)$/, X + '.first') || T(/^(lastname|last|lname|surname|familyname)$/, X + '.last')
        || T(/^(address1|address|addressline1|line1|street|street1|streetaddress|addr1|addr)$/, X + '.a1') || T(/^(address2|addressline2|line2|apt|apartment|street2|addr2|unit|suite)$/, X + '.a2')
        || T(/^(city|town|locality)$/, X + '.city') || T(/^(state|province|region|statecode|provincecode|stateprovince|county)$/, X + '.state')
        || T(/^(zip|zipcode|postal|postalcode|postcode|zipcodepostal)$/, X + '.zip') || T(/^(country|countrycode|countryname|countryiso|nation)$/, X + '.country');
      if (f) return f;
      if (/^(name|fullname)$/.test(k)) return sec ? X + '.full' : 'name';
    }
    if (/^(profilename|profile|title|label|nickname|profiletitle)$/.test(raw)) return 'name';
    if (luhn(val)) return 'card.num';
    return '';
  }
  // how the bot writes each kind of value (from the sample)
  function guessStyle(f, v) {
    const s = v == null ? '' : String(v), t = typeof v;
    const st = { t: v === null ? 'null' : t };
    if (/\.state$/.test(f)) st.s = !s ? 'code' : /^[A-Z]{2}$/.test(s) ? 'code' : /^[a-z]{2}$/.test(s) ? 'lcode' : 'full';
    else if (/\.country$/.test(f)) st.s = !s ? 'name' : /^[A-Za-z]{2}$/.test(s) ? 'code' : /^[A-Za-z]{3}$/.test(s) ? 'code3' : 'name';
    else if (f === 'phone') st.s = /^\+/.test(s) ? 'plus' : /\(/.test(s) ? 'paren' : /-/.test(s) ? 'dash' : /\./.test(s) ? 'dot' : /\s/.test(s) ? 'space' : 'digits';
    else if (f === 'card.num') st.s = /\s/.test(s) ? 'spaced' : /-/.test(s) ? 'dashed' : 'plain';
    else if (f === 'card.mm') st.s = /^\d$/.test(s) ? 'm' : 'mm';
    else if (f === 'card.yyyy') st.s = digits(s).length === 2 ? 'yy' : 'yyyy';
    else if (f === 'card.exp') { const m = s.match(/^\s*(\d{1,2})\s*([\/\-. ])\s*(\d{2,4})\s*$/); st.s = m ? { sep: m[2], yl: m[3].length, ml: m[1].length } : { sep: '/', yl: 2, ml: 2 }; }
    else if (f === 'card.brand') st.s = !s ? 'title' : s === s.toUpperCase() ? 'upper' : s === s.toLowerCase() ? 'lower' : 'title';
    else if (f === 'same' || f === 'one') st.s = t === 'boolean' ? 'bool' : t === 'number' ? 'num' : /^(TRUE|FALSE)$/.test(s) ? 'TRUE' : /^(true|false)$/.test(s) ? 'true' : /^(yes|no)$/i.test(s) ? (s[0] === 'Y' || s[0] === 'N' ? 'Yes' : 'yes') : /^[yn]$/i.test(s) ? 'y' : /^[01]$/.test(s) ? '01' : 'true';
    else if (f === 'now') st.s = t === 'number' ? (v > 1e12 ? 'ms' : 's') : /^\d+$/.test(s) ? (s.length > 11 ? 'msstr' : 'sstr') : 'iso';
    else if (f === 'id') { const m = s.match(/^(.*?)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i); st.s = m ? { pre: m[1] } : t === 'number' || /^\d+$/.test(s) ? 'num' : { pre: '' }; }
    else if (/\.full$/.test(f) || f === 'card.name') st.s = 'name';
    return st;
  }
  const CC3 = { US: 'USA', CA: 'CAN', GB: 'GBR' };
  // a Kingpin value → the bot's way of writing it
  function out(f, st, v, ctx) {
    const s = st.s; let r;
    const ship = v.ship, bill = v.bill, X = /^bill\./.test(f) ? bill : ship;
    const k = f.split('.')[1];
    switch (f.split('.')[0] === 'ship' || f.split('.')[0] === 'bill' ? 'addr' : f) {
      case 'addr':
        if (k === 'state') r = s === 'full' ? B.full(X.state) : s === 'lcode' ? String(X.state).toLowerCase() : X.state;
        else if (k === 'country') r = s === 'code' ? X.country : s === 'code3' ? (CC3[X.country] || X.country) : (({ US: 'United States', CA: 'Canada', GB: 'United Kingdom' })[X.country] || X.country);
        else if (k === 'full') r = [X.first, X.last].filter(Boolean).join(' ');
        else r = X[k]; break;
      case 'name': r = v.name; break; case 'email': r = v.email; break; case 'emailPassword': r = v.emailPassword; break; case 'notes': r = v.notes; break;
      case 'phone': { const d = v.phone, t = d.length === 11 && d[0] === '1' ? d.slice(1) : d; r = t.length !== 10 ? d : s === 'dash' ? `${t.slice(0, 3)}-${t.slice(3, 6)}-${t.slice(6)}` : s === 'paren' ? `(${t.slice(0, 3)}) ${t.slice(3, 6)}-${t.slice(6)}` : s === 'dot' ? `${t.slice(0, 3)}.${t.slice(3, 6)}.${t.slice(6)}` : s === 'space' ? `${t.slice(0, 3)} ${t.slice(3, 6)} ${t.slice(6)}` : s === 'plus' ? '+1' + t : d; break; }
      case 'same': case 'one': { const b = f === 'same' ? v.same : v.one; r = s === 'bool' ? b : s === 'num' ? (b ? 1 : 0) : s === 'TRUE' ? (b ? 'TRUE' : 'FALSE') : s === 'Yes' ? (b ? 'Yes' : 'No') : s === 'yes' ? (b ? 'yes' : 'no') : s === 'y' ? (b ? 'y' : 'n') : s === '01' ? (b ? '1' : '0') : (b ? 'true' : 'false'); return r; }
      case 'card.name': r = v.card.name; break;
      case 'card.num': r = s === 'spaced' ? v.card.num.replace(/(.{4})(?=.)/g, '$1 ') : s === 'dashed' ? v.card.num.replace(/(.{4})(?=.)/g, '$1-') : v.card.num; break;
      case 'card.mm': r = s === 'm' ? String(+v.card.mm || '') : v.card.mm; break;
      case 'card.yyyy': r = s === 'yy' ? v.card.yyyy.slice(-2) : v.card.yyyy; break;
      case 'card.exp': { const o = s || {}; const m = o.ml === 1 ? String(+v.card.mm || '') : v.card.mm; r = v.card.mm ? m + (o.sep || '/') + (o.yl === 4 ? v.card.yyyy : v.card.yyyy.slice(-2)) : ''; break; }
      case 'card.cvv': r = v.card.cvv; break;
      case 'card.brand': { const b = v.card.brand || ''; r = s === 'upper' ? b.toUpperCase() : s === 'lower' ? b.toLowerCase() : b; break; }
      case 'id': r = s === 'num' ? ctx.i + 1 : (s.pre || '') + uuid(); return st.t === 'number' && s === 'num' ? r : r;
      case 'now': r = s === 'ms' ? ctx.now : s === 's' ? Math.floor(ctx.now / 1000) : s === 'msstr' ? String(ctx.now) : s === 'sstr' ? String(Math.floor(ctx.now / 1000)) : new Date(ctx.now).toISOString(); return r;
      case 'blank': return st.t === 'null' ? null : st.t === 'number' ? 0 : '';
      default: r = '';
    }
    if (st.t === 'number' && r !== '' && r != null && /^-?\d+(\.\d+)?$/.test(String(r))) return Number(r);
    return r == null ? '' : r;
  }
  // the bot's value → Kingpin's profile
  function into(p, f, val) {
    const s = val == null ? '' : String(val).trim(); if (!s && f !== 'same' && f !== 'one') return;
    const yes = /^(true|yes|y|1|on)$/i.test(s);
    const [a, k] = f.split('.');
    if (a === 'ship' || a === 'bill') {
      const P = a === 'ship' ? 'ship' : 'bill';
      const map = { first: 'First', last: 'Last', a1: 'Addr1', a2: 'Addr2', city: 'City', state: 'State', zip: 'Zip', country: 'Country' };
      if (k === 'full') { const parts = s.split(/\s+/); p[P + 'First'] = p[P + 'First'] || (parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0]); p[P + 'Last'] = p[P + 'Last'] || (parts.length > 1 ? parts[parts.length - 1] : ''); }
      else p[P + map[k]] = s;
      return;
    }
    switch (f) {
      case 'name': p.name = s; break; case 'email': p.email = p.email || s; break; case 'emailPassword': p.emailPassword = s; break; case 'phone': p.phone = p.phone || s; break; case 'notes': p.notes = s; break;
      case 'same': p.sameBilling = val === true || yes; p.__same = true; break; case 'one': p.oneCheckout = val === true || yes; break;
      case 'card.name': p.cardName = s; break; case 'card.num': p.cardNumber = s; break; case 'card.mm': p.cardExpMonth = s; break; case 'card.yyyy': p.cardExpYear = s; break; case 'card.cvv': p.cardCvv = s; break;
      case 'card.exp': { const m = s.match(/(\d{1,2})\D+(\d{2,4})/); if (m) { p.cardExpMonth = m[1]; p.cardExpYear = m[2]; } break; }
    }
  }

  /* ---------- reading a sample ---------- */
  const getAt = (o, path) => path.reduce((x, k) => x == null ? undefined : x[k], o);
  const has = (o, path) => { let x = o; for (const k of path) { if (!x || typeof x !== 'object' || !(k in x)) return false; x = x[k]; } return true; };
  function setAt(o, path, v) { let x = o; for (let i = 0; i < path.length - 1; i++) x = x[path[i]]; x[path[path.length - 1]] = v; }
  function leaves(o, pre = [], out = []) {
    for (const [k, v] of Object.entries(o)) { const p = pre.concat(k); if (isObj(v) && Object.keys(v).length) leaves(v, p, out); else out.push(p); }
    return out;
  }
  // where the profiles are in a file
  function records(j) {
    if (Array.isArray(j)) return { shape: 'array', list: j.filter(isObj) };
    if (!isObj(j)) return null;
    const arrKey = Object.keys(j).find(k => Array.isArray(j[k]) && j[k].length && j[k].every(isObj));
    if (arrKey && Object.keys(j).length <= 3) return { shape: 'wrap', key: arrKey, list: j[arrKey] };
    const vals = Object.values(j);
    if (vals.length && vals.every(v => isObj(v) && Object.keys(v).length >= 3)) {
      const k0 = Object.keys(vals[0]).sort().join(); if (vals.every(v => Object.keys(v).sort().join() === k0)) return { shape: 'map', list: vals };
    }
    return { shape: 'single', list: [j] };
  }
  function analyze(text, parseCsv) {
    const t = String(text || '').replace(/^﻿/, '').trim(); if (!t) throw new Error('Paste one of the bot’s exported files first.');
    if (/^[\[{]/.test(t)) {
      let j; try { j = JSON.parse(t); } catch (e) { throw new Error('That isn’t valid JSON — paste the whole file.'); }
      const R = records(j); if (!R || !R.list.length) throw new Error('No profiles found in that file.');
      const tpl = JSON.parse(JSON.stringify(R.list[0]));
      const paths = []; const seen = new Set();
      for (const r of R.list) for (const p of leaves(r)) { const key = JSON.stringify(p); if (!seen.has(key)) { seen.add(key); paths.push(p); } }
      const cols = paths.map(p => {
        let sample = getAt(R.list[0], p);
        for (const r of R.list) { const v = getAt(r, p); if (v !== '' && v != null) { sample = v; break; } }
        if (!has(tpl, p)) { let x = tpl; p.slice(0, -1).forEach(k => { if (!isObj(x[k])) x[k] = {}; x = x[k]; }); x[p[p.length - 1]] = sample; }
        const f = guessField(p, sample);
        return { path: p, f, st: guessStyle(f, sample), sample: Array.isArray(sample) ? JSON.stringify(sample) : sample, blank: getAt(R.list[0], p) === '' || getAt(R.list[0], p) == null, bsec: SEC(p) === 'bill' };
      });
      borrowStyles(cols);
      return { kind: 'json', shape: R.shape, key: R.key || '', tpl, cols, n: R.list.length, mapKey: R.shape === 'map' ? guessMapKey(j) : '' };
    }
    const rows = parseCsv(t).filter(r => r.some(c => String(c).trim())); if (rows.length < 2) throw new Error('A CSV needs its header row and at least one profile row.');
    const head = rows[0].map(h => String(h).trim()), first = rows[1];
    const cols = head.map((h, i) => {
      let sample = first[i] ?? ''; for (const r of rows.slice(1)) if (String(r[i] ?? '').trim()) { sample = r[i]; break; }
      const f = guessField([h], sample); return { path: [h], i, f, st: guessStyle(f, sample), sample, blank: !String(first[i] ?? '').trim(), bsec: SEC([h]) === 'bill' };
    });
    borrowStyles(cols);
    return { kind: 'csv', head, cols, n: rows.length - 1, tplRow: first.map(String) };
  }
  // billing left empty in the sample ("same as shipping"): write it the way shipping is written
  function borrowStyles(cols) {
    for (const c of cols) if (/^bill\./.test(c.f) && (c.sample === '' || c.sample == null)) { const s = cols.find(x => x.f === 'ship.' + c.f.slice(5)); if (s && s.st.s !== undefined) c.st = Object.assign({}, s.st, { t: c.st.t === 'null' ? 'null' : s.st.t }); }
  }
  // a Valor-style { "<id>": {...} } file: is the key the profile's id or its name?
  function guessMapKey(j) { const [k, v] = Object.entries(j)[0] || []; if (!v) return 'id'; const nameKey = Object.keys(v).find(x => /^(name|profilename|title)$/i.test(x)); return nameKey && v[nameKey] === k ? 'name' : 'id'; }

  /* ---------- a taught format → a working import / export ---------- */
  const SAFE = new Set(['', 'blank']);
  function build(def) {
    const live = def.cols.filter(c => !SAFE.has(c.f));
    const fmt = {
      id: def.id, name: def.name, ext: def.ext, color: def.color || '#8a93a6', mark: def.mark || def.name.slice(0, 2), custom: true, csv: def.kind === 'csv',
      write(list) {
        const now = Date.now(), vs = list.map(B.view);
        if (def.kind === 'csv') {
          const rows = vs.map((v, i) => def.cols.map(c => {
            if (c.f === '') return c.keep ?? '';
            if ((/^bill\./.test(c.f) || c.bsec) && v.same && c.blank) return '';
            const r = out(c.f, c.st, v, { i, now }); return r == null ? '' : String(r);
          }));
          const cell = x => { x = x == null ? '' : String(x); return /[",\n\r]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
          return [def.head, ...rows].map(r => r.map(cell).join(',')).join('\n') + '\n';
        }
        const recs = vs.map((v, i) => {
          const o = JSON.parse(JSON.stringify(def.tpl));
          for (const c of def.cols) {
            if (c.f === '') continue;
            if ((/^bill\./.test(c.f) || c.bsec) && v.same && c.blank) { setAt(o, c.path, c.st.t === 'null' ? null : c.st.t === 'number' ? 0 : ''); continue; }
            setAt(o, c.path, out(c.f, c.st, v, { i, now }));
          }
          return o;
        });
        let res;
        if (def.shape === 'map') { res = {}; recs.forEach((o, i) => { const idc = def.cols.find(c => c.f === 'id'); const k = def.mapKey === 'name' ? (vs[i].name || 'Profile ' + (i + 1)) : (idc ? getAt(o, idc.path) : uuid()); res[k] = o; }); }
        else if (def.shape === 'wrap') res = Object.assign({}, def.wrapTpl || {}, { [def.key]: recs });
        else if (def.shape === 'single' && recs.length === 1) res = recs[0];
        else res = recs;
        return JSON.stringify(res, null, 2);
      },
    };
    const toProfile = get => {
      const p = { name: '', email: '', emailPassword: '', phone: '', shipFirst: '', shipLast: '', shipAddr1: '', shipAddr2: '', shipCity: '', shipState: '', shipZip: '', shipCountry: 'US', sameBilling: true, billFirst: '', billLast: '', billAddr1: '', billAddr2: '', billCity: '', billState: '', billZip: '', billCountry: '', cardName: '', cardNumber: '', cardExpMonth: '', cardExpYear: '', cardCvv: '', oneCheckout: false, notes: '' };
      for (const c of live) if (!['id', 'now'].includes(c.f)) into(p, c.f, get(c));
      if (!p.__same) p.sameBilling = !p.billAddr1; delete p.__same;
      if (p.sameBilling === false && !p.billAddr1) p.sameBilling = true;
      // the same field cleanup the built-in bots get
      p.phone = digits(p.phone); p.cardNumber = digits(p.cardNumber);
      p.cardExpMonth = digits(p.cardExpMonth) ? String(+digits(p.cardExpMonth)).padStart(2, '0') : ''; const y = digits(p.cardExpYear); p.cardExpYear = !y ? '' : y.length <= 2 ? '20' + y.padStart(2, '0') : y;
      p.shipState = B.code(p.shipState); p.billState = B.code(p.billState); p.shipCountry = B.ccode(p.shipCountry); if (p.billCountry) p.billCountry = B.ccode(p.billCountry);
      if (!p.cardName) p.cardName = [p.shipFirst, p.shipLast].filter(Boolean).join(' ');
      if (p.sameBilling) ['First', 'Last', 'Addr1', 'Addr2', 'City', 'State', 'Zip', 'Country'].forEach(k => p['bill' + k] = '');
      return p;
    };
    if (def.kind === 'csv') {
      const sig = def.cols.filter(c => c.f).map(c => norm(c.path[0]));
      fmt.detectCsv = head => { const h = new Set(head.map(norm)); const hit = sig.filter(s => h.has(s)).length; return sig.length >= 3 && hit / sig.length >= 0.8 && def.head.length === head.length; };
      fmt.readRows = (head, rows) => { const H = head.map(norm); return rows.map(r => toProfile(c => { const i = H.indexOf(norm(c.path[0])); return i < 0 ? '' : r[i]; })).filter(p => p.name || p.email || p.cardNumber); };
    } else {
      const sig = live.map(c => c.path), cardP = live.find(c => c.f === 'card.num');
      fmt.detect = j => { const R = records(j); if (!R || !R.list.length || R.shape !== def.shape) return false; const r = R.list[0]; const hit = sig.filter(p => has(r, p)).length; return sig.length >= 3 && hit / sig.length >= 0.8 && (!cardP || has(r, cardP.path)); };
      fmt.read = j => records(j).list.map(r => toProfile(c => getAt(r, c.path))).filter(p => p.name || p.email || p.cardNumber);
    }
    return fmt;
  }
  // keep only the layout: values Kingpin fills in are wiped from the sample (no one's card or address is stored)
  function scrub(a, name, id) {
    const def = { id: id || 'cf_' + uuid().slice(0, 8), name: name.trim(), kind: a.kind, shape: a.shape, key: a.key, mapKey: a.mapKey,
      ext: '.' + (name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'bot') + (a.kind === 'csv' ? '.csv' : '.json'),
      mark: name.trim().replace(/[^A-Za-z0-9]/g, '').slice(0, 2) || '?', color: ['#7c5cff', '#ef5b5b', '#4fb3ff', '#3ecf8e', '#f5a524', '#e86bd1', '#56c2c2'][Math.abs([...name].reduce((h, c) => h * 31 + c.charCodeAt(0) | 0, 7)) % 7],
      cols: a.cols.map(c => {
        const keep = c.f === '' ? (c.sample == null ? c.sample : (luhn(c.sample) || /^\d{3,4}$/.test(String(c.sample)) && /cvv|cvc/i.test(c.path.join()) ? '' : c.sample)) : undefined;
        return Object.assign({ path: c.path, f: c.f, st: c.st, blank: !!c.blank, bsec: !!c.bsec }, c.f === '' ? { keep } : {});
      }),
      createdAt: Date.now() };
    if (a.kind === 'csv') def.head = a.head;
    else {
      const tpl = JSON.parse(JSON.stringify(a.tpl));
      for (const c of def.cols) setAt(tpl, c.path, c.f === '' ? c.keep : (c.st.t === 'null' ? null : c.st.t === 'number' ? 0 : c.st.t === 'boolean' ? false : ''));
      def.tpl = tpl;
    }
    return def;
  }
  // the bot formats saved in this account, added to Import / Export
  function install() {
    const F = B.FORMATS;
    for (let i = F.length - 1; i >= 0; i--) if (F[i].custom) { delete B.byId[F[i].id]; F.splice(i, 1); }
    for (const d of (typeof state !== 'undefined' && state.customFormats) || []) { try { const f = build(d); F.unshift(f); B.byId[f.id] = f; } catch (e) { console.warn('bot format', d.name, e); } }
  }
  return { analyze, build, scrub, install, FIELDS, LABEL, luhn, guessStyle };
})();
if (typeof module !== 'undefined') module.exports = CustomFmt;

/* ---------- the "Teach Kingpin a bot" window ---------- */
let CFM = { a: null, editId: '' };
function openCustomFmt(editId) {
  CFM = { a: null, editId: editId || '' };
  const d = editId && (state.customFormats || []).find(x => x.id === editId);
  let dlg = document.getElementById('dlgCustomFmt');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'dlgCustomFmt'; dlg.className = 'wide';
    dlg.innerHTML = `<div class="dhead">Teach Kingpin a bot’s profile format<button class="ghost sm x" data-close>✕</button></div>
      <div class="dbody">
        <div class="small muted" style="margin-bottom:10px">Export a profile file from the bot (one test profile is enough — fake card numbers are fine), then paste it here or load the file. Kingpin works out which value is which and how the bot writes it. Only the layout is saved — never the sample’s cards or addresses.</div>
        <div class="grid2"><label>Bot name<input id="cfName" placeholder="e.g. Refract"></label><div style="align-self:end"><button id="cfFile">Load the bot’s file…</button><input type="file" id="cfFileIn" hidden accept=".json,.csv,.txt,application/json,text/csv"></div></div>
        <textarea id="cfText" rows="6" class="mono" placeholder='Paste the bot’s exported file here (JSON or CSV)' style="width:100%;margin-top:8px"></textarea>
        <div class="hstack" style="margin-top:8px"><button class="primary sm" id="cfRead">Read it</button><span class="small muted" id="cfStat"></span></div>
        <div id="cfMap"></div>
      </div>
      <div class="dfoot"><button class="danger" id="cfDel" style="margin-right:auto" hidden>Delete this bot</button><button data-close>Cancel</button><button class="primary" id="cfSave" disabled>Save bot format</button></div>`;
    document.body.appendChild(dlg);
    dlg.querySelectorAll('[data-close]').forEach(b => b.onclick = () => dlg.close());
    $('#cfFile').onclick = () => $('#cfFileIn').click();
    $('#cfFileIn').onchange = async () => { const f = $('#cfFileIn').files[0]; $('#cfFileIn').value = ''; if (!f) return; $('#cfText').value = await f.text(); if (!$('#cfName').value.trim()) $('#cfName').value = (f.name.split(/[-_. ]/)[0] || '').replace(/^\w/, c => c.toUpperCase()); cfRead(); };
    $('#cfRead').onclick = cfRead;
    $('#cfSave').onclick = cfSave;
    $('#cfDel').onclick = async () => { if (!await ask(`Delete the “${$('#cfName').value}” bot format?`)) return; state.customFormats = (state.customFormats || []).filter(x => x.id !== CFM.editId); CustomFmt.install(); save(); dlg.close(); if (typeof renderExport === 'function' && document.getElementById('dlgExport').open) renderExport(); toast('Bot format deleted'); };
  }
  $('#cfName').value = d ? d.name : ''; $('#cfText').value = ''; $('#cfMap').innerHTML = ''; $('#cfStat').textContent = ''; $('#cfSave').disabled = true; $('#cfDel').hidden = !d;
  if (d) { CFM.a = { kind: d.kind, shape: d.shape, key: d.key, mapKey: d.mapKey, head: d.head, tpl: d.tpl, cols: d.cols.map(c => Object.assign({}, c, { sample: c.f === '' ? c.keep : '' })), n: 0, edit: true }; cfShow(); $('#cfSave').disabled = false; $('#cfStat').textContent = 'Change any match below, or paste a new sample and Read it.'; }
  dlg.showModal();
}
function cfMask(c) {
  const v = c.sample; if (CFM.a && CFM.a.edit && c.f) return '<span class="faint">—</span>'; if (v === '' || v == null) return '<span class="faint">(empty)</span>';
  let s = typeof v === 'string' ? v : JSON.stringify(v);
  if (c.f === 'card.num' || CustomFmt.luhn(s)) s = '•••• ' + s.replace(/\D/g, '').slice(-4);
  else if (c.f === 'card.cvv') s = '•••';
  else if (c.f === 'emailPassword') s = '••••••';
  return esc(s.length > 40 ? s.slice(0, 40) + '…' : s);
}
function cfRead() {
  try {
    CFM.a = CustomFmt.analyze($('#cfText').value, parseDelimited);
    const n = CFM.a.cols.filter(c => c.f).length, card = CFM.a.cols.some(c => c.f === 'card.num');
    $('#cfStat').innerHTML = `${CFM.a.kind === 'csv' ? 'CSV' : 'JSON'} · ${plural(CFM.a.n, 'profile')} in the sample · matched <b>${n}</b> of ${CFM.a.cols.length} values${card ? '' : ' · <span style="color:var(--warn)">no card number found — pick it below</span>'}`;
    cfShow(); $('#cfSave').disabled = false;
  } catch (e) { $('#cfStat').textContent = e.message; $('#cfMap').innerHTML = ''; $('#cfSave').disabled = true; }
}
function cfShow() {
  const opts = sel => CustomFmt.FIELDS.map(([k, l]) => `<option value="${k}" ${k === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#cfMap').innerHTML = `<div class="cfmap"><div class="cfh small muted"><span>In the bot’s file</span><span>Sample value</span><span>Is Kingpin’s…</span></div>
    ${CFM.a.cols.map((c, i) => `<div class="cfr ${c.f ? '' : 'un'}"><span class="mono small cfp" title="${esc(c.path.join(' › '))}">${esc(c.path.join(' › '))}</span><span class="small cfv">${cfMask(c)}</span><select data-cf="${i}">${opts(c.f)}</select></div>`).join('')}</div>`;
  $('#cfMap').querySelectorAll('[data-cf]').forEach(s => s.onchange = () => { const c = CFM.a.cols[+s.dataset.cf]; c.f = s.value; c.st = c.sample !== '' && c.sample != null ? cfStyle(c.f, c.sample) : Object.assign(cfStyle(c.f, c.sample), { t: c.st.t }); s.closest('.cfr').classList.toggle('un', !c.f); });
}
const cfStyle = (f, v) => { try { return CustomFmt.guessStyle(f, v); } catch (_) { return {}; } };
function cfSave() {
  const name = $('#cfName').value.trim(); if (!name) { toast('Give the bot a name'); $('#cfName').focus(); return; }
  if (!CFM.a) return;
  if (!CFM.a.cols.some(c => c.f === 'card.num')) { toast('Pick which value is the card number'); return; }
  const def = CustomFmt.scrub(CFM.a, name, CFM.editId || '');
  state.customFormats = (state.customFormats || []).filter(x => x.id !== def.id).concat(def);
  CustomFmt.install(); save();
  document.getElementById('dlgCustomFmt').close();
  if (typeof EXP !== 'undefined') { EXP.fmt = def.id; try { localStorage.setItem('crown.expFmt', def.id); } catch (_) { } }
  if (document.getElementById('dlgExport') && document.getElementById('dlgExport').open && typeof renderExport === 'function') renderExport();
  toast(`${name} added — it’s in Export, and Import recognizes its files`);
}
