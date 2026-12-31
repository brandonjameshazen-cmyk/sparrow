# Sparrow

Finds building permits around you and helps you reach the people behind them while they are still hiring.

## Run it

Needs Node 22.13 or newer.

    npm install      # only if the node_modules folder is missing
    npm start        # your own copy, http://localhost:4321
    npm run demo     # the same app with made-up permits
    npm test

## Put it online (one link for computer and phone)

Sparrow is one small server. Run the Dockerfile on any host that keeps a disk (Render, Railway, Fly, a VPS).
`render.yaml` sets it up on Render. Set `SPARROW_PASSWORD`; Sparrow refuses to run on a network without one.
Then open the link on your phone and choose Add to Home Screen.

| Setting | Meaning |
| --- | --- |
| `SPARROW_PASSWORD` | Sign-in password. Required online. |
| `SPARROW_DB` | Where the database file lives. Back this file up. |
| `PORT`, `HOST` | Where to listen. |

## Radius and daily scan

- Pick 10, 40 or 100 miles in Settings. The center starts at Boise and can be changed.
- Only permit offices inside the circle are contacted. The radius stays until you change it.
- One automatic scan every 24 hours, plus Scan now. If the server was off, it catches up when it starts.
- Settings lists every city in the circle and whether Sparrow can read it.

## Treasure Valley sources

| Place | How |
|---|---|
| Boise, some Garden City | Scanned daily. Contacts are on permit pages only people can open |
| Eagle | Weekly report, picked up by the daily scan |
| Kuna | Monthly report, picked up by the daily scan |
| Canyon County (land outside city limits) | Live county permit map, scanned daily |
| Every main city | New developments filed with the city, from COMPASS, the regional planning agency. Early plans, not building permits |
| Caldwell, Garden City | Monthly report, read by itself every six hours |
| Nampa | Weekly report, read by itself a few at a time; stops when the site says so, and the helper reads the rest |
| Meridian | You open its reports page and the helper reads the PDFs |
| Star, Middleton, Caldwell | Closed to software. Settings has a ready public records request |

Sparrow does not get around sites that block software.

## Meridian and Nampa

Meridian and Nampa post issued permits as PDFs, but their websites do not let software browse for them. So the daily scan cannot fetch them.
In Settings, press Add report, find the newest PDF, and add it. A Meridian PDF can also be added by its link.
Permits already loaded are not duplicated. These permits are already issued, so they show under Approved.
Nampa reports have no phone numbers. If the same company listed a phone on another permit, Sparrow carries it over and says so.

## How scanning works

1. Finds permit offices in your circle: the built-in list (`data/portals.json`), then the Socrata and ArcGIS public directories.
2. Reads each one. First visit looks back 60 days (21 on Accela sites). Later scans read only the last few days, and Accela sites get one full re-read a day.
3. Opens up to 40 of the best Accela permits per scan to get names, phones and emails. Others are opened when you click them.

There are no AI or paid data calls, so scanning uses no Claude credits. Offices Sparrow can't find by itself can be added in Setup by web address.
"Approved" means the permit was issued. "Waiting" means filed and still in review. Every daily scan checks both. Boise filings from the last 21 days are read every day, and older ones, back to 150 days, about every three days. Boise does not list approval dates, so there the day Sparrow noticed is used.

## Limits

- Many cities do not publish phone or email. Sparrow shows what is there and links to a number lookup.
- Cities that only publish PDFs, or use other software (EnerGov, eTRAKiT, OpenGov), are not read yet.
- Some cities (Boise is one) put a humans-only check on individual permit pages. Sparrow does not get around it: it reads the open search, and you open the page and paste it to fill in the contact.
- Accela has no open API, so that scanner depends on the layout of the site and can break when it changes. It obeys robots.txt. Check each site's terms.
- One password, one shared workspace. No separate customer accounts.
- Alerts appear while Sparrow is open. It does not send push messages when closed.
- Rules on sales calls and email (Do Not Call, CAN-SPAM, state law) are yours to follow. Use "Do not contact" when asked.

Map data © OpenStreetMap contributors. ZIP data from the `zipcodes` package (BSD).

## Map data

The built-in Treasure Valley map (`public/map-id.json`) and street index (`data/streets-id.json`) come from Overture Maps, using OpenStreetMap data, © OpenStreetMap contributors, under the ODbL.

## Sync

Permit pages that only open for people are read through the person's own browser. `Sync` opens the government page for a lead: the permit itself when its address is known, otherwise the city's permit search. A small browser helper (`extension/`) sends what is visible on that page to Sparrow, and the row fills in live. It never presses the city's buttons; it only fills in an empty search box and adds one small `Next permit` button, so a whole city can be worked through one press at a time. Each page is opened by a person's press, never on its own. A permit list on screen also teaches Sparrow each permit's own address. `/api/sync.zip` builds the helper for the address Sparrow runs at, so there is nothing to configure; download it again if that address changes.

Before opening a page, Sparrow checks that the city's site is answering. If it returns a server error, the lead is marked, and Sparrow keeps checking until the site is back.

## Reports and the phone book

Meridian's permit reports print the contractor's phone. Those files are open for download, so Sparrow reads the ones it knows about by itself (`reports` in `data/portals.json`), and the helper offers any newer ones found on the city's reports page. Nampa and Caldwell only serve their files to people, so there the helper reads one report per press. Every number is kept under the company's name and fills in that company's permits in every city; the lead says when a number came from another permit. When a city's permit pages turn out to list no phones, Sparrow says so and stops offering them.

## Applicants

A lead counts as found when Sparrow has a number and the name of the person who applied. A company number alone does not count as found. City reports and the Canyon County map name only the contractor, so the applicant comes from the permit's own page, which the person opens: Meridian, Eagle, Kuna and Star from the city's own permit search, which also gives each permit's address, and Nampa and Caldwell from a search with the number filled in. `Sync all permits` goes through the cities in turn, new permits first and then applicants, one page per press. An applicant is then shown on the same company's other permits, marked as coming from another permit. Canyon County does not publish applicants.

The helper reads a permit page however it was reached: from Sync, from a city's own list, or opened by hand on a covered city site. Other pages on those sites are left alone, and form boxes a person can type in are never read. When a page gives no applicant, the button in the corner says so and can copy the page's words, so its layout can be added to `lib/sync.js`.

Caldwell's newest reports are printed as drawn shapes with no text in them. `lib/outline.js` reads those by comparing each shape with the examples in `data/letters.txt`. Report pages that programs may open are listed as `watch` in `data/portals.json`, with `links` for the files to read and `only` for the permit types to keep.

Each Treasure Valley city has one page that Sync opens, set as `site` in `data/portals.json`. `sheet` marks the cities that publish reports (Meridian, Nampa, Caldwell, Kuna, Garden City): Sync opens the report page and never a separate permit portal, and the row shows what the report lists.

## Cities and new sites

`Sync` always opens the page listed as `site` for a city in `data/portals.json`. Permits that came from the Canyon County map open their city's own page, and never the county map.

A site can be added two ways: in Settings, or by opening it in Chrome and pressing the Sparrow button in the toolbar. The helper looks at the page and decides whether it is a list of reports to download (PDF or CSV) or a search to go through. It then remembers the city, and pages with reports are checked again every day where the site allows it. This is pattern matching, so an unusual page can still need its own reader.

Leads are one list, newest first. City, contact, date, approval and type of work narrow it down.
