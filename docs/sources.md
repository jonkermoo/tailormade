# Job sources: access rules and terms

Owner: Joshua Okeke. Checked against the official pages on **Dec 7, 2026**. Terms can change, so recheck before reusing this outside the class.

TailorMade does the following with job data:

- crawls postings once a day with official APIs only (no scraping). Live today: Greenhouse and Lever. Adzuna and USAJOBS: the fetchers are written (`worker/crawler/sources.py`) but wait on API keys, so nothing from them is stored yet;
- stores them in Azure SQL (`jobs` plus `job_sources`);
- scores them against users' saved filters;
- shows them to signed-in users, with a link back to the original posting.

It's a non-commercial class project: no ads, no fees, no reselling.

## Summary

| | Adzuna | USAJOBS | Greenhouse Job Board | Lever Postings |
|---|---|---|---|---|
| Key needed to read jobs | Yes (free sign-up) | Yes (free sign-up) | No | No |
| Published rate limit | Not public (shown in your account dashboard) | No request rate; max 500 rows per page, 10,000 rows per query | Not published ("may be rate limited") | Not published for reads (2 per second for application POSTs only) |
| Attribution | **Required:** "Adzuna" label/logo linked to Adzuna on every advert | Encouraged, not required; don't imply OPM endorsement | None stated | None stated |
| Storing postings | Not explicitly addressed; delete all Adzuna data if access ends; no reselling | **Explicitly allowed** (copy, store, reformat) | Not addressed | Not addressed |
| Link back | Each result has a `redirect_url` | Encouraged: link the current official announcement | `absolute_url` | `hostedUrl` |

**Bottom line:**

- **USAJOBS** is the clearest: storing and reusing the data is allowed.
- **Adzuna** is the strictest: attribution is mandatory and use is limited to personal or academic purposes. Our use fits, as a student academic project.
- **Greenhouse and Lever** publish no terms for their public read endpoints. These are the employers' own public job boards, built to be read by other sites. We store only what's needed for the feed and always link back to the employer's posting.

## Adzuna

- **Access:**
  - Register at developer.adzuna.com for an `app_id` and `app_key`, sent as query-string parameters. No payment details are needed.
  - Adzuna decides who gets access and can revoke it.
  - Each person gets one account: running several accounts counts as misuse.
- **Rate limits:**
  - No numbers on the public pages; the limits are shown in your account and can change.
  - The free tier is described as being for evaluating the API.
  - We crawl once a day with a handful of searches, far below any reasonable limit.
- **Attribution (required):**
  - Every advert shown must carry an "Adzuna" label or logo, at least 116 × 23 px, linked to the Adzuna site for that country. Logos are on Adzuna's press page.
  - Academic work should credit "The Adzuna API" with a link.
  - There's a separate rule for Adzuna salary estimates; we don't use them.
- **Storing postings:**
  - The terms have no explicit caching or retention clause.
  - If access ends, all data obtained from Adzuna must be removed right away.
  - Reselling the data isn't allowed without a written agreement.
- **Allowed uses:** personal job search, publishing Adzuna listings, and personal and academic research. Commercial, government or academic *organisations* get a 14-day trial and then need a licence. A student class project is personal or academic use, but that's our reading, not a ruling from Adzuna.
- **Also:**
  - Don't contact the employers or content providers behind the listings through the API data.
  - Terms can change at any time, and the page shows no version date.
