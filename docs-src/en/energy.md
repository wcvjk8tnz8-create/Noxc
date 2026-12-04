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

1. Create a payment app at `https://www.nodeloc.com/payment/applications`
   (trust level ≥ Silver, admin approval required).
2. Save the **Payment ID** (`pay_…`) and the **native interface token** (`tk_…`, shown once).
3. Set the app callback URL to `https://<your-site>/api/energy/callback` (HTTPS, public).
4. Fill both fields in Site Settings, enable the directions you want, and save.
   The panel shows the generated callback URL and order statistics.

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

**What if the owner hasn't configured it?** Both directions stay off, the page
shows "Not enabled", and the rest of the site is unaffected.
