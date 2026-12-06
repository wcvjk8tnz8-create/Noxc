# Accounts & quota

## Points

Configurable in "Site settings → Points rules". Defaults:

| Item | Value |
|---|---|
| Daily check-in | +30 |
| New user | 100 |
| Regular domain | −60 |
| Single-character domain | −300 |

All in-page descriptions are served by `/api/config`, so changing the setting never leaves stale numbers behind. Admins and unlimited (`-1`) accounts are exempt; points cap at 10000.

## Earning quota

- **Bind NodeLoc**: +5 once per account
- **Bind GitHub and star the project**: +5 once, verified live against GitHub
- **Showcase a domain**: first time you enable showcase on an approved domain → **+6000**, once per account, not revoked on disable

Bind / unbind from the profile page. Third-party login requires admin-configured app credentials.

## Per-suffix registration limits

Admins can cap registrations per person per root domain, e.g. `meoy.top:1`, `noxc.uk:-1` (unlimited). Releasing a domain does not refund the counter, and **users who registered before the feature launched are unaffected**.

## Alternate domains & OAuth

The site may be reachable on several domains (main domain + alternates).
Configure **one OAuth app per domain** under Site settings → Third-party login:

| Domain | GitHub OAuth App | NodeLoc app | Callback URL |
|---|---|---|---|
| Main | default Client ID / Secret | default pair | `https://<main>/oauth/github/callback` |
| Alternate A | A's own pair | A's own pair | `https://<A>/oauth/github/callback` |
| Alternate B | B's own pair | B's own pair | `https://<B>/oauth/github/callback` |

(NodeLoc uses `/oauth/nodeloc/callback`.)

**Why**: an OAuth app has a fixed registered callback URI. With a single pair,
starting a login on an alternate domain sends the code back to the main domain
while the one-time `state` cookie stays on the alternate — they no longer match.
Generating the callback from the current host instead gets rejected because that
URI is not registered. Now the current host selects its own pair, so
origin = callback host = cookie host, and the session lands on the URL you opened.

- An unconfigured domain gets an explicit "no matching OAuth app" message;
  it **never silently falls back** to the main domain's pair.
- **Identity is still merged**: bindings are keyed by the provider's stable id
  (GitHub user id / NodeLoc uid), so switching domains never creates a second account.
- The admin UI returns only masked secrets; leaving a secret blank keeps the old one,
  and deleting a row removes that pair.
- Callbacks must be `https`, use the fixed path, and match the pair's host;
  invalid entries are rejected on save.
- Configuring only alternate pairs (no default pair) works — the login button still shows.

Profiles are stored as JSON in `settings`; **no schema change, no extra D1 init**.

## Email & login

- Email codes for sign-up, email change and password change (no old password required)
- NodeLoc login reads the real email instead of generating a random `@oauth.local` placeholder
- Addresses like `ns1/ns2.dnshe.com` are no longer mistaken for an "edu" registration bypass

## Bans

Banned accounts cannot return through third-party login. Appeals go through the [report channel](https://nic.299282.xyz/report) or the contact details in the site announcement.