- **Links:**
  - [Terms of service](https://developer.adzuna.com/docs/terms_of_service)
  - [API overview](https://developer.adzuna.com/overview)

## USAJOBS (U.S. Office of Personnel Management)

- **Access:** request a key at [developer.usajobs.gov/apirequest](https://developer.usajobs.gov/apirequest/). Every Search API call needs three headers:
  - `Host: data.usajobs.gov`
  - `User-Agent`: the email the key was requested with
  - `Authorization-Key`: the key

  The code-list endpoints need no key. Never share the key; it lives in app settings, not in git.
- **Rate limits:**
  - No requests-per-minute figure is published.
  - Search returns at most 500 rows per page and 10,000 per query.
  - OPM may set quotas without notice, and getting around limits is forbidden.
- **Attribution:**
  - Encouraged, not required: name USAJOBS as the source and say the product isn't endorsed by OPM.
  - Don't use official seals or logos, and don't imply government affiliation.
- **Storing postings:**
  - Allowed. Public data may be copied, stored, reformatted and reused for commercial or non-commercial purposes, with no prior approval needed.
  - OPM encourages linking to the current official announcement and showing the date the data was retrieved.
  - Don't present modified data as official.
  - Data is provided as-is, so listings can go stale; the official announcement is the authority.
- **Also:**
  - Don't claim an application went through USAJOBS when it didn't.
  - Continuing to use the API after a notified change means accepting the new terms.
- **Links:**
  - [Developer home](https://developer.usajobs.gov/)
  - [Authentication](https://developer.usajobs.gov/guides/authentication)
  - [Rate limiting](https://developer.usajobs.gov/guides/rate-limiting)
  - [API terms of service](https://developer.usajobs.gov/guides/terms-of-service)

## Greenhouse Job Board API

- **Access:**
  - Public and read-only, with no key: `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs`. Add `?content=true` for the full description. Our crawler doesn't add it yet, so Greenhouse jobs are stored without a description.
  - You need each company's `board_token`, the slug of its job board.
  - Only the application-submission POST needs a key, and we don't use it.
- **Rate limits:** not published. The docs only say requests may be rate limited for security and traffic reasons. One daily crawl per board is light.
- **Attribution:** none stated.
- **Storing postings:**
  - Not addressed; we found no API-specific terms page.
  - The postings belong to each employer and are published on their public job boards.
  - We store the fields the feed needs and link every job to its `absolute_url` (the employer's posting).
- **Links:**
  - [Job Board API docs](https://docs.greenhouse.io/job-board.html) (the old developers.greenhouse.io/job-board.html redirects here)
  - [Developer site](https://developers.greenhouse.io/)

## Lever Postings API

- **Access:**
  - Public and read-only, with no key: `GET https://api.lever.co/v0/postings/{site}?mode=json`, or `api.eu.lever.co` for EU accounts.
  - Paging uses `skip` and `limit`, over HTTPS only.
  - A key is needed only for the apply POST, which we don't use.
- **Rate limits:** only published for application POSTs: more than 2 per second gets a 429. No limit is published for reads.
- **Attribution:** none stated. Lever calls sending candidates to its hosted application form (`applyUrl`) a best practice, which is what our link-back does.
- **Storing postings:**
  - Not addressed.
  - The README presents the API as a way to build a job site, and notes that published jobs may be scraped by third parties.
  - The repository shows no license, and third-party clients aren't endorsed by Lever.
  - We link every job to its `hostedUrl`.
- **Links:** [Postings API README](https://github.com/lever/postings-api)

## What we do to stay within the terms

1. **Official APIs only**, no HTML scraping. Keys live in app settings or Key Vault and never in git.
2. **One crawl a day** (timer at 13:00 UTC), with small page sizes, well under every limit.
3. **Every job links back** to the original posting (`job_sources.url`). Applications happen on the employer's site, not ours.
4. **Adzuna attribution:** jobs whose source is Adzuna show an "Adzuna" label/logo (≥ 116 × 23 px) linking to adzuna.com. *(Frontend handoff: see below.)*
5. **USAJOBS:** the footer says job data comes partly from USAJOBS and that TailorMade isn't endorsed by OPM. We never modify listing text and present it as official.
6. **Store only what the feed needs:** title, company, location, description, posted date and URL. No reselling, no sharing the data outside the app.
7. **If a source revokes access,** we delete its rows: `DELETE FROM job_sources WHERE source = '<source>'`, then remove jobs left with no source.
8. **Non-commercial class project:** no ads and no fees. If TailorMade ever became a product, Adzuna would need a commercial licence, and Greenhouse and Lever should be asked directly.

## Open items

- Adzuna's actual free-tier quota: check the account dashboard once signed in (it isn't public).
- Neither Greenhouse nor Lever publishes terms for their public read APIs. The "store and link back" approach above is reasonable practice, not something they confirm in writing.
