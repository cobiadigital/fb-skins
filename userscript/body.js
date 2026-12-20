    // =====================================================================
    // 1. Things that must happen before Facebook's own scripts run
    // =====================================================================

    const SS_ACTIVE = 'fbskins.active';

    // A saved search opened from the FB Skins app carries ?fbskin=<id>.
    // Remember it for this tab (while we stay on the same page) and tidy the URL.
    (function captureSavedSearch() {
        try {
            const u = new URL(location.href);
            const dates = u.searchParams.get('fbskin_dates');
            if (dates) sessionStorage.setItem('fbskins.dates', JSON.stringify({ dates, path: u.pathname }));
            const id = u.searchParams.get('fbskin');
            if (!id) return;
            u.searchParams.delete('fbskin');
            sessionStorage.setItem(SS_ACTIVE, JSON.stringify({ id, path: u.pathname }));
            history.replaceState(history.state, '', u.pathname + u.search + u.hash);
        } catch (e) { /* ignore */ }
    })();

    // ---- Keep Facebook from pushing you into its app ----------------------
    const APP_SCHEME = /^(fb|fbapi|fb-messenger|fbauth2|intent|itms-apps|itms-appss|itms-services):/i;
    const APP_STORE = /(apps\.apple\.com|itunes\.apple\.com|play\.google\.com|onelink\.me|app\.link)/i;
    const APP_TEXT = /^(open( in)?( the)? (facebook )?app|open facebook|get( the)? (facebook )?app|use( the)? (facebook )?app|continue in (the )?app|switch to (the )?app|install|download( the)? app)$/i;
    const STAY_TEXT = /^(not now|continue (in|on|with)( the)? (browser|web|mobile web|website|safari)|use (the )?(mobile )?(web|browser|website|site)|stay (on|in) (the )?(browser|web|website)|maybe later|no thanks)$/i;

    function removeSmartBanner(root) {
        (root.querySelectorAll ? root : document).querySelectorAll('meta[name="apple-itunes-app"], meta[name="google-play-app"], meta[property="al:ios:url"], meta[property="al:android:url"]').forEach((m) => m.remove());
    }
    // Safari reads the Smart App Banner tag while parsing, so drop it the moment it appears.
    const metaWatch = new MutationObserver((muts) => {
        for (const m of muts) for (const n of m.addedNodes) {
            if (n.nodeType === 1 && n.tagName === 'META' &&
                /apple-itunes-app|google-play-app|al:ios|al:android/.test((n.getAttribute('name') || '') + (n.getAttribute('property') || ''))) n.remove();
        }
    });
    metaWatch.observe(document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => { removeSmartBanner(document); metaWatch.disconnect(); });

    // Stop taps on links that would open the app or an app store.
    document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        const href = a.getAttribute('href') || '';
        if (APP_SCHEME.test(href) || APP_STORE.test(href)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            toast('Blocked a jump to the Facebook app');
        }
    }, true);

    function cleanTextOf(el) {
        return (el.textContent || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    }

    const appChecked = new WeakSet();
    // Hide "Open app" banners and say "Not now" to "Open in app?" prompts.
    function suppressAppPrompts() {
        const nodes = document.querySelectorAll('a, [role="button"], button');
        for (const el of nodes) {
            if (el.dataset.fbskinsApp || appChecked.has(el)) continue;
            appChecked.add(el);
            const txt = cleanTextOf(el);
            if (!txt || txt.length > 40) continue;
            const href = el.getAttribute('href') || '';
            if (STAY_TEXT.test(txt) && el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
                const dlg = el.closest('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
                if (/\bapp\b/i.test(cleanTextOf(dlg))) { el.dataset.fbskinsApp = '1'; el.click(); }
                continue;
            }
            if (APP_TEXT.test(txt) || APP_SCHEME.test(href) || APP_STORE.test(href)) {
                el.dataset.fbskinsApp = '1';
                const box = bannerBoxOf(el);
                (box || el).style.setProperty('display', 'none', 'important');
            }
        }
    }
    // The fixed/sticky strip around an "Open app" button, if it is banner-sized.
    function bannerBoxOf(el) {
        let cur = el;
        for (let i = 0; i < 8 && cur && cur !== document.body; i++) {
            const cs = getComputedStyle(cur);
            if (cs.position === 'fixed' || cs.position === 'sticky') {
                return cur.getBoundingClientRect().height < 220 ? cur : null;
            }
            cur = cur.parentElement;
        }
        return null;
    }

    // =====================================================================
    // 2. Settings and the Worker connection
    // =====================================================================

    const KEY_URL = 'workerUrl';
    const KEY_TOKEN = 'appToken';
    const KEY_ADS = 'adMode'; // 'hide' | 'mark' | 'off'
    const KEY_SAVED_CACHE = 'savedCache';

    const KEY_PHONE = 'phoneLayout'; // 'auto' | 'always' | 'off'
    const KEY_SOFT = 'softNav'; // 'on' | 'off'
    const KEY_PLACES_CACHE = 'placesCache';

    const settings = { url: '', token: '', adMode: 'hide', phone: 'auto', soft: 'on' };
    async function loadSettings() {
        settings.url = String(await GM.getValue(KEY_URL, '')).replace(/\/+$/, '');
        settings.token = String(await GM.getValue(KEY_TOKEN, ''));
        settings.adMode = String(await GM.getValue(KEY_ADS, 'hide'));
        settings.phone = String(await GM.getValue(KEY_PHONE, 'auto'));
        settings.soft = String(await GM.getValue(KEY_SOFT, 'on'));
    }
    const connected = () => Boolean(settings.url && settings.token);

    // GM.xmlHttpRequest runs outside the page, so Facebook's CSP can't block it.
    function request(method, path, body) {
        return new Promise((resolve) => {
            if (!connected()) { resolve({ status: 0, data: { error: 'Not set up' } }); return; }
            GM.xmlHttpRequest({
                method,
                url: settings.url + path,
                headers: { Authorization: 'Bearer ' + settings.token, 'Content-Type': 'application/json' },
                data: body ? JSON.stringify(body) : undefined,
                timeout: 15000,
                onload: (r) => {
                    let data = {};
                    try { data = JSON.parse(r.responseText); } catch (e) { /* ignore */ }
                    resolve({ status: r.status, data });
                },
                onerror: () => resolve({ status: 0, data: { error: 'Network error' } }),
                ontimeout: () => resolve({ status: 0, data: { error: 'Timed out' } }),
            });
        });
    }

    let savedSearches = [];
    async function loadSaved(force) {
        const cache = await GM.getValue(KEY_SAVED_CACHE, null);
        if (cache && !force && Date.now() - cache.at < 5 * 60 * 1000) { savedSearches = cache.list; return; }
        const r = await request('GET', '/api/searches');
        if (r.status === 200) {
            savedSearches = r.data.searches || [];
            await GM.setValue(KEY_SAVED_CACHE, { at: Date.now(), list: savedSearches });
        } else if (cache) savedSearches = cache.list;
    }

    // Saved cities and categories (Facebook ids) for the city/category pickers.
    let places = { ev_location: [], ev_category: [] };
    async function loadPlaces(force) {
        const cache = await GM.getValue(KEY_PLACES_CACHE, null);
        if (cache && !force && Date.now() - cache.at < 10 * 60 * 1000) { places = cache.data; return; }
        const r = await request('GET', '/api/places');
        if (r.status === 200) {
            places = r.data;
            await GM.setValue(KEY_PLACES_CACHE, { at: Date.now(), data: places });
        } else if (cache) places = cache.data;
    }
    function eventCategories() {
        const saved = places.ev_category || [];
        return [...saved, ...FBURLS.EV_KNOWN_CATEGORIES.filter((k) => !saved.some((c) => c.id === k.id))];
    }

    // =====================================================================
    // 3. Which page are we on, and does it match a saved search?
    // =====================================================================

    // This file is built twice (scripts/build-userscript.mjs): once as the Events
    // userscript and once as the Marketplace one. PART says which; pages that
    // belong to the other script count as 'other' here.
    function pageKind() {
        const k = rawPageKind();
        if (PART === 'events' && (k === 'marketplace' || k === 'mp-item')) return 'other';
        if (PART === 'marketplace' && k.startsWith('event')) return 'other';
        return k;
    }
    function rawPageKind() {
        const p = location.pathname;
        if (p.startsWith('/marketplace')) return /^\/marketplace\/item\//.test(p) ? 'mp-item' : 'marketplace';
        if (p.startsWith('/events/search') || /^\/events\/explore\/[^/]+\/\d+/.test(p)) return 'events';
        if (/^\/events\/\d{6,}/.test(p)) return 'event-item';
        if (p.startsWith('/events')) return 'events-other';
        return 'other';
    }

    function sameEvents(a, b) {
        const da = FBURLS.eventDates(a.datePreset, a.from, a.to) || {};
        const db = FBURLS.eventDates(b.datePreset, b.from, b.to) || {};
        return (a.locationId || '') === (b.locationId || '') && (a.categoryId || '') === (b.categoryId || '') &&
            (a.query || '').toLowerCase() === (b.query || '').toLowerCase() && da.from === db.from && da.to === db.to;
    }

    function activeSearch() {
        try {
            const a = JSON.parse(sessionStorage.getItem(SS_ACTIVE) || 'null');
            if (a && a.path === location.pathname) {
                const s = savedSearches.find((x) => x.id === a.id);
                if (s) return s;
                if (!savedSearches.length) return { id: a.id, name: 'Saved search', kind: '', params: {} };
            }
        } catch (e) { /* ignore */ }
        const kind = pageKind();
        if (kind === 'marketplace') {
            const cur = FBURLS.parseMarketplaceUrl(location.href);
            if (!cur) return null;
            const curUrl = FBURLS.marketplaceUrl(cur);
            return savedSearches.find((s) => s.kind === 'marketplace' && FBURLS.marketplaceUrl(s.params) === curUrl) || null;
        }
        if (kind === 'events') {
            const cur = FBURLS.parseEventsUrl(location.href);
            if (!cur) return null;
            return savedSearches.find((s) => s.kind === 'events' && sameEvents(s.params, cur)) || null;
        }
        return null;
    }

    // =====================================================================
    // 4. Ads: hide or mark sponsored tiles and posts
    // =====================================================================

    const ITEM_LINK = 'a[href*="/marketplace/item/"]';

    function looksSponsored(el) {
        const label = el.getAttribute('aria-label') || '';
        if (/^sponsored$/i.test(label)) return true;
        const href = el.getAttribute('href') || '';
        if (/\/ads\/(about|preferences)|ad_preferences|\/business\/help/.test(href)) return true;
        const t = cleanTextOf(el).replace(/[^A-Za-z]/g, '');
        return t === 'Sponsored';
    }

    // The grid tile (or feed post) that holds an element.
    function unitOf(el) {
        const article = el.closest('[role="article"], [data-pagelet^="FeedUnit"]');
        if (article) return article;
        let cur = el;
        for (let i = 0; i < 14 && cur && cur.parentElement && cur !== document.body; i++) {
            const parent = cur.parentElement;
            if (parent.children.length >= 3) {
                let siblingsWithItems = 0;
                for (const c of parent.children) if (c !== cur && c.querySelector(ITEM_LINK)) siblingsWithItems++;
                if (siblingsWithItems >= 2) return cur;
            }
            cur = parent;
        }
        return null;
    }

    // Right-hand "Sponsored" column on the desktop site.
    function railBlockOf(el) {
        const rail = el.closest('[role="complementary"]');
        if (!rail) return null;
        let cur = el;
        while (cur.parentElement && cur.parentElement !== rail) {
            if (cur.parentElement.children.length >= 2 && cur.getBoundingClientRect().height > 60) return cur;
            cur = cur.parentElement;
        }
        return cur;
    }

    function applyAd(unit) {
        if (unit.dataset.fbskinsAd) return;
        unit.dataset.fbskinsAd = '1';
        adCount++;
        if (settings.adMode === 'hide') {
            unit.style.setProperty('display', 'none', 'important');
        } else if (settings.adMode === 'mark') {
            unit.style.setProperty('opacity', '0.35', 'important');
            unit.style.setProperty('outline', '3px dashed #f59e0b', 'important');
            unit.style.setProperty('outline-offset', '-3px', 'important');
            if (getComputedStyle(unit).position === 'static') unit.style.position = 'relative';
            const tag = document.createElement('div');
            tag.textContent = 'AD';
            tag.style.cssText = 'position:absolute;top:6px;right:6px;z-index:5;background:#f59e0b;color:#111;font:700 12px/1 -apple-system,sans-serif;padding:4px 6px;border-radius:6px;pointer-events:none';
            unit.appendChild(tag);
        }
    }

    let adCount = 0;
    function scanAds() {
        if (settings.adMode === 'off') return;
        const kind = pageKind();
        if (kind === 'other' || kind === 'mp-item' || kind === 'event-item') return;
        const candidates = document.querySelectorAll('a[aria-label], span[aria-label], a[href*="/ads/"], a[href*="ad_preferences"], span:not([data-fbskins-checked]), a:not([data-fbskins-checked])');
        for (const el of candidates) {
            if (el.dataset.fbskinsChecked) continue;
            if ((el.textContent || '').length > 40) { el.dataset.fbskinsChecked = '1'; continue; }
            el.dataset.fbskinsChecked = '1';
            if (!looksSponsored(el)) continue;
            const unit = unitOf(el) || railBlockOf(el);
            if (unit) applyAd(unit);
        }
        // Marketplace tiles that link out of Marketplace (sponsored listings) inside the results grid.
        if (kind === 'marketplace') {
            const firstItem = document.querySelector(ITEM_LINK);
            const grid = firstItem && unitOf(firstItem) && unitOf(firstItem).parentElement;
            if (grid) {
                for (const tile of grid.children) {
                    if (tile.dataset.fbskinsAd || tile.dataset.fbskinsOk) continue;
                    if (tile.querySelector(ITEM_LINK)) { tile.dataset.fbskinsOk = '1'; continue; }
                    const out = tile.querySelector('a[href^="https://l.facebook.com/"], a[href*="/ads/"], a[target="_blank"]');
                    if (out) applyAd(tile);
                }
            }
        }
    }

    // =====================================================================
    // 5. NEW badges for saved searches
    // =====================================================================

    const reported = new Set();
    let newIds = new Set();
    let seenState = null; // last response from the Worker

    function itemIdOf(a) {
        const href = a.getAttribute('href') || '';
        let m = href.match(/\/marketplace\/item\/(\d+)/);
        if (m) return m[1];
        m = href.match(/\/events\/(\d{6,})/);
        return m ? m[1] : null;
    }

    function resultLinks() {
        const kind = pageKind();
        const sel = kind === 'marketplace' ? ITEM_LINK : kind === 'events' ? 'a[href*="/events/"]' : null;
        if (!sel) return [];
        const main = document.querySelector('[role="main"]') || document.body;
        return Array.from(main.querySelectorAll(sel)).filter((a) => itemIdOf(a) && !a.closest('[data-fbskins-ad]'));
    }

    function describeTile(a) {
        const tile = unitOf(a) || a;
        const lines = (tile.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 5);
        const kind = pageKind();
        if (kind === 'marketplace') {
            const price = lines.find((l) => /^[$€£]|free/i.test(l)) || '';
            const title = lines.find((l) => l !== price && !/^[$€£]/.test(l)) || '';
            const loc = lines.find((l) => l !== price && l !== title && /,/.test(l)) || '';
            return { title: title || (a.getAttribute('aria-label') || lines[0] || ''), extra: [price, loc].filter(Boolean).join(' · ') };
        }
        const title = lines.find((l) => l.length > 3 && !/^(going|interested|share|\d+ (going|interested))/i.test(l) && !/^(mon|tue|wed|thu|fri|sat|sun|today|tomorrow|happening)/i.test(l)) || lines[0] || '';
        const when = lines.find((l) => /^(mon|tue|wed|thu|fri|sat|sun|today|tomorrow|happening|\w{3} \d)/i.test(l)) || '';
        return { title, extra: when };
    }

    let reportTimer = null;
    function queueReport() {
        clearTimeout(reportTimer);
        reportTimer = setTimeout(reportSeen, 1200);
    }

    async function reportSeen() {
        const s = activeSearch();
        if (!s || !connected()) return;
        const items = [];
        for (const a of resultLinks()) {
            const id = itemIdOf(a);
            if (reported.has(s.id + ':' + id)) continue;
            reported.add(s.id + ':' + id);
            const d = describeTile(a);
            items.push({ id, title: d.title, extra: d.extra, url: 'https://www.facebook.com' + (pageKind() === 'marketplace' ? '/marketplace/item/' : '/events/') + id + '/' });
        }
        if (!items.length) { paintBadges(); return; }
        const r = await request('POST', '/api/seen', { searchId: s.id, items });
        if (r.status === 200) {
            seenState = r.data;
            newIds = new Set(r.data.newIds || []);
            paintBadges();
            updateFab();
            renderPhone();
        }
    }

    function paintBadges() {
        for (const a of resultLinks()) {
            const id = itemIdOf(a);
            if (!newIds.has(id) || a.querySelector('.fbskins-new')) continue;
            if (getComputedStyle(a).position === 'static') a.style.position = 'relative';
            const b = document.createElement('span');
            b.className = 'fbskins-new';
            b.textContent = 'NEW';
            b.style.cssText = 'position:absolute;top:6px;left:6px;z-index:5;background:#22c55e;color:#04210f;font:800 12px/1 -apple-system,sans-serif;padding:4px 7px;border-radius:6px;box-shadow:0 1px 4px #0006;pointer-events:none';
            a.appendChild(b);
        }
    }

    // =====================================================================
    // 6. The floating panel (Shadow DOM so Facebook's CSS can't touch it)
    // =====================================================================

    let host, root, fab, sheet;
    const CSS = `
        :host { all: initial; }
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .fab { position: fixed; right: 14px; bottom: calc(env(safe-area-inset-bottom) + 18px); z-index: 2147483646; width: 58px; height: 58px; border-radius: 50%;
               background: #1668d8; color: #fff; border: 0; font: 800 15px/1 inherit; box-shadow: 0 4px 16px #0007; cursor: pointer; }
        .fab .n { position: absolute; top: -4px; right: -4px; background: #22c55e; color: #04210f; border-radius: 999px; padding: 3px 7px; font-size: 12px; }
        .sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 2147483647; max-height: 86vh; overflow: auto; background: #10161f; color: #e8eef7;
                 border-radius: 18px 18px 0 0; padding: 14px 16px calc(env(safe-area-inset-bottom) + 20px); box-shadow: 0 -6px 30px #0009; font-size: 16px; line-height: 1.4; }
        .sheet[hidden] { display: none; }
        h2 { font-size: 18px; margin: 4px 0 8px; display: flex; justify-content: space-between; align-items: center; }
        h3 { font-size: 14px; text-transform: uppercase; letter-spacing: .04em; color: #94a3b8; margin: 16px 0 6px; }
        label { display: block; font-size: 13px; color: #94a3b8; margin: 10px 0 4px; font-weight: 600; }
        input, select { width: 100%; font-size: 16px; padding: 11px; border-radius: 11px; border: 1px solid #2c3a50; background: #1b2433; color: #e8eef7; min-height: 44px; }
        .row { display: flex; gap: 8px; } .row > * { flex: 1; min-width: 0; }
        .chips { display: flex; flex-wrap: wrap; gap: 7px; }
        .chip { padding: 9px 13px; border-radius: 999px; border: 1px solid #2c3a50; background: #1b2433; color: #e8eef7; font-size: 15px; cursor: pointer; }
        .chip[aria-pressed="true"] { background: #4da3ff; color: #06203d; border-color: #4da3ff; }
        .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
        button.b { flex: 1; padding: 12px; border-radius: 11px; border: 1px solid #2c3a50; background: #1b2433; color: #e8eef7; font-size: 15px; font-weight: 600; cursor: pointer; }
        button.b.p { background: #4da3ff; color: #06203d; border-color: #4da3ff; }
        .x { background: none; border: 0; color: #94a3b8; font-size: 26px; cursor: pointer; padding: 0 6px; }
        .muted { color: #94a3b8; font-size: 14px; margin: 6px 0; }
        .saved { display: block; padding: 10px 12px; border: 1px solid #2c3a50; border-radius: 11px; margin: 6px 0; color: #e8eef7; text-decoration: none; background: #1b2433; }
        .pill { background: #22c55e; color: #04210f; border-radius: 999px; padding: 1px 7px; font-size: 12px; font-weight: 800; margin-left: 6px; }
        .toast { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(env(safe-area-inset-bottom) + 90px); z-index: 2147483647; background: #000d; color: #fff;
                 padding: 10px 14px; border-radius: 11px; font-size: 14px; max-width: 90vw; }
        .phone { position: fixed; top: 0; left: 0; z-index: 2147483645; background: #f0f2f5; color: #111827; display: flex; flex-direction: column; font-size: 16px; line-height: 1.35; }
        .phead { padding: calc(env(safe-area-inset-top) + 10px) 14px 10px; background: #fff; border-bottom: 1px solid #dde1e7; }
        .ptitle { font-size: 22px; font-weight: 800; display: flex; align-items: center; gap: 6px; }
        .ptitle .count { font-weight: 600; color: #65676b; font-size: 16px; }
        .psum { color: #65676b; font-size: 14px; margin-top: 2px; }
        .phone .btns { margin-top: 10px; }
        .list { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 10px 10px calc(env(safe-area-inset-bottom) + 20px); }
        .card { display: flex; gap: 12px; background: #fff; border-radius: 14px; padding: 10px; margin-bottom: 10px; color: inherit; text-decoration: none; box-shadow: 0 1px 2px #0001; }
        .card img, .card .noimg { width: 92px; height: 92px; border-radius: 10px; object-fit: cover; flex: none; background: #e4e6eb; }
        .card .info { min-width: 0; }
        .card .date { color: #d93025; font-weight: 700; font-size: 13px; text-transform: uppercase; letter-spacing: .02em; }
        .card .title { font-weight: 700; font-size: 17px; margin: 2px 0; }
        .card .place, .card .social { color: #65676b; font-size: 14px; }
        .newtag { display: inline-block; background: #22c55e; color: #04210f; font-weight: 800; font-size: 11px; padding: 2px 6px; border-radius: 6px; margin-bottom: 3px; }
        .phone .empty { padding: 30px 10px; text-align: center; }
        .phone button.b { background: #e4e6eb; color: #111827; border-color: #e4e6eb; }
        .phone button.b.p { background: #1668d8; color: #fff; border-color: #1668d8; }
        .more { width: 100%; }
        @media (prefers-color-scheme: dark) {
            .phone { background: #18191a; color: #e4e6eb; }
            .phead, .card { background: #242526; border-color: #3a3b3c; }
            .psum, .ptitle .count, .card .place, .card .social { color: #b0b3b8; }
            .card .date { color: #ff6b5e; }
            .phone button.b { background: #3a3b3c; color: #e4e6eb; border-color: #3a3b3c; }
        }
        pre { white-space: pre-wrap; word-break: break-all; font-size: 12px; background: #1b2433; padding: 8px; border-radius: 8px; }
        @media (prefers-color-scheme: light) {
            .sheet { background: #f7f8fb; color: #111827; }
            input, select, .chip, button.b, .saved, pre { background: #fff; color: #111827; border-color: #d8dee8; }
        }
    `;

    function el(tag, attrs, ...kids) {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            if (v == null || v === false) continue;
            if (k === 'text') e.textContent = v;
            else if (k === 'value') e.value = v;
            else if (k === 'checked') e.checked = !!v;
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
            else e.setAttribute(k, v === true ? '' : v);
        }
        for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
        return e;
    }
    const opt = ([v, label], cur) => el('option', { value: v, selected: String(cur == null ? '' : cur) === v }, label);
    const chips = (list, isOn, onTap) => el('div', { class: 'chips' }, list.map(([v, l]) =>
        el('button', { class: 'chip', type: 'button', 'aria-pressed': isOn(v) ? 'true' : 'false', onclick: () => onTap(v) }, l)));

    function toast(msg) {
        if (!root) { console.log('[FB Skins]', msg); return; }
        const t = el('div', { class: 'toast', text: msg });
        root.appendChild(t);
        setTimeout(() => t.remove(), 2600);
    }

    function mountUi() {
        if (host && document.documentElement.contains(host)) return;
        host = document.createElement('div');
        host.id = 'fbskins-host';
        root = host.attachShadow({ mode: 'open' });
        root.appendChild(el('style', { text: CSS }));
        fab = el('button', { class: 'fab', 'aria-label': 'FB Skins', onclick: toggleSheet }, 'FB+');
        sheet = el('div', { class: 'sheet', hidden: true, role: 'dialog', 'aria-label': 'FB Skins' });
        root.append(fab, sheet);
        (document.body || document.documentElement).appendChild(host);
        updateFab();
    }

    function updateFab() {
        if (!fab) return;
        const kind = pageKind();
        fab.style.display = kind === 'other' || kind === 'mp-item' || kind === 'event-item' || phoneEl ? 'none' : '';
        fab.querySelectorAll('.n').forEach((n) => n.remove());
        if (newIds.size) fab.appendChild(el('span', { class: 'n', text: String(newIds.size) }));
    }

    function toggleSheet() {
        if (sheet.hidden) openSheet(); else sheet.hidden = true;
    }

    // Open the filter sheet, then refresh saved cities and categories from the
    // app in the background so ones saved elsewhere (or just now) show up.
    function openSheet() {
        renderSheet();
        sheet.hidden = false;
        if (!connected()) return;
        const before = JSON.stringify(places);
        loadPlaces(true).then(() => {
            if (!sheet.hidden && JSON.stringify(places) !== before && sheet.querySelector('select')) renderSheet();
        });
    }

    // Move to another Facebook page. For Events pages, first try Facebook's own
    // in-page navigation (like its desktop filters do): push the URL and tell
    // Facebook's router. If the results don't change within a few seconds, load
    // the page the normal way.
    function eventIdsNow() {
        return eventCards().map((c) => c.id).join(',');
    }
    function go(url) {
        let target;
        try { target = new URL(url, location.href); } catch (e) { location.href = url; return; }
        const softOk = settings.soft !== 'off' && target.origin === location.origin &&
            /^\/events\/(search|explore)\b/.test(target.pathname) && pageKind() === 'events';
        if (!softOk) { location.href = target.href; return; }
        const beforeIds = eventIdsNow();
        const cleanTitle = () => document.title.replace(/^\(\d+\)\s*/, '');
        const beforeTitle = cleanTitle();
        const dates = target.searchParams.get('fbskin_dates');
        try {
            if (dates) sessionStorage.setItem('fbskins.dates', JSON.stringify({ dates, path: target.pathname }));
            history.pushState(history.state, '', target.pathname + target.search + target.hash);
            window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
        } catch (e) { location.href = target.href; return; }
        if (sheet) sheet.hidden = true;
        onChange();
        const started = Date.now();
        const check = () => {
            const ids = eventIdsNow();
            if ((ids && ids !== beforeIds) || cleanTitle() !== beforeTitle) { renderPhone(); return; }
            if (Date.now() - started > 4000) { location.href = target.href; return; }
            setTimeout(check, 400);
        };
        setTimeout(check, 600);
    }

    async function saveSearchFromPage(kind, params, suggested) {
        if (!connected()) { renderSettings(); return; }
        const name = prompt('Name this search', suggested.slice(0, 80));
        if (!name) return;
        const r = await request('POST', '/api/searches', { kind, name, params });
        if (r.status === 201) {
            sessionStorage.setItem(SS_ACTIVE, JSON.stringify({ id: r.data.search.id, path: location.pathname }));
            await loadSaved(true);
            reported.clear();
            queueReport();
            toast('Saved. Items here are now tracked.');
            renderSheet();
        } else toast(r.data.error || 'Could not save');
    }

    async function savePlace(kind, id, suggested) {
        if (!connected()) { renderSettings(); return; }
        const name = prompt('Name', suggested);
        if (!name) return;
        const r = await request('POST', '/api/places', { kind, id, name });
        toast(r.status === 201 ? 'Saved' : (r.data.error || 'Could not save'));
        if (r.status === 201) {
            await loadPlaces(true);
            if (!sheet.hidden) renderSheet();
            if (phoneEl) renderPhone();
        }
    }

    // The name Facebook shows for an active filter, from its "Clear filter <Kind>: <name>" button.
    function pageFilterName(kind) {
        const prefix = 'Clear filter ' + kind + ': ';
        for (const b of document.querySelectorAll('[aria-label^="Clear filter "]')) {
            const label = b.getAttribute('aria-label') || '';
            if (label.startsWith(prefix)) return label.slice(prefix.length).trim();
        }
        return '';
    }

    // Any city or category picked with Facebook's own filters is remembered in the
    // app automatically, under the name Facebook shows, so nothing needs saving by hand.
    const remembered = new Set();
    async function rememberPageFilters() {
        if (!connected() || pageKind() !== 'events') return;
        const p = FBURLS.parseEventsUrl(location.href);
        if (!p) return;
        const wanted = [];
        const city = p.locationId && (pageFilterName('Location') || (p.explore && ((document.title.match(/Events in (.+?) \| Facebook/) || [])[1] || '').trim()));
        if (city) wanted.push(['ev_location', p.locationId, city]);
        const cat = p.categoryId && pageFilterName('Category');
        if (cat) wanted.push(['ev_category', p.categoryId, cat]);
        let changed = false;
        for (const [kind, id, name] of wanted) {
            const key = kind + ':' + id + ':' + name;
            if (remembered.has(key)) continue;
            remembered.add(key);
            if ((places[kind] || []).some((c) => c.id === id && c.name === name)) continue;
            const r = await request('POST', '/api/places', { kind, id, name });
            if (r.status === 201) changed = true;
        }
        if (changed) {
            await loadPlaces(true);
            if (sheet && !sheet.hidden && sheet.querySelector('select')) renderSheet();
            if (phoneEl) renderPhone();
        }
    }

    // Leave Phone view and put the cursor in Facebook's own Location box,
    // which searches any city.
    function pickCityOnFacebook() {
        hidePhoneHere();
        if (sheet) sheet.hidden = true;
        renderPhone();
        const box = document.querySelector('input[aria-label="Location"]');
        if (box) { box.scrollIntoView({ block: 'center' }); box.focus(); }
        toast(box ? 'Type a city in Facebook’s Location box' : 'Use Facebook’s Location filter on this page');
    }

    function header(title) {
        return el('h2', {}, title, el('span', {},
            el('button', { class: 'x', 'aria-label': 'Settings', onclick: renderSettings }, '⚙︎'),
            el('button', { class: 'x', 'aria-label': 'Close', onclick: () => { sheet.hidden = true; } }, '×')));
    }

    function statusLine() {
        const s = activeSearch();
        if (!s) return el('p', { class: 'muted', text: connected() ? 'Not a saved search. Save it to track new items.' : 'Tap ⚙︎ to connect your FB Skins app.' });
        const n = newIds.size;
        return el('p', { class: 'muted' }, 'Saved search: ', el('b', { text: s.name }),
            seenState ? (seenState.firstVisit ? ' · first check, everything here is the baseline' : ` · ${n} new since last check`) : '');
    }

    function savedList(kind) {
        const list = savedSearches.filter((s) => s.kind === kind);
        if (!list.length) return null;
        return [el('h3', { text: 'Saved searches' }), list.map((s) =>
            el('a', { class: 'saved', href: FBURLS.urlFor(s) }, s.name, s.newCount ? el('span', { class: 'pill', text: s.newCount + ' new' }) : null))];
    }

    function adLine() {
        return el('p', { class: 'muted', text: settings.adMode === 'off' ? 'Ad filtering is off.' : `${adCount} ad${adCount === 1 ? '' : 's'} ${settings.adMode === 'hide' ? 'hidden' : 'marked'} on this page.` });
    }

    function desktopHint() {
        if (location.hostname !== 'm.facebook.com') return null;
        return el('p', { class: 'muted', text: 'Tip: for the full desktop filters, turn on Request Desktop Website for facebook.com (aA menu in Safari).' });
    }

    // Facebook's phone site (m.facebook.com) has no Events search, and some desktop links 404 there.
    // When that happens, explain the fix instead of leaving a dead "link may be broken" page.
    let deadEndShown = false;
    function isDeadEnd() {
        if (location.hostname !== 'm.facebook.com') return false;
        const mine = PART === 'events' ? /^\/(events|search)/ : /^\/marketplace/;
        if (!mine.test(location.pathname)) return false;
        const t = document.body ? document.body.innerText : '';
        return /link you followed may be broken|page may have been removed|page isn.t available|content isn.t available/i.test(t);
    }
    function checkDeadEnd() {
        if (deadEndShown || !sheet || !isDeadEnd()) return;
        deadEndShown = true;
        const desktopUrl = 'https://www.facebook.com' + location.pathname + location.search;
        sheet.replaceChildren(el('div', {},
            el('h2', {}, 'This search needs the desktop site', el('button', { class: 'x', onclick: () => { sheet.hidden = true; } }, '×')),
            el('p', { text: 'Facebook sent this link to its phone site, which has no Events search (and limited Marketplace filters), so it shows "link may be broken".' }),
            el('p', { text: 'Fix it once: in Safari tap aA (left of the address) › Request Desktop Website. Safari remembers it for facebook.com. Then tap Retry.' }),
            el('div', { class: 'btns' },
                el('button', { class: 'b p', onclick: () => { location.href = desktopUrl; } }, 'Retry'),
                el('button', { class: 'b', onclick: () => { navigator.clipboard.writeText(desktopUrl).then(() => toast('Link copied')); } }, 'Copy link'))));
        sheet.hidden = false;
        if (fab) fab.style.display = '';
    }

    function renderSheet() {
        const kind = pageKind();
        sheet.replaceChildren(kind === 'events' ? eventsPanel() : kind === 'events-other' ? eventsOtherPanel() : marketplacePanel());
    }

    function marketplacePanel() {
        const p = FBURLS.parseMarketplaceUrl(location.href) || { conditions: [] };
        const draw = () => sheet.replaceChildren(body());
        const upd = (k) => (e) => { p[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; };
        const body = () => el('div', {},
            header('Marketplace'),
            statusLine(), adLine(), desktopHint(),
            el('label', { text: 'Search for' }),
            el('input', { type: 'text', value: p.query || '', oninput: upd('query'), enterkeyhint: 'search' }),
            el('div', { class: 'row' },
                el('div', {}, el('label', { text: 'Min $' }), el('input', { type: 'number', inputmode: 'numeric', value: p.minPrice || '', oninput: upd('minPrice') })),
                el('div', {}, el('label', { text: 'Max $' }), el('input', { type: 'number', inputmode: 'numeric', value: p.maxPrice || '', oninput: upd('maxPrice') }))),
            el('label', { text: 'Listed' }),
            chips(FBURLS.MP_DAYS, (v) => String(p.daysSinceListed || '') === v, (v) => { p.daysSinceListed = v; draw(); }),
            el('label', { text: 'Condition' }),
            chips(FBURLS.MP_CONDITIONS, (v) => (p.conditions || []).includes(v), (v) => {
                p.conditions = (p.conditions || []).includes(v) ? p.conditions.filter((x) => x !== v) : [...(p.conditions || []), v]; draw();
            }),
            el('label', { text: 'Delivery' }),
            chips(FBURLS.MP_DELIVERY, (v) => (p.delivery || '') === v, (v) => { p.delivery = v; draw(); }),
            el('label', { text: 'Sort' }),
            el('select', { onchange: upd('sortBy') }, FBURLS.MP_SORTS.map((s) => opt(s, p.sortBy || 'best_match'))),
            el('div', { class: 'btns' },
                el('button', { class: 'b p', onclick: () => go(FBURLS.marketplaceUrl(p)) }, 'Apply'),
                el('button', { class: 'b', onclick: () => saveSearchFromPage('marketplace', p, FBURLS.describeMarketplace(p)) }, 'Save search')),
            p.location && /^\d+$/.test(p.location)
                ? el('div', { class: 'btns' }, el('button', { class: 'b', onclick: () => savePlace('mp_location', p.location, 'My area') }, 'Save this location'))
                : null,
            savedList('marketplace'));
        return body();
    }

    function eventsPanel() {
        const cur = FBURLS.parseEventsUrl(location.href) || { filters: {} };
        const p = { ...cur };
        if (!p.datePreset) p.datePreset = 'any';
        if (cur.explore && !cur.from) { const w = wantedDates(); if (w) Object.assign(p, { datePreset: 'range', from: w.from, to: w.to }); }
        const cityName = () => ((places.ev_location || []).find((c) => c.id === p.locationId) || {}).name || '';
        const draw = () => sheet.replaceChildren(body());
        const apply = () => go(FBURLS.eventsUrl({ ...p, locationName: cityName() }, cur.filters));
        const body = () => {
            const d = FBURLS.eventDates(p.datePreset, p.from, p.to);
            return el('div', {},
                header('Events'),
                statusLine(), adLine(), desktopHint(),
                el('label', { text: 'When' }),
                chips(FBURLS.EV_PRESETS, (v) => p.datePreset === v, (v) => { p.datePreset = v; if (v !== 'range') apply(); else draw(); }),
                p.datePreset === 'range' ? el('div', { class: 'row' },
                    el('div', {}, el('label', { text: 'From' }), el('input', { type: 'date', value: p.from || '', onchange: (e) => { p.from = e.target.value; if (!p.to || p.to < p.from) p.to = p.from; draw(); } })),
                    el('div', {}, el('label', { text: 'To' }), el('input', { type: 'date', value: p.to || '', min: p.from || '', onchange: (e) => { p.to = e.target.value; draw(); } }))) : null,
                el('p', { class: 'muted', text: d ? (d.from === d.to ? d.from : `${d.from} to ${d.to}`) : 'Any date' }),
                el('label', { text: 'City' }),
                el('select', { onchange: (e) => { p.locationId = e.target.value; } },
                    el('option', { value: '' }, 'Any city'),
                    p.locationId && !(places.ev_location || []).some((c) => c.id === p.locationId)
                        ? el('option', { value: p.locationId, selected: true }, 'This page’s city') : null,
                    (places.ev_location || []).map((c) => el('option', { value: c.id, selected: c.id === p.locationId }, c.name))),
                el('label', { text: 'Category' }),
                el('select', { onchange: (e) => { p.categoryId = e.target.value; } },
                    el('option', { value: '' }, 'Any category'),
                    p.categoryId && !eventCategories().some((c) => c.id === p.categoryId)
                        ? el('option', { value: p.categoryId, selected: true }, 'This page’s category') : null,
                    eventCategories().map((c) => el('option', { value: c.id, selected: c.id === p.categoryId }, c.name))),
                el('label', { text: 'Keywords' }),
                el('input', { type: 'text', value: p.query || '', oninput: (e) => { p.query = e.target.value; }, enterkeyhint: 'search' }),
                el('div', { class: 'btns' },
                    el('button', { class: 'b p', onclick: apply }, 'Apply'),
                    el('button', { class: 'b', onclick: () => saveSearchFromPage('events', { ...p, explore: undefined, filters: undefined, baseFilters: cur.filters, locationName: cityName(), categoryName: '' }, 'Events ' + FBURLS.describeDates(p)) }, 'Save search')),
                el('div', { class: 'btns' },
                    p.locationId ? el('button', { class: 'b', onclick: () => savePlace('ev_location', p.locationId, pageFilterName('Location') || 'City') }, 'Save city') : null,
                    p.categoryId ? el('button', { class: 'b', onclick: () => savePlace('ev_category', p.categoryId, pageFilterName('Category') || 'Category') }, 'Save category') : null),
                el('div', { class: 'btns' }, el('button', { class: 'b', onclick: pickCityOnFacebook }, 'Other city…')),
                el('p', { class: 'muted', text: 'Any city you pick in Facebook’s Location box is added to this list automatically.' }),
                savedList('events'),
                phoneButton(),
                el('details', {}, el('summary', { class: 'muted', text: 'Filter details' }), el('pre', { text: JSON.stringify(cur.filters, null, 1) })));
        };
        return body();
    }

    function phoneButton() {
        if (phoneEl || settings.phone === 'off') return null;
        return el('div', { class: 'btns' }, el('button', { class: 'b', onclick: showPhoneView }, 'Phone view'));
    }

    function eventsOtherPanel() {
        let q = '';
        return el('div', {},
            header('Events'),
            adLine(), desktopHint(), phoneButton(),
            el('p', { class: 'muted', text: 'The date and category tools work on Events search. Start one here:' }),
            el('label', { text: 'Search events for' }),
            el('input', { type: 'text', oninput: (e) => { q = e.target.value; } }),
            el('div', { class: 'btns' }, el('button', { class: 'b p', onclick: () => go(FBURLS.eventsUrl({ query: q, datePreset: 'any' })) }, 'Search')),
            savedList('events'));
    }

    function renderSettings() {
        sheet.hidden = false;
        const url = el('input', { type: 'url', value: settings.url, placeholder: 'https://fb-skins.<you>.workers.dev' });
        const tok = el('input', { type: 'password', value: settings.token, autocomplete: 'off', placeholder: 'APP_TOKEN' });
        const ads = el('select', {}, [['hide', 'Hide ads'], ['mark', 'Mark ads (dimmed, AD tag)'], ['off', 'Leave ads alone']].map((o) => opt(o, settings.adMode)));
        const soft = el('select', {}, [['on', 'Update results in place (faster)'], ['off', 'Reload the page']].map((o) => opt(o, settings.soft)));
        const phone = el('select', {}, [['auto', 'Phone view on Events pages (on phones)'], ['always', 'Always use Phone view on Events pages'], ['off', 'Always show Facebook’s page']].map((o) => opt(o, settings.phone)));
        sheet.replaceChildren(el('div', {},
            el('h2', {}, 'FB Skins settings', el('button', { class: 'x', onclick: () => { sheet.hidden = true; } }, '×')),
            el('label', { text: 'Your FB Skins address' }), url,
            el('label', { text: 'App token' }), tok,
            el('label', { text: 'Ads' }), ads,
            el('label', { text: 'Layout' }), phone,
            el('label', { text: 'When filters change' }), soft,
            el('div', { class: 'btns' },
                el('button', { class: 'b p', onclick: async () => {
                    await GM.setValue(KEY_URL, url.value.trim().replace(/\/+$/, ''));
                    await GM.setValue(KEY_TOKEN, tok.value.trim());
                    await GM.setValue(KEY_ADS, ads.value);
                    await GM.setValue(KEY_PHONE, phone.value);
                    await GM.setValue(KEY_SOFT, soft.value);
                    await loadSettings();
                    const r = await request('GET', '/api/searches');
                    toast(r.status === 200 ? 'Connected' : (r.data.error || 'Could not connect'));
                    if (r.status === 200) { await loadSaved(true); await loadPlaces(true); queueReport(); }
                    renderSheet();
                    renderPhone();
                } }, 'Save'),
                el('button', { class: 'b', onclick: renderSheet }, 'Back')),
            el('p', { class: 'muted', text: 'FB Skins userscript v' + VERSION }),
            el('p', { class: 'muted', text: 'Layout check: ' + layoutInfo() })));
    }

    // =====================================================================
    // 6b. Phone view for Events search in Safari's desktop mode
    //
    // Facebook's phone site has no Events search, and the desktop site is tiny
    // on a phone. Instead of fighting Facebook's CSS, read the event cards out of
    // its results and show them in our own phone-sized list. The Facebook page
    // keeps running underneath, so scrolling it still loads more results.
    // =====================================================================

    let phoneEl = null;
    // "Facebook page" hides Phone view for this page only; the next search or
    // city page gets Phone view again.
    const pageKey = () => location.pathname + location.search;
    function phoneHiddenHere() {
        try { return sessionStorage.getItem('fbskins.phoneHidden') === pageKey(); } catch (e) { return false; }
    }
    let phoneHidden = phoneHiddenHere();
    function hidePhoneHere() {
        phoneHidden = true;
        phoneForced = false;
        try { sessionStorage.setItem('fbskins.phoneHidden', pageKey()); sessionStorage.removeItem('fbskins.phoneForced'); } catch (e) { /* ignore */ }
    }

    // How much the page is shrunk to fit the screen. Safari's "Request Desktop
    // Website" lays the page out ~980px wide but can report visualViewport.scale
    // as 1, so on a touch phone we also compare against the physical screen width.
    function shrinkFactor() {
        const layout = document.documentElement.clientWidth || window.innerWidth;
        if (!(layout > 0)) return 1;
        const vv = window.visualViewport;
        let z = vv && vv.width > 0 ? layout / (vv.width * vv.scale) : 1;
        const sw = phoneScreenWidth();
        if (sw) z = Math.max(z, layout / sw);
        return z;
    }
    // The screen width in CSS px when this is a touch phone, else 0.
    function phoneScreenWidth() {
        const touch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
        const sw = screen.width, sh = screen.height;
        if (!touch || !(sw > 0) || !(sh > 0)) return 0;
        const landscape = window.matchMedia && window.matchMedia('(orientation: landscape)').matches;
        const w = landscape ? Math.max(sw, sh) : Math.min(sw, sh);
        return w < 700 ? w : 0;
    }
    function layoutInfo() {
        const vv = window.visualViewport;
        const r = (n) => Math.round(n * 100) / 100;
        return 'page ' + document.documentElement.clientWidth + '/' + window.innerWidth +
            ', view ' + (vv ? r(vv.width) + '×' + r(vv.scale) : 'none') +
            ', screen ' + screen.width + 'x' + screen.height +
            ', touch ' + (navigator.maxTouchPoints || 0) +
            ', zoom ' + r(shrinkFactor());
    }
    function phoneZoom() {
        if (settings.phone === 'always') return Math.max(1, Math.min(shrinkFactor(), 4));
        const z = shrinkFactor();
        return z > 1.4 ? Math.min(z, 4) : 1;
    }
    let phoneForced = false;
    try { phoneForced = sessionStorage.getItem('fbskins.phoneForced') === '1'; } catch (e) { /* storage blocked */ }
    function isEventsList() {
        const k = pageKind();
        return k === 'events' || k === 'events-other';
    }
    function phoneViewWanted() {
        return settings.phone !== 'off' && isEventsList() && (settings.phone === 'always' || phoneZoom() > 1 || phoneScreenWidth() > 0 || phoneForced);
    }
    function showPhoneView() {
        phoneHidden = false;
        phoneForced = true;
        try { sessionStorage.removeItem('fbskins.phoneHidden'); sessionStorage.setItem('fbskins.phoneForced', '1'); } catch (e) { /* ignore */ }
        if (sheet) sheet.hidden = true;
        renderPhone();
    }

    function applyZoom() {
        if (!host) return;
        const z = phoneZoom();
        host.style.zoom = z > 1 ? String(z) : '';
        if (phoneEl) {
            phoneEl.style.width = (document.documentElement.clientWidth / z) + 'px';
            phoneEl.style.height = (window.innerHeight / z) + 'px';
        }
    }

    const DATE_LINE = /^(happening now|today|tomorrow|this |next |(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d)/i;
    const SOCIAL_LINE = /\b(interested|going|invited you|attended|went)\b/i;
    const BUTTON_LINE = /^(interested|going|share|more|see more|see all|invite|maybe|not going|join|follow)$/i;

    // The smallest box around an event link that holds only that one event.
    function eventUnitOf(a, id) {
        let unit = a;
        for (let i = 0; i < 8 && unit.parentElement; i++) {
            const parent = unit.parentElement;
            if (parent.matches('[role="main"], [role="feed"], [role="list"], body')) break;
            const ids = new Set(Array.from(parent.querySelectorAll('a[href*="/events/"]')).map(itemIdOf).filter(Boolean));
            if (ids.size > 1 || (ids.size === 1 && !ids.has(id))) break;
            unit = parent;
        }
        return unit;
    }

    function textLines(unit) {
        let lines = Array.from(unit.querySelectorAll('span'))
            .filter((sp) => !sp.querySelector('span') && cleanTextOf(sp))
            .map((sp) => cleanTextOf(sp));
        if (lines.length < 2) lines = (unit.innerText || '').split('\n').map((t) => t.trim()).filter(Boolean);
        return lines.filter((t, i, arr) => arr.indexOf(t) === i && t.length < 200);
    }

    // The dates a city page (no keyword) was opened for, if any.
    function wantedDates() {
        const p = FBURLS.parseEventsUrl(location.href);
        if (!p || !p.explore) return null;
        if (p.from) return { from: p.from, to: p.to };
        try {
            const s = JSON.parse(sessionStorage.getItem('fbskins.dates') || 'null');
            const m = s && s.path === location.pathname && String(s.dates).match(/^(\d{4}-\d{2}-\d{2})~(\d{4}-\d{2}-\d{2})$/);
            if (m) return { from: m[1], to: m[2] };
        } catch (e) { /* ignore */ }
        return null;
    }

    const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    // Turn a card's date line ("Sat, Dec 19 at 8 PM", "Tomorrow at 7 PM",
    // "Happening now") into YYYY-MM-DD, or '' when it can't tell.
    function cardDay(text, now = new Date()) {
        const t = String(text || '').toLowerCase();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const shift = (n) => FBURLS.ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() + n));
        if (/^(happening now|today|tonight)/.test(t)) return shift(0);
        if (/^tomorrow/.test(t)) return shift(1);
        const m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/);
        if (m) {
            const month = MONTHS.indexOf(m[1]);
            let year = m[3] ? Number(m[3]) : today.getFullYear();
            let d = new Date(year, month, Number(m[2]));
            if (!m[3] && d < new Date(today.getFullYear(), today.getMonth(), today.getDate() - 31)) d = new Date(year + 1, month, Number(m[2]));
            return FBURLS.ymd(d);
        }
        const w = t.match(/^(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b/);
        if (w) {
            const diff = (WEEKDAYS.indexOf(w[1]) - today.getDay() + 7) % 7;
            return shift(diff);
        }
        return '';
    }

    function eventCards() {
        const mains = Array.from(document.querySelectorAll('[role="main"]'));
        const scopes = mains.length ? mains : [document.body];
        const out = [];
        const seen = new Set();
        for (const scope of scopes) {
            for (const a of scope.querySelectorAll('a[href*="/events/"]')) {
                const id = itemIdOf(a);
                if (!id || seen.has(id) || a.closest('[data-fbskins-ad]')) continue;
                const unit = eventUnitOf(a, id);
                const lines = textLines(unit);
                if (!lines.length || lines.some((t) => /^sponsored$/i.test(t))) continue;
                seen.add(id);
                const date = lines.find((t) => DATE_LINE.test(t)) || '';
                const social = lines.find((t) => t !== date && SOCIAL_LINE.test(t) && !BUTTON_LINE.test(t)) || '';
                const rest = lines.filter((t) => t !== date && t !== social && !BUTTON_LINE.test(t) && !/^\d+$/.test(t));
                const img = unit.querySelector('img');
                out.push({
                    id,
                    href: 'https://www.facebook.com/events/' + id + '/',
                    date,
                    title: rest[0] || 'Event',
                    place: rest[1] || '',
                    social,
                    img: img ? img.currentSrc || img.src : '',
                });
            }
        }
        return out;
    }

    function phoneSummary() {
        if (pageKind() !== 'events') return 'Facebook Events · tap Filters to search by city and date';
        const p = FBURLS.parseEventsUrl(location.href) || {};
        const city = (places.ev_location || []).find((c) => c.id === p.locationId);
        const cat = eventCategories().find((c) => c.id === p.categoryId);
        const bits = [p.query ? '“' + p.query + '”' : 'All events'];
        if (city) bits.push(city.name); else if (p.locationId) bits.push('chosen city');
        if (cat) bits.push(cat.name);
        bits.push(FBURLS.describeDates(p));
        return bits.join(' · ');
    }

    function loadMoreFromFacebook() {
        window.scrollTo(0, document.documentElement.scrollHeight);
    }

    let lastAutoMore = { count: -1, tries: 0 };
    function renderPhone() {
        if (!root) return;
        const want = phoneViewWanted() && !phoneHidden;
        if (!want) {
            if (phoneEl) { phoneEl.remove(); phoneEl = null; }
            document.documentElement.style.removeProperty('overflow');
            updateFab();
            return;
        }
        if (!phoneEl) {
            phoneEl = el('div', { class: 'phone' });
            root.insertBefore(phoneEl, root.firstChild.nextSibling);
        }
        applyZoom();
        if (fab) fab.style.display = 'none';
        const list = phoneEl.querySelector('.list');
        const keepScroll = list ? list.scrollTop : 0;
        const allCards = eventCards();
        const range = wantedDates();
        const cards = range ? allCards.filter((c) => { const day = cardDay(c.date); return !day || (day >= range.from && day <= range.to); }) : allCards;
        // Few matches on a city page: ask Facebook for more, a few times.
        if (range && cards.length < 8 && allCards.length && allCards.length !== lastAutoMore.count && lastAutoMore.tries < 6) {
            lastAutoMore = { count: allCards.length, tries: lastAutoMore.tries + 1 };
            setTimeout(loadMoreFromFacebook, 400);
        }
        const s = activeSearch();
        const listEl = el('div', { class: 'list' },
            cards.length ? cards.map((c) => el('a', { class: 'card', href: c.href },
                c.img ? el('img', { src: c.img, alt: '', loading: 'lazy' }) : el('div', { class: 'noimg' }),
                el('div', { class: 'info' },
                    newIds.has(c.id) ? el('span', { class: 'newtag', text: 'NEW' }) : null,
                    el('div', { class: 'date', text: c.date }),
                    el('div', { class: 'title', text: c.title }),
                    c.place ? el('div', { class: 'place', text: c.place }) : null,
                    c.social ? el('div', { class: 'social', text: c.social }) : null)))
                : el('p', { class: 'muted empty', text: range && allCards.length ? 'No events on these dates yet. Loading more from Facebook… Tap “Load more” to keep looking.' : 'Waiting for Facebook’s results… If nothing shows, tap “Facebook page” to see what Facebook is showing.' }),
            allCards.length ? el('button', { class: 'b more', onclick: () => { loadMoreFromFacebook(); setTimeout(renderPhone, 1500); } }, 'Load more') : null);
        phoneEl.replaceChildren(
            el('div', { class: 'phead' },
                el('div', { class: 'ptitle' }, 'Events', el('span', { class: 'count', text: cards.length ? ' · ' + cards.length : '' }),
                    newIds.size ? el('span', { class: 'pill', text: newIds.size + ' new' }) : null),
                el('div', { class: 'psum', text: s ? s.name + ' · ' + phoneSummary() : phoneSummary() }),
                el('div', { class: 'btns' },
                    el('button', { class: 'b p', onclick: openSheet }, 'Filters'),
                    el('button', { class: 'b', onclick: () => { hidePhoneHere(); renderPhone(); toast('Tap FB+ › Phone view to come back'); } }, 'Facebook page'))),
            listEl);
        listEl.scrollTop = keepScroll;
        // Reaching the end of our list asks Facebook for more.
        listEl.addEventListener('scroll', () => {
            if (listEl.scrollTop + listEl.clientHeight > listEl.scrollHeight - 400) loadMoreFromFacebook();
        }, { passive: true });
    }

    // =====================================================================
    // 7. Wiring
    // =====================================================================

    let lastPath = location.pathname + location.search;
    // Throttled (not debounced): Facebook mutates the page nonstop, so a debounce might never fire.
    let scanTimer = null;
    function onChange() {
        if (scanTimer) return;
        scanTimer = setTimeout(() => {
            scanTimer = null;
            const now = location.pathname + location.search;
            if (now !== lastPath) {
                lastPath = now;
                newIds = new Set();
                seenState = null;
                lastAutoMore = { count: -1, tries: 0 };
                phoneHidden = phoneHiddenHere();
                adCount = 0;
                if (sheet) sheet.hidden = true;
            }
            suppressAppPrompts();
            scanAds();
            mountUi();
            updateFab();
            checkDeadEnd();
            applyZoom();
            renderPhone();
            queueReport();
            rememberPageFilters();
        }, 300);
    }

    async function start() {
        removeSmartBanner(document);
        await loadSettings();
        mountUi();
        if (connected()) { await loadSaved(false); await loadPlaces(false); }
        if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { applyZoom(); });
        window.addEventListener('resize', applyZoom);
        onChange();
        new MutationObserver(onChange).observe(document.body, { childList: true, subtree: true });
        window.addEventListener('popstate', onChange);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
    else start();
