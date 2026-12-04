# ets.xyz

The ETS hub page: what ETS is, links to Tagscan, t4.ag and the repo, and an email signup.

## Environments

| Deployment | `NEXT_PUBLIC_SITE_ENV` | Behaviour |
|---|---|---|
| https://ets.xyz | unset | Email signup writes to Supabase; indexed |
| https://staging.ets.xyz | `staging` | Signup form replaced by a note, `/api/subscribe` returns 503, `noindex` |

Signup and keepalive fail closed (503 / 401) when `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY` or `CRON_SECRET` are missing. See
`.env.local.example` and `EMAIL_SETUP.md`.

GA4 (`NEXT_PUBLIC_GA_MEASUREMENT_ID`, set on project `site`, Production only)
is tagged only on a Vercel production deployment that is not staging: a valid
`G-` id, `VERCEL_ENV=production` and `NEXT_PUBLIC_SITE_ENV` not `staging`.
`site-staging` builds `main` as production, so the staging check is what keeps
staging.ets.xyz tag-free. See `lib/analytics.ts`.
