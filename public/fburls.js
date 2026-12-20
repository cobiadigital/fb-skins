// Facebook URL builders and parsers, shared by the web app.
// The userscripts (fb-skins-events.user.js, fb-skins-marketplace.user.js) carry a copy of this block: keep the two in step.
// ---- FBURLS START ----
const FBURLS = (() => {
  const FB = 'https://www.facebook.com';

  const MP_SORTS = [
    ['best_match', 'Best match'],
    ['creation_time_descend', 'Newest first'],
    ['price_ascend', 'Price: low to high'],
    ['price_descend', 'Price: high to low'],
    ['distance_ascend', 'Distance: nearest first'],
  ];
  const MP_CONDITIONS = [
    ['new', 'New'],
    ['used_like_new', 'Like new'],
    ['used_good', 'Good'],
    ['used_fair', 'Fair'],
  ];
  const MP_DAYS = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days']];
  const MP_DELIVERY = [['', 'All'], ['local_pick_up', 'Local pickup'], ['shipping', 'Shipping']];
  const MP_CATEGORIES = [
    ['', 'All categories'], ['vehicles', 'Vehicles'], ['propertyrentals', 'Property rentals'],
    ['apparel', 'Apparel'], ['classifieds', 'Classifieds'], ['electronics', 'Electronics'],
    ['entertainment', 'Entertainment'], ['family', 'Family'], ['free', 'Free stuff'],
    ['garden', 'Garden & outdoor'], ['hobbies', 'Hobbies'], ['home', 'Home goods'],
    ['home-improvements', 'Home improvement'], ['instruments', 'Musical instruments'],
    ['office-supplies', 'Office supplies'], ['pets', 'Pet supplies'], ['sports', 'Sporting goods'],
    ['toys', 'Toys & games'],
  ];
  const EV_PRESETS = [
    ['any', 'Any date'], ['today', 'Today'], ['tomorrow', 'Tomorrow'],
    ['weekend', 'This weekend'], ['next7', 'Next 7 days'], ['range', 'Pick dates'],
  ];
  // Fallback event categories: used as search words until the real Facebook
  // category id has been learned from a Facebook page by the userscript.
  const EV_CATEGORY_WORDS = [
    'Music', 'Comedy', 'Food', 'Drinks', 'Nightlife', 'Party', 'Art', 'Theater', 'Dance',
    'Film', 'Sports', 'Fitness', 'Family', 'Crafts', 'Shopping', 'Networking', 'Gardening',
  ];

  // Facebook event category ids confirmed from real Facebook links. More get learned by the userscript.
  const EV_KNOWN_CATEGORIES = [
    { id: '408796459759099', name: 'Classics' },
    { id: '2104121139850100', name: 'Comedy' },
    { id: '218604428523167', name: 'Crafts' },
    { id: '131382910960785', name: 'Dance' },
    { id: '265736553952737', name: 'Drinks' },
    { id: '1051372811541370', name: 'Fitness & Workouts' },
    { id: '2277460678954260', name: 'Foods' },
    { id: '10156104417160727', name: 'Games' },
    { id: '1567782036806700', name: 'Gardening' },
    { id: '1266205950078173', name: 'Health & Medical' },
    { id: '364762677359375', name: 'Healthy Living & Self-Care' },
    { id: '815763875218192', name: 'Home & Garden' },
    { id: '10155994924430727', name: 'Music & Audio' },
    { id: '2375346995933355', name: 'Parties' },
    { id: '2360264360882382', name: 'Professional Networking' },
    { id: '780572978806377', name: 'Religions' },
    { id: '763753720643356', name: 'Shopping' },
    { id: '2069043976695032', name: 'Social Issues' },
    { id: '10155868806390727', name: 'Sports' },
    { id: '416229831893110', name: 'Theater' },
    { id: '10155994923880727', name: 'TV & Movies' },
    { id: '1118260531654782', name: 'Visual Arts' },
  ];

  function ymd(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function addDays(d, n) {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() + n);
    return x;
  }

  /** Turns a date preset into concrete dates (in the phone's local time zone). */
  function eventDates(preset, from, to, now = new Date()) {
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    switch (preset) {
      case 'today': return { from: ymd(today), to: ymd(today) };
      case 'tomorrow': { const t = addDays(today, 1); return { from: ymd(t), to: ymd(t) }; }
      case 'next7': return { from: ymd(today), to: ymd(addDays(today, 6)) };
      case 'weekend': {
        const dow = today.getDay(); // 0 Sun .. 6 Sat
        if (dow === 0) return { from: ymd(today), to: ymd(today) };
        const start = dow === 5 || dow === 6 ? today : addDays(today, 5 - dow); // Friday
        const sunday = addDays(today, 7 - dow);
        return { from: ymd(start), to: ymd(sunday) };
      }
      case 'range':
        if (!from) return null;
        return { from, to: to && to >= from ? to : from };
      default: return null;
    }
  }

  function describeDates(p) {
    const d = eventDates(p.datePreset, p.from, p.to);
    if (!d) return 'Any date';
    const label = (EV_PRESETS.find((x) => x[0] === p.datePreset) || [])[1];
    const span = d.from === d.to ? d.from : `${d.from} to ${d.to}`;
    return p.datePreset === 'range' ? span : `${label} (${span})`;
  }

  // ---------------- Marketplace ----------------
  function marketplaceUrl(p) {
    const loc = String(p.location || '').trim();
    let path = '/marketplace' + (loc ? '/' + encodeURIComponent(loc) : '');
    const q = new URLSearchParams();
    if (p.query) {
      path += '/search';
      q.set('query', p.query);
      q.set('exact', p.exact ? 'true' : 'false');
    } else if (p.category) {
      path += '/' + encodeURIComponent(p.category);
    }
    if (p.minPrice !== '' && p.minPrice != null) q.set('minPrice', String(p.minPrice));
    if (p.maxPrice !== '' && p.maxPrice != null) q.set('maxPrice', String(p.maxPrice));
    if (p.daysSinceListed) q.set('daysSinceListed', String(p.daysSinceListed));
    if (p.sortBy && p.sortBy !== 'best_match') q.set('sortBy', p.sortBy);
    if (p.conditions && p.conditions.length) q.set('itemCondition', p.conditions.join(','));
    if (p.delivery) q.set('deliveryMethod', p.delivery);
    const qs = q.toString();
    return FB + path + (qs ? '?' + qs : '');
  }

  function parseMarketplaceUrl(href) {
    const u = new URL(href);
    const parts = u.pathname.split('/').filter(Boolean); // ['marketplace', loc?, 'search'|category?]
    if (parts[0] !== 'marketplace') return null;
    const reserved = new Set(['item', 'you', 'inbox', 'notifications', 'create', 'category', 'saved', 'profile']);
    const p = { location: '', query: '', category: '', minPrice: '', maxPrice: '', daysSinceListed: '', sortBy: '', conditions: [], delivery: '', exact: false };
    const catSlugs = new Set(MP_CATEGORIES.map((c) => c[0]).filter(Boolean));
    let rest = parts.slice(1);
    if (rest[0] && reserved.has(rest[0])) return null;
    if (rest[0] && rest[0] !== 'search' && !catSlugs.has(rest[0])) { p.location = decodeURIComponent(rest[0]); rest = rest.slice(1); }
    if (rest[0] && rest[0] !== 'search') p.category = rest[0];
    const g = (k) => u.searchParams.get(k) || '';
    p.query = g('query');
    p.minPrice = g('minPrice');
    p.maxPrice = g('maxPrice');
    p.daysSinceListed = g('daysSinceListed');
    p.sortBy = g('sortBy');
    p.conditions = g('itemCondition') ? g('itemCondition').split(',') : [];
    p.delivery = g('deliveryMethod');
    p.exact = g('exact') === 'true';
    return p;
  }

  function describeMarketplace(p) {
    const bits = [];
    bits.push(p.query ? `“${p.query}”` : ((MP_CATEGORIES.find((c) => c[0] === p.category) || [])[1] || 'Everything'));
    if (p.locationName || p.location) bits.push('in ' + (p.locationName || p.location));
    if (p.minPrice || p.maxPrice) bits.push(`$${p.minPrice || 0}–${p.maxPrice ? '$' + p.maxPrice : 'any'}`);
    if (p.daysSinceListed) bits.push(`listed ≤${p.daysSinceListed}d`);
    if (p.conditions && p.conditions.length) bits.push(p.conditions.map((c) => (MP_CONDITIONS.find((x) => x[0] === c) || [c, c])[1]).join('/'));
    if (p.delivery) bits.push((MP_DELIVERY.find((x) => x[0] === p.delivery) || [])[1]);
    if (p.sortBy && p.sortBy !== 'best_match') bits.push((MP_SORTS.find((x) => x[0] === p.sortBy) || [])[1]);
    return bits.filter(Boolean).join(' · ');
  }

  // ---------------- Events ----------------
  // Facebook's events search keeps its filters in ?filters=<base64 JSON>.
  // Each entry looks like  "filter_events_date_range:0": "{\"name\":\"filter_events_date\",\"args\":\"2026-12-19~2026-12-20\"}"
  // Keys confirmed from real Facebook links (2026-12-20):
  //   dates     "filter_events_date_range:0"  name filter_events_date      args "2026-12-20" or "2026-12-19~2026-12-20"
  //   city      "rp_events_location:0"        name filter_events_location  args "<numeric city id>"
  //   category  "filter_events_category:0"    name filter_events_category  args "<numeric category id>"
  // A key found in a real Facebook URL is always kept.
  function b64encode(s) { return btoa(unescape(encodeURIComponent(s))); }
  function b64decode(s) { return decodeURIComponent(escape(atob(s))); }

  function decodeFilters(str) {
    if (!str) return {};
    try {
      const outer = JSON.parse(b64decode(str));
      const out = {};
      for (const [k, v] of Object.entries(outer)) {
        try { out[k] = typeof v === 'string' ? JSON.parse(v) : v; } catch { out[k] = v; }
      }
      return out;
    } catch { return {}; }
  }

  function findFilter(f, word) {
    for (const [k, v] of Object.entries(f)) {
      const name = (v && v.name) || k;
      if (String(name).includes(word) || k.includes(word)) return [k, v];
    }
    return null;
  }

  /** p: { query, locationId, categoryId, categoryName, datePreset, from, to }. base: filters decoded from a real Facebook URL, whose key names are kept. */
  // With a city but no keywords or category, Facebook's city page lists every
  // event: /events/explore/<slug>/<city id>/[today/]. It has no date filter
  // beyond "today", so the wanted dates ride along as ?fbskin_dates=from~to
  // and the userscript's Phone view hides events outside them.
  function exploreUrl(p) {
    const d = eventDates(p.datePreset, p.from, p.to);
    const today = ymd(new Date());
    const slug = String(p.locationName || 'city').toLowerCase().normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'city';
    let url = FB + '/events/explore/' + slug + '/' + encodeURIComponent(p.locationId) + '/';
    if (d && d.from === today && d.to === today) url += 'today/';
    else if (d) url += '?fbskin_dates=' + d.from + '~' + d.to;
    return url;
  }

  function eventsUrl(p, base = {}) {
    if (p.locationId && !String(p.query || '').trim() && !p.categoryId && !p.categoryName) return exploreUrl(p);
    const f = { ...base };
    const set = (word, defKey, defName, args) => {
      const hit = findFilter(f, word);
      if (hit) delete f[hit[0]];
      if (args == null) return;
      const key = hit ? hit[0] : defKey;
      const name = hit && hit[1] && hit[1].name ? hit[1].name : defName;
      f[key] = { name, args: String(args) };
    };
    set('location', 'rp_events_location:0', 'filter_events_location', p.locationId || null);
    const d = eventDates(p.datePreset, p.from, p.to);
    set('date', 'filter_events_date_range:0', 'filter_events_date', d ? (d.from === d.to ? d.from : `${d.from}~${d.to}`) : null);
    set('category', 'filter_events_category:0', 'filter_events_category', p.categoryId || null);
    const q = new URLSearchParams();
    q.set('q', p.query || (!p.categoryId && p.categoryName) || 'events');
    const outer = {};
    for (const [k, v] of Object.entries(f)) outer[k] = typeof v === 'string' ? v : JSON.stringify(v);
    if (Object.keys(outer).length) q.set('filters', b64encode(JSON.stringify(outer)));
    return FB + '/events/search?' + q.toString();
  }

  function parseEventsUrl(href) {
    const u = new URL(href);
    const ex = u.pathname.match(/^\/events\/explore\/[^/]+\/(\d+)\/?([a-z_]*)/);
    if (ex) {
      const p = { query: '', locationId: ex[1], categoryId: '', datePreset: 'any', from: '', to: '', filters: {}, explore: true };
      const dates = String(u.searchParams.get('fbskin_dates') || '').match(/^(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})$/);
      if (dates) { p.datePreset = 'range'; p.from = dates[1]; p.to = dates[2]; }
      else if (ex[2] === 'today') { p.datePreset = 'today'; }
      return p;
    }
    if (!/^\/events\/search/.test(u.pathname)) return null;
    const filters = decodeFilters(u.searchParams.get('filters'));
    const p = { query: u.searchParams.get('q') || '', locationId: '', categoryId: '', datePreset: 'any', from: '', to: '', filters };
    const loc = findFilter(filters, 'location');
    if (loc && loc[1] && loc[1].args) p.locationId = String(loc[1].args);
    const cat = findFilter(filters, 'category');
    if (cat && cat[1] && cat[1].args) p.categoryId = String(cat[1].args);
    const date = findFilter(filters, 'date');
    if (date && date[1] && date[1].args) {
      const m = String(date[1].args).match(/(\d{4}-\d{2}-\d{2})(?:\D+(\d{4}-\d{2}-\d{2}))?/);
      if (m) { p.datePreset = 'range'; p.from = m[1]; p.to = m[2] || m[1]; }
    }
    if (p.query === 'events') p.query = '';
    return p;
  }

  function describeEvents(p) {
    const bits = [];
    bits.push(p.query ? `“${p.query}”` : (p.categoryName || 'All events'));
    if (p.query && p.categoryName) bits.push(p.categoryName);
    if (p.locationName) bits.push('in ' + p.locationName);
    bits.push(describeDates(p));
    return bits.join(' · ');
  }

  /** Adds the saved-search marker the userscript looks for. */
  function withSearchId(url, id) {
    const u = new URL(url);
    u.searchParams.set('fbskin', id);
    return u.toString();
  }

  function urlFor(search) {
    const url = search.kind === 'events' ? eventsUrl(search.params, search.params.baseFilters || {}) : marketplaceUrl(search.params);
    return withSearchId(url, search.id);
  }

  return {
    MP_SORTS, MP_CONDITIONS, MP_DAYS, MP_DELIVERY, MP_CATEGORIES, EV_PRESETS, EV_CATEGORY_WORDS, EV_KNOWN_CATEGORIES,
    ymd, eventDates, describeDates, marketplaceUrl, parseMarketplaceUrl, describeMarketplace,
    decodeFilters, eventsUrl, exploreUrl, parseEventsUrl, describeEvents, withSearchId, urlFor,
  };
})();
// ---- FBURLS END ----
