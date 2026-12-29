> 🧠 **Obsidian Hub**: [[_Brain/Projects/Projects-for-Friends|Projects-for-Friends]] · [[Projects-for-Friends/CONTEXT|Projects-for-Friends/CONTEXT.md]]

# Same-Session IG Web API Inside Persistent Playwright Browser

We drive Instagram's same-origin Web API (`web_profile_info` polling and `/api/v1/web/comments/<media_id>/add/`) from inside an authenticated Playwright persistent Chromium **Buyer Session**, with automatic DOM-typing fallback and `400–800ms` staggered dispatch across multi-post bursts. This achieves ~150–300ms comment latency while inheriting a real browser's cookies, TLS fingerprint, CSRF headers, and interactive UI so the user can sign in once without storing raw passwords and manually handle any 2FA or security checkpoint when a **Safety Halt** fires.

## Considered Options

- **Unofficial mobile private API (`instagrapi`)**: Rejected because aggressive profile polling and request signing carry severe ban/checkpoint risk and poor interactive recovery when Instagram challenges the session.
- **Playwright DOM navigation and typing only**: Rejected as the primary path because full page reloads and DOM renders add ~1.5–3s of latency per post, losing competitive drops; kept strictly as a fallback if the web comment endpoint fails unexpectedly.

## Consequences

- Instagram web API payload shapes or CSRF header requirements may change over time, so all web API calls must be isolated behind a single replaceable Instagram adapter seam with DOM fallback and immediate **Safety Halt** on HTTP `429`, login redirects, or checkpoint responses.
- The tool never attempts to bypass CAPTCHAs or security challenges automatically.
