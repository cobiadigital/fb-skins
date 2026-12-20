/* FB Skins home-screen app: build Marketplace and Events searches, save them, and see what's new. */
(() => {
  'use strict';
  const F = FBURLS;
  const $ = (s) => document.querySelector(s);
  const main = $('#main');

  // ---------- small helpers ----------
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const opt = ([v, label], cur) => h('option', { value: v, selected: String(cur ?? '') === v }, label);
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.remove('show'), 2600);
  }
  function ago(ms) {
    if (!ms) return 'never';
    const m = Math.round((Date.now() - ms) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const hr = Math.round(m / 60);
    if (hr < 36) return `${hr} h ago`;
    return `${Math.round(hr / 24)} days ago`;
  }

  // ---------- local state ----------
  const LS = {
    get: (k, d) => { try { const v = localStorage.getItem('fbskins.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => localStorage.setItem('fbskins.' + k, JSON.stringify(v)),
  };
  const state = {
    tab: LS.get('tab', 'marketplace'),
    token: LS.get('token', ''),
    linkMode: LS.get('linkMode', 'auto'),
    config: null,
    searches: [],
    places: { mp_location: [], ev_location: [], ev_category: [] },
    mp: LS.get('mpDraft', { location: '', locationName: '', query: '', category: '', minPrice: '', maxPrice: '', daysSinceListed: '', sortBy: 'creation_time_descend', conditions: [], delivery: '', exact: false }),
    ev: LS.get('evDraft', { locationId: '', locationName: '', query: '', categoryId: '', categoryName: '', datePreset: 'weekend', from: '', to: '' }),
    editing: { marketplace: null, events: null },
    expanded: {},
  };
  const saveDrafts = () => { LS.set('mpDraft', state.mp); LS.set('evDraft', state.ev); };

  // ---------- API ----------
  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
    return data;
  }
  const ready = () => state.config && state.config.tokenConfigured && state.config.authed;

  async function refresh() {
    try {
      state.config = await api('GET', '/api/config');
      $('#version').textContent = state.config.version;
      if (ready()) {
        const [s, p] = await Promise.all([api('GET', '/api/searches'), api('GET', '/api/places')]);
        state.searches = s.searches;
        state.places = p;
      }
    } catch (e) {
      toast('Could not reach the server: ' + e.message);
    }
    const total = state.searches.reduce((n, s) => n + (s.newCount || 0), 0);
    const pill = $('#newTotal');
    pill.hidden = !total;
    pill.textContent = total;
    render();
  }

  // ---------- opening Facebook ----------
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  function openFb(url) {
    let mode = state.linkMode;
    if (mode === 'auto') mode = isIOS && standalone ? 'safari' : 'tab';
    if (mode === 'safari') {
      // Hands the link to real Safari (where the userscript runs) instead of the in-app viewer.
      location.href = url.replace(/^https:\/\//, 'x-safari-https://');
    } else if (mode === 'copy') {
      navigator.clipboard.writeText(url).then(() => toast('Link copied. Paste it into Safari.'), () => prompt('Copy this link', url));
    } else {
      window.open(url, '_blank', 'noopener');
    }
  }

  // ---------- views ----------
  function chipGroup(options, isOn, onTap) {
    return h('div', { class: 'chips' }, options.map(([v, label]) =>
      h('button', { type: 'button', class: 'chip', 'aria-pressed': isOn(v) ? 'true' : 'false', onclick: () => onTap(v) }, label)));
  }

  function needSetup() {
    const c = state.config;
    if (!c) return h('div', { class: 'empty' }, 'Loading…');
    if (!c.tokenConfigured) {
      return h('div', { class: 'card' },
        h('h3', { text: 'One-time setup' }),
        h('ol', { class: 'steps' },
          h('li', {}, 'In the Cloudflare dashboard open Workers & Pages → fb-skins → Settings → Variables and Secrets.'),
          h('li', {}, 'Add a Secret named ', h('code', { text: 'APP_TOKEN' }), ' with any long random value (a password manager can make one).'),
          h('li', {}, 'Come back here, tap ⚙︎ and paste the same value.')));
    }
    return h('div', { class: 'card' },
      h('h3', { text: 'Enter your token' }),
      h('p', { class: 'muted', text: 'Paste the APP_TOKEN value you set on the Worker. It is stored on this phone only.' }),
      h('button', { class: 'btn primary', onclick: renderSettings }, 'Open settings'));
  }

  function mpView() {
    const p = state.mp;
    const upd = (k) => (e) => { p[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; saveDrafts(); };
    const locs = state.places.mp_location || [];
    const editing = state.editing.marketplace;
    return h('div', {},
      h('div', { class: 'card' },
        editing ? h('p', { class: 'muted' }, 'Editing saved search “', editing.name, '”. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); state.editing.marketplace = null; render(); } }, 'Stop editing')) : null,
        h('label', { class: 'f', for: 'mpq' }, 'Search for'),
        h('input', { id: 'mpq', type: 'text', placeholder: 'e.g. standing desk', value: p.query, oninput: upd('query'), enterkeyhint: 'search' }),
        h('label', { class: 'toggle' }, h('input', { type: 'checkbox', checked: p.exact, onchange: upd('exact') }), 'Exact words only'),
        h('label', { class: 'f', for: 'mploc' }, 'Location'),
        h('input', { id: 'mploc', type: 'text', list: 'mplocs', placeholder: 'City slug like denver, or a saved location', value: p.locationName || p.location,
          oninput: (e) => {
            const v = e.target.value.trim();
            const hit = locs.find((l) => l.name.toLowerCase() === v.toLowerCase());
            p.location = hit ? hit.id : v.toLowerCase().replace(/[^a-z0-9]+/g, '');
            p.locationName = hit ? hit.name : '';
            saveDrafts();
          } }),
        h('datalist', { id: 'mplocs' }, locs.map((l) => h('option', { value: l.name }))),
        h('p', { class: 'hint', text: 'Leave blank to use the location set in Facebook. The userscript can save the exact location from any Marketplace page.' }),
        h('label', { class: 'f', for: 'mpcat' }, 'Category'),
        h('select', { id: 'mpcat', onchange: upd('category') }, F.MP_CATEGORIES.map((c) => opt(c, p.category))),
        h('p', { class: 'hint', text: 'Category is used when the search box is empty.' }),
        h('div', { class: 'row' },
          h('div', {}, h('label', { class: 'f' }, 'Min $'), h('input', { type: 'number', inputmode: 'numeric', min: 0, value: p.minPrice, oninput: upd('minPrice') })),
          h('div', {}, h('label', { class: 'f' }, 'Max $'), h('input', { type: 'number', inputmode: 'numeric', min: 0, value: p.maxPrice, oninput: upd('maxPrice') }))),
        h('label', { class: 'f' }, 'Listed'),
        chipGroup(F.MP_DAYS, (v) => String(p.daysSinceListed || '') === v, (v) => { p.daysSinceListed = v; saveDrafts(); render(); }),
        h('label', { class: 'f' }, 'Condition'),
        chipGroup(F.MP_CONDITIONS, (v) => p.conditions.includes(v), (v) => {
          p.conditions = p.conditions.includes(v) ? p.conditions.filter((x) => x !== v) : [...p.conditions, v];
          saveDrafts(); render();
        }),
        h('label', { class: 'f' }, 'Delivery'),
        chipGroup(F.MP_DELIVERY, (v) => (p.delivery || '') === v, (v) => { p.delivery = v; saveDrafts(); render(); }),
        h('label', { class: 'f', for: 'mpsort' }, 'Sort'),
        h('select', { id: 'mpsort', onchange: upd('sortBy') }, F.MP_SORTS.map((s) => opt(s, p.sortBy || 'best_match'))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: () => openFb(F.marketplaceUrl(p)) }, 'Search on Facebook'),
          h('button', { class: 'btn', onclick: () => saveSearch('marketplace', { ...p }, F.describeMarketplace(p)) }, editing ? 'Update saved' : 'Save search'))));
  }

  function evView() {
    const p = state.ev;
    const upd = (k) => (e) => { p[k] = e.target.value; saveDrafts(); };
    const cities = state.places.ev_location || [];
    const saved = state.places.ev_category || [];
    const cats = [...saved, ...F.EV_KNOWN_CATEGORIES.filter((k) => !saved.some((c) => c.id === k.id))];
    const editing = state.editing.events;
    const dates = F.eventDates(p.datePreset, p.from, p.to);
    return h('div', {},
      h('div', { class: 'card' },
        editing ? h('p', { class: 'muted' }, 'Editing saved search “', editing.name, '”. ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); state.editing.events = null; render(); } }, 'Stop editing')) : null,
        h('label', { class: 'f', for: 'evcity' }, 'City'),
        h('select', { id: 'evcity', onchange: (e) => {
          const c = cities.find((x) => x.id === e.target.value);
          p.locationId = c ? c.id : ''; p.locationName = c ? c.name : ''; saveDrafts(); render();
        } },
          h('option', { value: '' }, cities.length ? 'Pick a city…' : 'No cities saved yet'),
          cities.map((c) => h('option', { value: c.id, selected: c.id === p.locationId }, c.name))),
        cities.length ? null : h('p', { class: 'hint' }, 'Add cities from Facebook: open Events search in Safari and pick any city in Facebook’s Location filter. The userscript adds it here automatically. Or paste such a link in Settings.'),
        h('label', { class: 'f' }, 'When'),
        chipGroup(F.EV_PRESETS, (v) => p.datePreset === v, (v) => { p.datePreset = v; saveDrafts(); render(); }),
        p.datePreset === 'range' ? h('div', { class: 'row' },
          h('div', {}, h('label', { class: 'f' }, 'From'), h('input', { type: 'date', value: p.from, onchange: (e) => { p.from = e.target.value; if (!p.to || p.to < p.from) p.to = p.from; saveDrafts(); render(); } })),
          h('div', {}, h('label', { class: 'f' }, 'To'), h('input', { type: 'date', value: p.to, min: p.from, onchange: (e) => { p.to = e.target.value; saveDrafts(); render(); } }))) : null,
        h('p', { class: 'hint', text: dates ? (dates.from === dates.to ? dates.from : `${dates.from} to ${dates.to}`) : 'Upcoming events, any date' }),
        h('label', { class: 'f', for: 'evcat' }, 'Category'),
        h('select', { id: 'evcat', onchange: (e) => {
          const v = e.target.value;
          if (v.startsWith('id:')) { const c = cats.find((x) => x.id === v.slice(3)); p.categoryId = c.id; p.categoryName = c.name; }
          else if (v.startsWith('w:')) { p.categoryId = ''; p.categoryName = v.slice(2); }
          else { p.categoryId = ''; p.categoryName = ''; }
          saveDrafts();
        } },
          h('option', { value: '' }, 'All categories'),
          cats.length ? h('optgroup', { label: 'Facebook categories' }, cats.map((c) => h('option', { value: 'id:' + c.id, selected: c.id === p.categoryId }, c.name))) : null,
          h('optgroup', { label: 'As search words' }, F.EV_CATEGORY_WORDS.filter((w) => !cats.some((c) => c.name.toLowerCase() === w.toLowerCase()))
            .map((w) => h('option', { value: 'w:' + w, selected: !p.categoryId && p.categoryName === w }, w)))),
        h('p', { class: 'hint', text: 'Events search only works on Facebook’s desktop site. In Safari on facebook.com, tap aA › Request Desktop Website once, or Facebook shows “link may be broken”.' }),
        h('label', { class: 'f', for: 'evq' }, 'Keywords (optional)'),
        h('input', { id: 'evq', type: 'text', placeholder: 'e.g. jazz, trivia, NYE', value: p.query, oninput: upd('query'), enterkeyhint: 'search' }),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: () => openFb(F.eventsUrl(p, p.baseFilters || {})) }, 'Search on Facebook'),
          h('button', { class: 'btn', onclick: () => saveSearch('events', { ...p }, F.describeEvents(p)) }, editing ? 'Update saved' : 'Save search'))));
  }

  function savedView() {
    if (!state.searches.length) return h('div', { class: 'empty' }, 'No saved searches yet. Build one on the Marketplace or Events tab and tap Save search.');
    return h('div', {}, state.searches.map((s) => {
      const desc = s.kind === 'events' ? F.describeEvents(s.params) : F.describeMarketplace(s.params);
      const open = state.expanded[s.id];
      return h('div', { class: 'card saved' },
        h('h3', {}, s.name, h('span', { class: 'kind', text: s.kind === 'events' ? 'Events' : 'Market' }), s.newCount ? h('span', { class: 'pill', text: `${s.newCount} new` }) : null),
        h('div', { class: 'muted', text: desc }),
        h('div', { class: 'muted', text: `Last checked ${ago(s.lastVisit)} · ${s.totalSeen} seen` }),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary small', onclick: () => openFb(F.urlFor(s)) }, 'Open'),
          s.newCount ? h('button', { class: 'btn small', onclick: () => toggleNew(s) }, open ? 'Hide new' : 'What’s new') : null,
          h('button', { class: 'btn small', onclick: () => editSearch(s) }, 'Edit'),
          h('button', { class: 'btn small', onclick: () => renameSearch(s) }, 'Rename'),
          h('button', { class: 'btn small danger', onclick: () => deleteSearch(s) }, 'Delete')),
        open ? h('ul', { class: 'newlist' }, (open.items || []).map((it) =>
          h('li', {}, h('a', { href: it.url || '#', onclick: (e) => { e.preventDefault(); if (it.url) openFb(it.url); } }, it.title || it.id), it.extra ? h('div', { class: 'muted', text: it.extra }) : null))) : null);
    }));
  }

  async function toggleNew(s) {
    if (state.expanded[s.id]) { delete state.expanded[s.id]; render(); return; }
    try {
      const d = await api('GET', '/api/searches/' + s.id);
      state.expanded[s.id] = { items: d.newItems };
      render();
    } catch (e) { toast(e.message); }
  }

  function editSearch(s) {
    if (s.kind === 'events') state.ev = { ...state.ev, ...s.params };
    else state.mp = { ...state.mp, ...s.params };
    state.editing[s.kind] = s;
    saveDrafts();
    setTab(s.kind);
  }

  async function renameSearch(s) {
    const name = prompt('Name', s.name);
    if (!name) return;
    await api('PUT', '/api/searches/' + s.id, { name }).catch((e) => toast(e.message));
    refresh();
  }

  async function deleteSearch(s) {
    if (!confirm(`Delete “${s.name}”?`)) return;
    await api('DELETE', '/api/searches/' + s.id).catch((e) => toast(e.message));
    refresh();
  }

  async function saveSearch(kind, params, suggested) {
    if (!ready()) { renderSettings(); return; }
    if (kind === 'events' && !params.locationId && !confirm('No city picked. Save anyway?')) return;
    try {
      const editing = state.editing[kind];
      if (editing) {
        await api('PUT', '/api/searches/' + editing.id, { params });
        state.editing[kind] = null;
        toast('Saved search updated');
      } else {
        const name = prompt('Name this search', suggested.slice(0, 80));
        if (!name) return;
        await api('POST', '/api/searches', { kind, name, params });
        toast('Saved');
      }
      refresh();
    } catch (e) { toast(e.message); }
  }

  function renderSettings() {
    main.replaceChildren(h('div', {},
      h('div', { class: 'card' },
        h('h3', { text: 'Settings' }),
        h('label', { class: 'f', for: 'tok' }, 'App token'),
        h('input', { id: 'tok', type: 'password', autocomplete: 'off', value: state.token, placeholder: 'Same value as the APP_TOKEN secret' }),
        h('label', { class: 'f', for: 'lm' }, 'How links open'),
        h('select', { id: 'lm' }, [
          ['auto', 'Automatic (Safari when installed on Home Screen)'],
          ['safari', 'Always hand off to Safari'],
          ['tab', 'New tab'],
          ['copy', 'Copy the link'],
        ].map((o) => opt(o, state.linkMode))),
        h('p', { class: 'hint', text: 'The userscript only runs in Safari itself, so links from the Home Screen app are handed to Safari. If that ever opens the Facebook app, use “Copy the link”.' }),
        h('div', { class: 'actions' },
          h('button', { class: 'btn primary', onclick: async () => {
            state.token = $('#tok').value.trim(); LS.set('token', state.token);
            state.linkMode = $('#lm').value; LS.set('linkMode', state.linkMode);
            await refresh();
            toast(ready() ? 'Connected' : 'Token not accepted');
          } }, 'Save'),
          h('button', { class: 'btn', onclick: render }, 'Back'))),
      h('div', { class: 'card' },
        h('h3', { text: 'Import from a Facebook link' }),
        h('p', { class: 'muted', text: 'Paste an Events search link (after picking a city or category in Facebook) or a Marketplace link to save its city, category and filters here.' }),
        h('input', { id: 'imp', type: 'url', placeholder: 'https://www.facebook.com/events/search/?q=…' }),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: importLink }, 'Import'))),
      h('div', { class: 'card' },
        h('h3', { text: 'Safari userscript' }),
        h('p', { class: 'muted' }, 'Hides or marks ads, stops Facebook bouncing you into its app, adds a filter panel and NEW badges. Install it with the Userscripts app, then in the script’s ⚙︎ panel on Facebook enter this site’s address (', h('code', { text: location.origin }), ') and the same token.'),
        h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/fb-skins-events.user.js' }, 'Events userscript'), h('a', { class: 'btn', href: '/fb-skins-marketplace.user.js' }, 'Marketplace userscript')))));
  }

  async function importLink() {
    const raw = $('#imp').value.trim().replace(/&amp;/g, '&'); // links copied from some apps arrive HTML-escaped
    let u;
    try { u = new URL(raw); } catch { toast('That is not a link'); return; }
    if (!/facebook\.com$/.test(u.hostname)) { toast('Not a Facebook link'); return; }
    if (!ready()) { toast('Save your token first'); return; }
    const ev = F.parseEventsUrl(u.href);
    if (ev) {
      if (ev.locationId) {
        const name = prompt('Name for this city', state.ev.locationName || 'City');
        if (name) await api('POST', '/api/places', { kind: 'ev_location', id: ev.locationId, name });
        state.ev.locationId = ev.locationId; state.ev.locationName = name || '';
      }
      if (ev.categoryId) {
        const name = prompt('Name for this category', 'Category');
        if (name) await api('POST', '/api/places', { kind: 'ev_category', id: ev.categoryId, name });
        state.ev.categoryId = ev.categoryId; state.ev.categoryName = name || '';
      }
      if (ev.query) state.ev.query = ev.query;
      state.ev.baseFilters = ev.filters;
      saveDrafts();
      toast('Imported');
      await refresh();
      setTab('events');
      return;
    }
    const mp = F.parseMarketplaceUrl(u.href);
    if (mp) {
      if (mp.location && /^\d+$/.test(mp.location)) {
        const name = prompt('Name for this location', 'My area');
        if (name) { await api('POST', '/api/places', { kind: 'mp_location', id: mp.location, name }); mp.locationName = name; }
      }
      state.mp = { ...state.mp, ...mp };
      saveDrafts();
      toast('Imported');
      await refresh();
      setTab('marketplace');
      return;
    }
    toast('Use an Events search or Marketplace link');
  }

  function render() {
    document.querySelectorAll('.tabs button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === state.tab)));
    if (!ready()) { main.replaceChildren(needSetup()); return; }
    main.replaceChildren(state.tab === 'events' ? evView() : state.tab === 'saved' ? savedView() : mpView());
  }

  function setTab(t) {
    state.tab = t; LS.set('tab', t);
    render();
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('.tabs button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#settingsBtn').addEventListener('click', renderSettings);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  refresh();
})();
