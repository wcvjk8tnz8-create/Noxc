# Points & Single-Character Pool

> Dashboard points card · registration cost box · check-in ledger
> API: `/api/points/*` · Admin: `/api/admin/users/{id}/points`

## Overview

Noxc keeps **two fully isolated point balances**:

| | Normal points | Short pool |
|---|---|---|
| Used for | Regular domain registration | Single-character domains (e.g. `a.noxc.uk`) |
| Balance table | `user_points` | `short_points` (separate table) |
| Default initial | 100 | **0** |
| How to get | Check-in, showcase, Star, combo reward, redeem codes, energy exchange, admin grant | **Admin grant only** (or a site-wide initial allowance) |
| Ledger | Normal ledger | Separate short-pool ledger |

"Isolated" means **two independent balances, not just separate bookkeeping**.
A single-character domain only checks and debits the short pool; a regular
domain only checks and debits normal points. Balances, ledgers, rejection
refunds and admin statistics never cross: no amount of normal points can buy
a single-character domain, and short-pool points cannot pay for a regular one.

## What counts as single-character

Label length ≤ the "single-character length limit" (default 1, so `a`, `1`).
Per-root price overrides change **the price only**, never the pool: even when
a root is set to 0 points, `a.noxc.uk` still belongs to the short pool
(a zero cost simply produces no debit).

Admins show ♾️ for both pools and never spend or receive either.

## Where short-pool points come from

The default is `0`, so regular users **cannot self-register single-character
domains** by default. Two ways to grant them:

1. **Per user**: Site settings → Users → "Points" → choose
   "Short pool (single-character domains)" → set the final balance or a
   delta → save. The normal-points column is untouched.
2. **Site-wide initial allowance**: Site settings → Points rules →
   "New user short initial points". Changing it does **not** affect existing
   users, nor the normal "initial points" value.

Check-in, showcase reward, Star, combo reward, DC codes and NodeLoc energy
exchange **only credit normal points**. Nothing auto-splits into the short
pool — an automatic ratio would silently turn every reward into purchasing
power for single-character domains.

## DC discount codes

`DC-XXXXXX` belongs to the **normal pool** and offsets regular registrations.
Entering one on a single-character domain is explicitly rejected with
"Single-character domains use a separate short pool; DC codes do not apply",
and the code is never consumed.

## Rejection refunds

When an application is rejected (including AI review), the points are
**refunded to the original pool**. The stored `apply_pool` decides the
destination, and backups carry that column so a restore never cross-refunds.

## FAQ

**I have plenty of points, why can't I register `a`?**
Those are normal points. Single-character domains need short-pool points;
the two balances are not interchangeable. Ask the site owner for a grant.

**Does check-in build up short-pool points?**
No. Check-in only credits normal points.

**Can an admin grant points to themselves?**
Admins are ♾️ in both pools; the admin endpoint rejects adjustments for them.

**Does a backup include short-pool balances?**
The subdomains CSV includes `apply_pool` (so refunds stay correct after a
restore). The users CSV **does not** include `short_points` balances — they
must be granted again after a restore. This is a known limitation, stated
plainly rather than pretending the backup is complete.
