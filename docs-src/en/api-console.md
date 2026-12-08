# API console · register Noxc domains from your own site

The owner can grant the API console **per account**. Once granted, that user
generates an API key at `/api-console`, puts it on **their server**, and visitors
can register Noxc subdomains without ever leaving the other site.

## Who gets access

Site settings → Users → the "API" button on each row. Users without a grant only
see "not enabled" at `/api-console`. Turning the grant off **immediately disables
all of that user's keys**; re-enabling does not auto-restore them — the user
toggles each key back on.

## Generating a key

1. Open `/api-console`, set a label and optional allowed origins
2. Click Generate and **copy the plaintext immediately**. Only a SHA-256 hash is
   stored; lists show just the `nk_xxxxxxxx…` prefix. Lost keys must be revoked
   and reissued.
3. Up to 10 active keys per account; pause, resume or revoke anytime.

Allowed origins is a browser-origin constraint: when configured, requests with
an `Origin` header must match. Server-to-server calls (no `Origin`) always pass.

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
