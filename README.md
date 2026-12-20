# FB Skins

A friendlier Facebook Marketplace and Events, built for an iPhone.

Facebook has no public API for Marketplace or Events, so this is two pieces that work together:

1. **A Cloudflare Worker + home-screen web app** (`src/`, `public/`). Build Marketplace and Events searches with big buttons, save them, and see how many new items each saved search had at its last check.
2. **Two Safari userscripts**, one per section: `public/fb-skins-events.user.js` (Events, with the phone-sized Phone view) and `public/fb-skins-marketplace.user.js` (Marketplace). Install one or both. They run on facebook.com in Safari, where you are signed in, and:
   - hides ads (or marks them with a dimmed **AD** tag, your choice),
   - stops Facebook from bouncing you into its app (Smart App Banner, "Open app" banners and prompts, `fb://` and App Store links),
   - adds an **FB+** button with a filter panel: price, listed within, condition, delivery, sort for Marketplace; Today / Tomorrow / This weekend / Next 7 days / pick dates for Events,
   - saves searches, cities and event categories to the Worker,
   - puts a green **NEW** badge on listings and events that weren't there at your previous check of a saved search.

## Setup (all from a phone)

### 1. Deploy the Worker
1. Cloudflare dashboard → Workers & Pages → Create → Import a repository → pick `fb-skins`. Keep the name **fb-skins** (it must match `wrangler.jsonc`). The default build settings work (deploy command `npx wrangler deploy`).
2. After the first deploy: the Worker → Settings → Variables and Secrets → Add → type **Secret**, name `APP_TOKEN`, value: any long random string (let your password manager generate one). Secrets survive future deploys, so this is a one-time step.

Storage is a SQLite-backed Durable Object, created automatically on deploy. Nothing else to provision, and it works on the free plan.

### 2. Install the web app
Open `https://fb-skins.<your-subdomain>.workers.dev` in Safari → ⚙︎ → paste the token → Save. Then Share → **Add to Home Screen**.

### 3. Install the userscripts
1. Install the free **Userscripts** app (App Store) and turn it on in Settings → Apps → Safari → Extensions.
2. In Safari open `https://fb-skins.<your-subdomain>.workers.dev/fb-skins-events.user.js` and/or `.../fb-skins-marketplace.user.js` and install each from the Userscripts toolbar button. (Also kept in the cut-userscripts repo as `fb-skins-events.js` and `fb-skins-marketplace.js`.) Remove the old combined `fb-skins.user.js` / `fb-skins.js` if you had it.
3. Open facebook.com/events (and facebook.com/marketplace), tap **FB+** → ⚙︎, enter the Worker address and the same token. Each script keeps its own settings, so enter them once in each.
4. **Required for Events:** in Safari on facebook.com, aA menu → **Request Desktop Website**. Facebook's phone site (m.facebook.com) has no Events search and answers "The link you followed may be broken". The desktop site also has the full Marketplace filters, and the panel's big buttons make it usable on a phone. If you land on that error anyway, the userscript offers a Retry button.

### Opening links without the Facebook app
- Links from the home-screen app are handed to Safari with `x-safari-https://`, because the userscript can't run in the home-screen app's built-in viewer. If that ever misbehaves, ⚙︎ → How links open → "Copy the link".
- If iOS still opens the Facebook app from a link, long-press the link and choose **Open in Safari** (or tap "facebook.com" at the top right of the app). iOS remembers that choice for the domain.

## Phone view for Events
In Safari's desktop mode, Facebook's Events pages (search and the Events home page) are shrunk to a tiny desktop page. The userscript notices that and covers it with its own phone-sized list of the same results: date, title, place, who's going, NEW badges, with ads left out. **Filters** opens the date, city, category and keyword picker; **Facebook page** shows Facebook's own page again (FB+ › Phone view brings the list back). Scrolling to the end loads more results from Facebook underneath. If it doesn't switch on by itself, tap FB+ › Phone view. It now switches on for any touch phone, whatever the zoom. FB+ › ⚙︎ › Layout can set it to always on or off, and FB+ › ⚙︎ shows a "Layout check" line with the page and screen sizes for debugging.

## How "NEW" works
Each saved search keeps the ids of everything the userscript has seen on its results page. A visit that starts more than 30 minutes after the previous one counts as a new check; anything first seen since the previous check gets a NEW badge, and the Saved tab shows the count and a "What's new" list. Results only count once you scroll past them, so sort Marketplace searches by **Newest first** for the most useful badges.

## Events cities and categories
Facebook filters events by its own numeric city and category ids. To add one: open Events search in Safari, pick the city (and a category if you like) with Facebook's own filters, and the userscript adds it to your list automatically, under the name Facebook shows. **FB+ → Other city…** jumps to Facebook's Location box. Or paste that Facebook link into the web app's ⚙︎ → Import. Until a category id is saved, categories are searched as keywords. With a city and no keywords or category, links open Facebook's city page (`/events/explore/<slug>/<id>/`), which lists every event; Phone view hides the ones outside your dates.

## Development
- `npm run dev` runs the Worker locally (put `APP_TOKEN=...` in `.dev.vars`).
- The userscript is built from `userscript/head.js`, the shared URL code in `public/fburls.js`, and `userscript/body.js`: run `npm run build:userscript` after editing any of them.
- `npm run check` type-checks and confirms the built userscript is up to date.

## Versioning
Version `0.<minor>.<PR number>`, kept in `package.json`. The web app footer and the userscript's `@version` read from it.
