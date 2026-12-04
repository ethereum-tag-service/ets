<!-- last-verified: 2026-11-25 -->
# ets.xyz release flow

The public site (`apps/site`) has a staging hostname that tracks `main` and a
production hostname that serves a deliberately promoted deployment. This
follows the repo's main-only model: no release branch, promotion by SHA.

| Hostname | Vercel project | Serves | Secrets |
|---|---|---|---|
| `https://staging.ets.xyz` | `site-staging` | every push to `main` | none |
| `https://ets.xyz` | `site` | the deployment last promoted | Supabase, Discord webhook, cron secret |

## How it works

- **`site-staging`** builds only `main`. Its ignored-build-step command
  `[ "$VERCEL_GIT_COMMIT_REF" != "main" ]` skips every other branch. It sets
  `NEXT_PUBLIC_SITE_ENV=staging` and holds no production secrets: the email
  signup can't write to the real list from staging, and the keepalive cron
  gets a 401 there.
- **`site`** still builds every push (production for `main`, previews for
  PRs), but "Auto-assign Custom Production Domains" is off
  (`autoAssignCustomDomains: false`). A new `main` build doesn't change what
  `ets.xyz` serves until it is promoted.
- `blog.ets.xyz` and `app.ets.xyz` redirect to `ets.xyz`.
  `stage.ets.xyz` (bound to the deleted `stage` branch) was removed on
  2026-11-25.

## Release

1. Merge to `main`. Check `https://staging.ets.xyz`.
2. Find the `site` production deployment for the same commit SHA:

   ```bash
   with-secrets ets -- vercel ls site --scope ethereum-tag-service
   # or: GET /v6/deployments?projectId=site&target=production
   ```

3. Promote it (no rebuild):

   ```bash
   with-secrets ets -- vercel promote <deployment-url> --scope ethereum-tag-service
   # or: POST /v10/projects/site/promote/<deploymentId>
   ```

4. Confirm `https://ets.xyz` serves it, and that `autoAssignCustomDomains`
   is still `false` on `site` (Vercel can re-enable it after a rollback is
   undone).

Rollback is the same promote call with the previous deployment.
