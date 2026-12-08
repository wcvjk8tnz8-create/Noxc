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

## Only four fields

The main section of **Site Settings → NodeLoc Energy Exchange** has **only four
inputs**, matching the four items shown in the app details:

| Main field | App details | How |
|---|---|---|
| ① Merchant id | Merchant id `61` | Copy directly |
| ② Key | Key (masked) | Click "Show / Copy" for the plaintext; **never paste it into a chat or ticket** |
| ③ App id | App id `pay_…` | Use the copy icon |
| ④ Token | Native token `tk_` | Shown only once at generation; do not click "Regenerate" |

**No protocol selection needed**: filling ③④ selects Native automatically
(recommended — it is the only protocol that supports points → energy); filling
only ①② selects EPay-compatible; **filling all four is fine** and Native wins.
Protocol, sign type, order endpoint, exchange rate, callback URLs, packages and
ratios all have working defaults and live behind the collapsed "Advanced
settings" section. Leaving an input blank keeps the already-saved value; the
panel only ever returns a mask.

Tick "Enable energy → points cashier" and save.

## Owner setup

Open `https://www.nodeloc.com/payment/applications`. If it says
**"No payment apps yet"**, click **New App** in the top-right first (trust level
≥ Silver, admin approval required). The form has one **Callback URL** field
("notify your site after a successful payment", e.g. `https://example.com/pay/notify`).
**The submission must be approved by an admin before it can be used.** The
"How to integrate" section is documentation only — it does not create an app.

After approval, open **App details** — **both credential sets are shown at
once; there is no "pick a protocol" step**. Use the set matching the protocol
selected in Site Settings and leave the other one empty:

- Native: `pay_` app id + `tk_` token (**shown only once at generation**; the
  details page usually keeps just a "Regenerate" button — do not click casually,
  rotating immediately invalidates the old token)
- EPay: merchant id, gateway address and matching signing key (masked; use
  "Show" / "Copy")
- The rate is printed in the details, e.g. `1 CNY = 100 energy` → enter `100`;
  the app's **edit page** shows and updates it

Fill the single Callback URL according to the protocol (the form calls it
"notify your site after a successful payment"):
- Native: `https://<your-site>/api/energy/callback` (signed browser redirect)
- EPay: `https://<your-site>/api/energy/notify` recommended (async GET)

**An app already registered with `/api/energy/callback` does not need changing**:
both `/callback` and `/notify` accept EPay async notifications — requests with
`trade_status` get plain text `success` + HTTP 2xx, browser returns get a 302.
`return_url` is sent at order time and need not be registered. Then pick the
protocol, fill the credentials in **Site Settings → NodeLoc Energy Exchange**
and save.

> **Shortest path**: if the `tk_` token was already saved, just select
> **Native** in Site Settings and enable it — merchant id, key, gateway address
> and endpoint are all unnecessary. Only switch to EPay and copy the key if you
> actually want that protocol.

## Two protocols (pick one in Site Settings)

NodeLoc exposes two APIs; do not mix up their credentials:

