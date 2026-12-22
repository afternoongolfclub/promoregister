# Tradeshow Promo Register

A tap-to-add register for handing out promo bags and add-ons at a tradeshow.

- **Register** – tap the promo bag and add-ons, then check out with a department number.
- **Report** – charge-backs by department, inventory left, every order, and an Excel download.
- **Items & stock** – set item names, starting stock and optional cost each.

Hosted on Netlify. Orders and items are stored in Netlify Blobs through `netlify/functions/api.mts`, so every device at the booth sees the same data.

## Booth PIN

All data requests need the booth PIN, stored as the `BOOTH_PIN` environment variable in Netlify (Project configuration → Environment variables). Change it there and redeploy to rotate it. If it is missing, the app stays locked.

## Three apps, one site

| Address | Home screen name | Who uses it |
|---|---|---|
| `/` | IPPE Promos | Booth staff: register and report |
| `/admin/` | Promos Admin | Admins: requests (with push notifications), report, product and department setup with photos |
| `/request/` | Request Promos | Sales reps on a locked-down kiosk: pick products, add name and department, send a request |

All three use the booth PIN. `/admin/index.html` is built from `/index.html` during the Netlify build (`scripts/build-admin.mjs`). Web push keys are created on first use and kept in Netlify Blobs; admins turn notifications on per device from the Requests tab (on iPhone/iPad the admin app must be added to the Home Screen first).
