# NodeLoc Energy Exchange

> Standalone page: `/energy` · Entry: Rewards / sidebar "Energy exchange"
> User API: `/api/energy/*` · Admin API: `/api/admin/energy/*`

## Overview

Energy is the community currency of [NodeLoc](https://www.nodeloc.com/). This site
connects its points system to NodeLoc's official **Energy Planet Payment** native
API. The site owner enables the two directions independently:

| Direction | How it works | Official endpoint |
|---|---|---|
| Energy → site points | Pay with energy at NodeLoc's checkout; points are credited after a server-side status query | `POST /payment/pay/{id}/process`, `/payment/query/{id}` |
| Site points → energy | Spend points; the payment app transfers energy to your bound NodeLoc account | `POST /payment/transfer/{id}` |

The owner configures the Payment ID and token once in **Site Settings → NodeLoc
Energy Exchange**. No environment variables, no Worker Secrets, effective on save.
The site never asks for your NodeLoc password or personal token.

## Owner setup

Open `https://www.nodeloc.com/payment/applications`. If it says
**"No payment apps yet"**, click **New App** in the top-right first (trust level
≥ Silver, admin approval required). The "How to integrate" section below is just
documentation — it does not mean an app exists.

Pick the protocol matching the credentials you receive, fill them in
**Site Settings → NodeLoc Energy Exchange** and save. The panel shows the
generated callback URLs and order statistics.

## Two protocols (pick one in Site Settings)

NodeLoc exposes two APIs; do not mix up their credentials:

| | Native | EPay-compatible |
|---|---|---|
| For | New payment apps (recommended) | Existing EPay systems — just change the gateway URL |
| Credentials | `pay_` app id + `tk_` token (shown once) | Merchant `pid` + key (`MD5`) or an RSA key pair |
| Create order | `POST /payment/pay/{id}/process` | `POST /payment/api/pay/create` (also `/payment/api/submit.php`) |
| Signature | HMAC-SHA256 with `sha256(token).hex()` **text** as key, fields sorted as `k=v&…` | MD5 over the same canonical string (excluding `sign`/`sign_type`/empty values) with the merchant key **appended directly**, lowercase hex; or RSA(SHA256WithRSA) → base64 |
| Amount | `amount` is energy (positive integer) | `money` is a currency amount converted at the app's exchange rate; set "1 unit = N energy" in Site Settings |
| Notification | Browser GET to `/api/energy/callback`, seven signed fields | Signed **server-side async GET** to `/api/energy/notify`, answered with plain text `success` (retries 5 times otherwise); synchronous `return_url` is display-only |
| Query | `POST /payment/query/{id}` | `POST /payment/api/pay/query` (`TRADE_SUCCESS` + `out_trade_no` + `money`) |

**Shared security rule**: every callback/notification is signature-verified but
**never ships goods by itself**; the server queries the order status again and
credits points idempotently only after order id and amount match. MD5 is used
only for protocol compatibility (Workers has no native MD5, so a pure TS
implementation is bundled), never for security-sensitive hashing.

Outgoing transfers (`points → energy`) exist only on the native API
(`POST /payment/transfer/{id}`), so that direction always needs `pay_` / `tk_`
regardless of the incoming protocol.

> Outgoing transfers are always sent from the payment app applicant's balance
> (including the transfer fee). You cannot transfer another user's energy.

## Settings

| Field | Default | Notes |
|---|---|---|
| Enable checkout / enable outgoing transfers | off / off | Independent switches |
| Points per 100 energy | 100 | Rate is locked into each order at creation |
| Points per 1 energy (outgoing) | 3 | Outgoing rate |
| Min / max energy per transfer | 10 / 2000 | Out of range is rejected |
| Energy packages | 100,500,1000 | Comma separated; users pick a package |
| Callback URL | auto | Derived from the current origin unless explicitly set |

The token is used only on the server. The admin panel returns a masked suffix only;
leaving the field blank keeps the current value, and a checkbox clears it.
Saving invalidates the settings cache immediately — no redeploy needed.

## Energy → points

1. Pick a package on `/energy` and tap "Go to NodeLoc checkout".
2. The site creates a unique order id and calls the official create-order endpoint
   with an **HMAC-SHA256** signature, receiving the official `payment_url`.
3. Pay with energy at `www.nodeloc.com`; unpaid orders expire after **30 minutes**.
4. The browser returns to `/api/energy/callback`. The site **verifies the signature**
   but **never credits from the redirect**: it calls the query API server-side,
   confirms `status = completed` and that order id and amount match exactly,
   then credits points exactly once.
5. Closing the checkout is safe: come back and tap "Recheck" on the pending order.

Signature: SHA-256 the token, take the lowercase hex **text** as the HMAC-SHA256
key; join participating fields sorted by key as `k=v` with `&`, keeping empty
values and without URL encoding; the signature field itself is excluded.
Callback verification uses the same rule over seven fixed fields.

## Points → energy

1. Bind your NodeLoc account in Profile (OAuth; the site never sees your password).
   Both the **user ID and username** must match the same NodeLoc user.
2. Enter an energy amount on `/energy`, review the point cost and tap "Exchange".
3. Points are deducted **first**; if the official transfer fails (mismatched user,
   insufficient app balance, rate limit), points are **rolled back automatically**.
4. The transfer fee is paid by the payment app owner, not from your points.
   Up to 5 outgoing transfers per account per day.

## Orders & status

Statuses: `pending`, `completed`, `failed`, `refunded`. Only a server-side query
moves `pending` → `completed`. From Site Settings the owner can force a re-check
or issue a full refund (energy returns to the payer, credited points are reversed;
both actions are audited).

## FAQ

**Paid but no points?** The browser redirect is not proof of payment. Use
"Recheck" on the order, or ask the owner to force a re-check.

**Do I need a NodeLoc account?** You sign in at NodeLoc's official checkout to
pay. To receive energy you must bind your account first.

**Any fees?** Platform and transfer fees are borne by the payment app owner,
never deducted from your site points.

**Can the token leak?** No. It lives only in server-side settings, is excluded
from the public config and masked in the admin API; clients never sign anything.

**"No payment apps yet" on Energy Planet?** Click **New App** first; no
credentials exist before that, so the page keeps showing "Not enabled".

**The landing page says MD5 — which one do I use?** That is the EPay-compatible
path. Credentials from a newly created app (`pay_` / `tk_`) use the native API;
`pid` + key (MD5) is for existing EPay integrations. Pick one in Site Settings.

**What if the owner hasn't configured it?** Both directions stay off, the page
shows "Not enabled", and the rest of the site is unaffected.