| | Native | EPay-compatible |
|---|---|---|
| For | New payment apps (recommended) | Existing EPay systems — just change the gateway URL |
| Credentials | `pay_` app id + `tk_` token (shown once) | Merchant `pid` + key (`MD5`) or an RSA key pair |
| Create order | `POST /payment/pay/{id}/process` | Selectable: `POST /payment/api/pay/create` (V2), `GET/POST /payment/api/submit.php` (browser redirect from app details), `POST /payment/api/mapi.php` (legacy). `submit.php` puts only the signature in the URL — the key never reaches the browser |
| Signature | HMAC-SHA256 with `sha256(token).hex()` **text** as key, fields sorted as `k=v&…`, empty values kept | Canonical string **drops empty/whitespace-only values, `sign` and `sign_type`**; MD5 appends the merchant key **directly** (lowercase hex, sends `sign_type=MD5`); RSA V2 uses SHA256withRSA (PKCS#1 v1.5) → Base64, with a Unix-second `timestamp` and `sign_type=RSA`; **responses and notifications are verified with the platform public key** |
| Amount | `amount` is energy (positive integer; numeric fields use the same decimal string when signing and sending) | `money` is an amount **in the app's configured currency** (not necessarily CNY); set "1 currency unit = N energy" in Site Settings to match the app's edit page |
| Success code | `success: true` | V2 `/pay/create` succeeds with `code: 0`, cashier URL in `pay_info`; legacy `mapi.php` succeeds with `code: 1`, URL in `payurl`. **Judge by the endpoint used** |
| Notification | Browser GET to `/api/energy/callback`, first seven signed fields with empty values kept; users may close the tab, so query server-side | **Signed GET** to `/api/energy/notify`, verify merchant id, `out_trade_no`, `trade_no`, `money`, `trade_status=TRADE_SUCCESS`, then answer plain text `success` + HTTP 2xx after idempotent processing (up to 5 retries); `return_url` is display-only |
| Query | `POST /payment/query/{id}` returns status, amount, fees, net credit, timestamp and `expired` | `POST /payment/api/pay/query` by `trade_no` or `out_trade_no`; **status `1` paid / `2` refunded / `0` other** |
| Other endpoints | `POST /payment/refund/{id}` full refund, `POST /payment/transfer/{id}` transfer | `POST /payment/api/pay/refund` (order ref + original `money`), `/pay/close`, `/merchant/info`; legacy `submit.php` / `mapi.php` / `api.php` |

**Shared security rule**: every callback/notification is signature-verified
and **MD5 / RSA must not be downgraded into each other** (the notification's
`sign_type` must match Site Settings), but **never ships goods by itself**; the
server queries the order status again and credits points idempotently only after
order id and amount match. The amount is the **`money` locked at order time**,
never recomputed from the current rate. MD5 is used only for protocol
compatibility (Workers has no native MD5, so a pure TS implementation is
bundled), never for security-sensitive hashing.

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

## Reserved names · NodeLoc energy (NL) redemption (custom price)

Built-in reserved labels (`www`, `mail`, `admin`, `ai`, `nic`, …) were previously
unavailable to regular users. Once the owner enables **"Redeem reserved names
with NodeLoc energy (NL)"** in Site Settings → Reserved names, a user can buy
one at the official NodeLoc checkout.

**Prices are fully customisable**:

- **Default price**: how many NL for every reserved name (default 100)
- **Per-name prices**: `www=500,mail=300,ai=1000`, overriding the default
- `0` for a name disables its redemption; a default of `0` disables the whole feature
- Prices are **integer energy**, not money and not site points. `/check` and the
  order endpoint share the same resolver, so the page and the charge always agree

**Flow**: type a reserved name on the register page → "Redeem for X NL" → order →
NodeLoc checkout → **server verifies the signature and queries the order** → the
domain is activated as `approved`. No site points are spent, no manual review,
and quota / per-root application pauses still apply.

- If the name is taken between ordering and confirmation, the site **never keeps
  the energy**: an official full `refund` returns it and the order becomes `failed`
- Repeated taps by the same user for the same name return the same checkout (idempotent)
- Admins can still create reserved names for free
- This is energy **paid to the site**, so it does **not** count as an energy debt
  (only site→user transfers do)

## One suffix · register the whole root with NL

Besides per-name pricing, the owner can **designate one root domain**: every
available name under that suffix is bought with NL at the official checkout,
while other suffixes keep using points.

Site settings → Reserved names → One suffix · register the whole root with NL:

1. Enable it and enter an active suffix (e.g. `noxc.uk`)
2. Set the price to `20` (NL per name — 20 is the default)
3. Save → selecting that suffix on the register page shows
   "Redeem with 20 NL (≈ 60 points)" for any free name

**Rate: 1 NL = 3 points** → 20 NL = 60 points, i.e. "buy a subdomain for 20 NL".
The rate shares one source with Energy → points (points per 100 energy,
default 300). Changing it updates the ≈ points label, but the **checkout always
charges a whole NL amount**: no site points are spent, no pool is touched,
no manual review.

| Priority | Source | Example |
|---|---|---|
| 1 | Per-name price hit | `abc=50` → abc costs 50 NL |
| 2 | Designated suffix price | other names under noxc.uk cost 20 NL |
| 3 | Reserved-name default | system reserved names (www / mail …) use the default |

- The suffix is **exclusive** by default: points / free / discount-code
  applications are blocked so the NL price cannot be bypassed; turn off
  "listed names must use NL" to allow points in parallel.
- Payment uses the official NodeLoc checkout; the domain is opened only after
  **server-side signature check + active order query**. If the name is taken
  or quota is full between order and confirmation, the energy is fully refunded.
- Not counted by the debt gate (the user pays energy to the site, not vice versa);
  admins can still create subdomains for free.
- Legacy calls without a suffix behave exactly as before; other suffixes are untouched.

## Debt gate (must pay back before using anything)

**A temporary limit, not a ban.** An account that exchanged points for NodeLoc
energy and has not paid that energy back sees a **full-screen payback notice** on
every page after login, and **every feature API returns 403** — including
read-only ones such as listing domains, points and DNS records — except the
endpoints required to pay the energy back. Calling the API directly without the
frontend, or deleting the overlay from the DOM, does not bypass the server-side
gate.

An order counts as outstanding while its status is `pending`, `completed` or
`disputed`. Creating a payback checkout is not enough: the server must verify
the signature and query the order, and the original order becomes `refunded`
before the gate lifts. Cancelling a `pending` withdrawal or the owner tapping
**Confirm recovered** also unlocks the account. Nothing about the account, its
domains or DNS records is changed.

- The overlay lists each outstanding order with a "Pay back" / "Continue payment" button
- After paying, tap **"I paid, check status"**; the server verifies the order, returns the original points in full and reloads into a working site
- Admins are exempt; the owner can uncheck **"Energy debt gate"** in Site Settings to disable it globally, effective immediately
- Only login, public probes and `/api/energy/*` are whitelisted, so a debtor can always see the debt and pay it back — no deadlock. Static assets and HTML pages are not blocked by the server; the frontend overlay covers them
- Debt state has a 30-second isolate cache that is actively invalidated on writes, so **no extra D1 read per request**

## Emergency stop and "refund everything"

The main section of **Site Settings → NodeLoc Energy Exchange** has three buttons.
All of them **close the points → energy direction first**:

| Button | Effect |
|---|---|
| Emergency stop | Closes withdrawals only; orders untouched. Tick "Enable points → NodeLoc energy" and save to resume |
| Refund everything / batch refund | Creates a "pay the same energy back" checkout order for every completed withdrawal; energy returns to the app and points are refunded only after the user pays back and the server verifies the order |
| Mark disputed / export | Marks orders `disputed`, freezes points (no refund) and downloads a CSV (order / user / energy / NodeLoc transaction id / time) for escalation |

**Hard limit**: energy was already transferred into the recipient's NodeLoc
account via the official `transfer` API. NodeLoc offers "app balance → user" and
"full refund of a payment order", but **no API to pull energy back from a user's
account**; the site cannot unilaterally recover it. "Refund everything" asks the
counterparty to pay it back — it does not conjure energy back. Each order row also
has **Send payback** (admin issues a payback order on the user's behalf) and
**Confirm recovered** (after the owner recovers energy offline, points are
returned and any pending payback order is closed so nothing is refunded twice).

Two more anti-abuse gates: a **site-wide daily energy cap** (Advanced settings,
default 1000, `0` = unlimited, summed across all accounts, not per user) and a
per-user limit of 5 withdrawals/day. On upgrade, `schema.sql` idempotently seeds
an emergency-stop marker so withdrawals stop immediately **without deleting the
existing toggle value**.

## Admin ♾️ points

Admin points show **only ♾️** on every page, in the admin panel, in orders and in
logs — never a number. The real balance is `100000000000000000000000` points
(10^23), stored as TEXT + BigInt in `admin_points` (SQLite INTEGER is 64-bit and
JS Number has 2^53 precision; neither can hold it). `user_points.points` keeps
the `-1` sentinel so existing "no cost / no grant" checks stay unchanged.

This balance **can actually be exchanged for NodeLoc energy**: withdrawals debit
it precisely with BigInt, failed official transfers roll it back, and refunds /
cancellations credit it through the same helper. No API ever returns the raw
10^23 value; logs record only the delta and start with ♾️.

## Refunding a points → energy exchange (user-operated)

For a completed **points → energy** order, the user taps **"Refund"** in the order
list on `/energy`. The site creates a NodeLoc checkout order in which the user
pays the **same amount of energy back** to the app → after the user confirms at
the official checkout → **the server verifies the signature and queries the order
status** → the original order becomes `refunded` and the points originally
debited are returned in full. Browser redirects and callbacks never ship value,
exactly as for the payment direction.

> Why the energy must be paid back: NodeLoc's native API offers "transfer energy
> from the app balance to a user" (`transfer`) and "full refund of a payment
> order" (`refund`), but **no API to pull energy back from a user's account**.
> The refund loop is therefore completed by the user themselves, not by the site
> owner editing a database.

- Only one live refund order per original order; tapping again returns the same checkout URL
- Refund orders expire after 30 minutes; tap "Recheck" after closing the checkout
- Fees are borne by the payment-app owner; the **original point amount** is returned, never recomputed at a later rate
- An `out` order stuck at `pending` can be **cancelled**: points are restored only when they were debited and never rolled back, so double refunds are impossible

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

**Do I need the merchant id and key?** With **Native**, neither is needed:
both credential sets appear in the app details, but native payments only use the
`pay_` app id + `tk_` token (HMAC-SHA256). The merchant id (e.g. `61`), masked
key, gateway address, endpoint and sign type are **never read** — leaving them
empty, or having already typed `61`, makes no difference. An empty key field is
expected. They are needed only for **EPay-compatible**: click "Show" / "Copy" on
the key row, paste the plaintext into the "EPAY key" field in Site Settings,
fill the pid, and pick the endpoint matching the app details. The key is a
payment credential — **never paste it into a chat, ticket or issue**. The top of
the Site Settings card states which set is read, which is ignored, and what is
still missing for the selected protocol.

**"No payment apps yet" on Energy Planet?** Click **New App** first; no
credentials exist before that, so the page keeps showing "Not enabled".

**The landing page says MD5 — which one do I use?** That is the EPay-compatible
path. Credentials from a newly created app (`pay_` / `tk_`) use the native API;
`pid` + key (MD5) is for existing EPay integrations. Pick one in Site Settings.

**What if the owner hasn't configured it?** Both directions stay off, the page
shows "Not enabled", and the rest of the site is unaffected.
