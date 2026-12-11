# API console · register Noxc domains from your own site

The owner can grant the API console **per account**. Once granted, that user
generates an API key at `/api-console`, puts it on **their server**, and visitors
can register Noxc subdomains without ever leaving the other site.

## Automatic — no approval needed

**Every signed-in account gets an API key automatically.** The owner does not
grant access. The first visit to `/api-console` issues a "default key" that
works immediately; later visits do not create duplicates. If you revoke every
key, no new one is forced on you — just click "New key" (up to 10 active keys).

## Generating and copying

1. Open `/api-console` → your default key is already there; add more with a
   label and optional allowed origins
2. **The plaintext is saved**: every row has a Copy button. Close the page,
   refresh, come back tomorrow — the same key is still copyable, not "shown once"
3. Pause, resume or revoke anytime; a revoked key stops working immediately

Allowed origins is a browser-origin constraint: when configured, requests with
an `Origin` header must match. Server-to-server calls (no `Origin`) always pass.

> **Trade-off**: being able to re-copy means the plaintext lives in the database,
> so a database leak equals a key leak. Keep keys server-side, revoke on suspicion;
> Bearer validation itself still uses only the SHA-256 hash.

## Endpoints

Every request carries `Authorization: Bearer <API_KEY>` (or `X-Noxc-Api-Key`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/open/v1/me` | Validate key, show quota and usage |
| GET | `/api/open/v1/roots` | Available suffixes |
| GET | `/api/open/v1/check?label=&root=` | Availability, price, NL offer |
| GET | `/api/open/v1/domains` | List this account's domains |
| POST | `/api/open/v1/domains` | Register a subdomain |

`POST /domains` body:

```json
{ "label": "mysite", "root": "noxc.uk", "note": "from my site" }
```

`root` must be one of the suffixes returned by `/roots`. The response
(`fqdn`, `status`, `pay`, `pool`) is identical to a website registration.

## Wiring it up

> **Keep the key on the server.** Never put it in browser JavaScript, HTML or a
> public repo — anyone holding it can register domains under your account.

```bash
curl -sS "https://nic.299282.xyz/api/open/v1/check?label=mysite&root=noxc.uk" \
  -H "Authorization: Bearer <YOUR_API_KEY>"

curl -sS -X POST "https://nic.299282.xyz/api/open/v1/domains" \
  -H "Authorization: Bearer <YOUR_API_KEY>" \
  -H "Content-Type: application/json" \
  -d '{"label":"mysite","root":"noxc.uk","note":"from my site"}'
```

## Partner integration (nic.fj.kg / zerexa)

Noxc is integrating with zerexa so `fj.kg` and `awa.bz` can be registered here.
**Until the integration is tested, both suffixes are completely hidden**: they do
not appear on the registration page, homepage, `/check` or the open API `/roots`,
and specifying one directly returns "not open yet".

In admin → Site settings → Partner integration: fill the partner base URL and
token → click "Run integration test" (lists suffixes + probes a name, never
registers) → click "Show as registrable". Changing the URL / token / endpoints
clears the test result and hides the suffixes again.

**Aligned with the partner's real `NOXC_API.md` contract**: Bearer token on
`/api/noxc/*` (13 endpoints), registration body
`email / subdomain / domain / nameservers / whoisPrivacy`, default NS
`ns1.dns.zerexa.net` + `ns2.dns.zerexa.net` (partner-hosted DNS).
If the email has no account there, a **pending-activation shadow account**
is created and consumes the partner's quota (a new account has **0 PSL
quota**, and `fj.kg` / `awa.bz` are PSL suffixes, so `PSL_QUOTA_EXCEEDED`
is possible). Quota details and error codes are passed through verbatim.
The token lives only on our server; the admin panel shows a mask only.

Once shown, registering these suffixes first creates the domain on the partner
side via their API, then writes a **mirror record** under your account here
(same quota, points and audit rules). DNS records are managed in the partner
console — writes here are blocked with a link. A failed partner call leaves no
local record and charges no points.

A separate `/api/partner/v1/*` API is reserved for the partner's own server.
Besides listing roots, checking a name, registering and listing domains, it now
also exposes **DNS record read/write** (`GET/POST /api/partner/v1/dns/records`)
and **NS delegation** (`GET/POST /api/partner/v1/nameservers`), reusing the same
validation and DNS backend as the web console. Scope is limited to Noxc-owned
domains registered under the dedicated service account; mirrored `fj.kg` /
`awa.bz` domains stay managed on the partner side and are rejected here.
See the partner integration document for the full contract.

It is authenticated with a dedicated service-account key; ordinary user keys are
rejected.

## WHOIS for partner suffixes

The public WHOIS page (`/whois?name=xxx.fj.kg`) now covers `fj.kg` and
`awa.bz` too. Registration details come from the **Zerexa NOXC API**
(`GET /api/noxc/domain`), not RDAP and not a local mirror: nameservers,
domain statuses, creation time, WHOIS privacy and a link to the partner
console are shown.

- That endpoint requires the owner's email; Noxc uses the email stored at
  registration time to look it up. The returned plaintext address is masked
  according to the site's `whois_holder` setting — public queries never see it.
- For Zerexa domains **not** registered through Noxc we have no owner email;
  the page does not guess or fabricate a result and links to the Zerexa console.
- If the partner API is unavailable, the page clearly labels the result as a
  "local mirror / not authoritative" instead of presenting stale data as live.
- While "show as registrable" is off, this query sends **zero** requests to the
  partner.

**Contract source of truth**: admin → Partner integration → "Sync OpenAPI"
fetches the partner's `/openapi.json` from the Worker, detects the public
read-only WHOIS operation and fills in its path and query parameter name —
nothing is hard-coded. Once synced, **any** `fj.kg` / `awa.bz` domain can be
looked up; if the spec has not been synced or the public endpoint is down,
the query falls back to `/api/noxc/domain` (only for domains registered
through Noxc). The partner docs note WHOIS defaults to text, so sync also records
`format=json` and requests structured data; plain-text responses are shown
verbatim without guessing registration status. **HTTP 404 means the domain
is not registered** (`found:false` in JSON, `No match` in text) — it is
rendered as "available", not treated as an API failure.

**Pricing**: partner domains always go through the NodeLoc energy
checkout (**NL payment required** — points, free registration and discount
codes cannot bypass it). **Every partner suffix costs the same** (`fj.kg`,
`awa.bz`, and web3 / handshake single-label TLDs such as `3fmc` and
`mikufans`):

- **50 NL per domain, limited-time**, through **2026-12-31 inclusive
  (Asia/Shanghai, UTC+8)**
- **150 NL per domain automatically from 2027-01-01 00:00 (UTC+8)**

The switch is evaluated server-side per request — no manual price edit,
no cron job. `/check`, order creation, payment confirmation and
`/api/config` all call the same `partnerScheduledPrice()`. The price at
order time is locked into the order, so an order created at 50 NL still
settles at 50 NL even if payment confirms after midnight. Once payment is
confirmed Noxc calls the partner's `/api/noxc/register` to create the
domain for real, not just a local record. The expanded root picker shows
each suffix's type badge, current NL price and a "limited-time" tag.
In the admin tab a price of `0` disables that suffix; any other value is
overridden by the scheduled uniform price.

**DNS records**: partner domains are hosted on Zerexa DNS, but you do
**not** need to visit the partner console. Create / edit / delete in Noxc's
"DNS records" page is proxied by the Noxc Worker (Bearer token) to the
partner's `POST /api/noxc/dns/records` with `email`, `fqdn`, `action`,
optional `id` and `record {name, type, content, ttl, priority}`. Opening the
record list fetches `GET /api/noxc/dns/records` to sync the authoritative
list into the local mirror; if the partner is unavailable the local mirror
is kept instead of being cleared. "NS delegation" uses
`POST /api/noxc/update { email, fqdn, nameservers }` to change the
registration's nameservers (and restores the defaults on removal) instead of
writing NS records into Noxc's own Cloudflare zone. Partner errors are passed
through verbatim and never written locally as if they succeeded.

**Which suffixes are open**: the "Partner integration" tab next to Site
Settings has a "Load suffixes from Zerexa" button that calls the partner's
public `GET /api/domains`, returns the actual registrable suffixes, the
default suffix, pricing mode and third-party suffixes. Check the ones you
want and click "Apply selected suffixes" — unchecked suffixes never appear
on the registration page. In the expanded root picker, partner suffixes are
laid out five per row and Noxc's own suffixes sit in a separate
"Other domains" row.

**Name check**: sync also detects the public
`GET /api/check-subdomain?subdomain=&domain=` operation
(`x-audience: public`, no login required). Typing a name in the registration
form now asks Zerexa whether it is taken, instead of waiting for
`409 DOMAIN_TAKEN` at submit time. Quota preflight still needs a logged-in
account (it requires the user email); the two are independent.

## Quota and applying for unlimited

Domains registered through your API key **belong to your account**: they are
written to the site's `subdomains` table, consume your quota and points, go
through your review, and show up in "My domains". The third-party site keeps
no copy.

When you are close to the limit, use the quota bar at the top of
`/api-console` to apply for unlimited quota with a short reason. The owner
reviews it in the admin "Quota requests" tab (with your current quota, usage
and reason) and approves or rejects, optionally with a note:

- **Approved**: quota becomes `-1` (unlimited); neither website nor API
  registrations hit the count limit anymore. **Points are still charged** —
  an empty balance still fails.
- **Rejected**: quota is unchanged; you may re-apply with a better reason.

Only one pending request per account; unlimited accounts do not need one.

## Same rules as the website

`POST /domains` reuses the website's own registration code path — no bypass:

- Availability, reserved names, **NL-only pricing (20 NL ≈ 60 points)**, per-suffix pricing
- Global / per-suffix apply pauses, pending queue, quota, per-root registration limits
- Separate normal / short-label point pools, discount codes, expiry, AI review
- The audit log records `API key nk_xxx 代注册` so every registration is traceable

The only difference: no slider captcha (a third-party server cannot solve it,
and the slider was never an API auth mechanism). Website registrations still
require it.

## When a key stops working

Invalid, revoked, paused, banned account, grant removed, or origin not allow-listed
→ `401`. Domains always belong to the key's account, consume its quota and points;
another account's key cannot see them. `OPTIONS` preflight returns `204` and
echoes only allow-listed origins, without `Allow-Credentials`.
