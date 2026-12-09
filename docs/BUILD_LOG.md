# Build log

A running record of how this app was built with Claude Code and the **AWS Agent Toolkit `aws-amplify` skill**. It's kept for the hackathon's requirement to show the skill was installed and used.

## 2026-12-09: Day-one setup

**Tooling**
- Installed AWS CLI 2.43.5 (`brew install awscli`).
- Installed the Agent Toolkit Amplify skill for Claude Code:
  ```
  $ aws agent-toolkit add-skill --skill-name aws-amplify --agent claude-code
    Installed aws-amplify (v3) to Claude Code — ~/.claude/skills.
  $ aws agent-toolkit list-installed-skills --agent claude-code
  { "skills": [ { "agent": "Claude Code", "name": "aws-amplify",
                  "path": "~/.claude/skills/aws-amplify/SKILL.md" } ] }
  ```
- Claude Code picked up the skill without a restart. Every Amplify step below was done with the skill loaded, following its references (`getting-started.md`, `backend-start.md`, `backend-local-setup.md`, `backend-local-run.md`).

**App scaffold** (the skill's "new app" path: framework tool first, then `local init`)
- `npx create-next-app@latest agent-storefront --ts --app --tailwind --eslint --use-npm --no-src-dir --no-cache-components --no-react-compiler --yes`. That gave Next.js 16.5.1 and React 19.3.1.
  - `--no-cache-components`, on the skill's advice: with Cache Components on, those pages render on the server for every request. Prerendered pages save the free Basic plan's compute allowance.
- `aws amplifygen3 local init --type fullstack --app agent-storefront`. This wrote `amplify.jsonc` (deploy with the Next.js adapter, backend on), `migrations/` and `.secrets/`, and installed `@aws-amplifygen3/backend-client-js`, `auth-js`, `postgrest-js` and `db-js`.
- `aws amplifygen3 local run`: local Postgres, auth and Data API in Docker, plus the Next.js dev server.

- The local stack came up: backend (Data API and auth) on `localhost:3001`, Postgres on 5432, the local console on 54323, Mailpit on 8025, and the Next.js dev server on 3000. All of them answered HTTP 200.

**Cloud** (us-east-1)
- `aws login`, then `aws amplifygen3 app list` returned "No apps found" (credentials OK) and `aws amplifygen3 app get --app agent-storefront` returned "not found" (name free).
- Pre-deploy checks from the skill: `npm run build` passed with every route prerendered (static), and `git status --ignored` confirmed `.secrets/`, `amplify.local.json` and `node_modules/` are not uploaded.
- Replaced the create-next-app starter page (Vercel links and logos) with a plain placeholder before the first public deploy.
- `aws amplifygen3 create --name agent-storefront` created the app and its IAM roles, with `preview` and `production` environments.
- `aws amplifygen3 deploy`: the first preview deploy succeeded in 55 s (migrations step 24 s, build 19 s, deploy 9.5 s). The backend came up `READY` with `/health` answering 200, and the site answered 200 at the preview URL. The prerendered page is served by CloudFront with `cache-control: public, max-age=3600`.
- Checked Bedrock for the AI features. In us-east-1, Nova 2 Lite (text, image and video input) is served only through the inference profile `us.amazon.nova-2-lite-v1:0`. The AWS Price List API gives its on-demand price as $0.00033 per 1K input tokens and $0.00275 per 1K output tokens.

**Bedrock and production** (after the owner's go-ahead)
- `aws amplifygen3 integration connect bedrock --name storefront_ai --arn <inference-profile ARN for us.amazon.nova-2-lite-v1:0> --env preview --env production`. Pinning the integration to one model keeps it least-privilege, and it injects `BEDROCK_REGION=us-east-1` and `BEDROCK_MODEL_ID=us.amazon.nova-2-lite-v1:0` at deploy time.
  - The first attempt failed with "Amplify is not available in the us-east-1 Region", even though the app lives there. A `--debug` trace showed the right endpoint answering 404 for the not-yet-created integration. `integration list` worked a minute later, and the retry succeeded. It looks like a transient error that the CLI reported as a region problem.
- The test call (`aws bedrock-runtime converse` with the Nova 2 Lite profile) failed on the account's first call ever: `ThrottlingException: Too many tokens per day`.
  - `aws service-quotas list-service-quotas --service-code bedrock` explained it. Every applied inference quota for Nova 2 Lite on this new account is 0, against AWS defaults of 8,000,000 tokens and 2,000 requests per minute. The other Amazon models are at 0 too.
  - AWS re:Post reports say this is common on new accounts and is fixed through an AWS Support case.
  - The AI features (photo onboarding, `/try`) wait on that. The core booking endpoint doesn't use Bedrock.
- `aws amplifygen3 deploy -e production`: the first production deploy succeeded in 56 s (migrations step 23 s, build 21 s, deploy 9.5 s). Production's own backend came up `READY` with `/health` answering 200, and the site answered 200 at https://agent-storefront.amplify.app.
- Checked with `aws amplifygen3 deployment get --id <id> -e production --output json`: the deployment carries `BEDROCK_MODEL_ID` and `BEDROCK_REGION`. Its runtime session policy allows `bedrock:InvokeModel` and `InvokeModelWithResponseStream` only on the Nova 2 Lite US inference profile and the underlying model in the three US Regions it routes to, plus read-only model listing. Preview picks the integration up on its next deploy.

**Public repo and keep-alive** (after the owner's go-ahead)
- `gh repo create Mocdew/agent-storefront --public --source . --remote origin`. The repo was created empty, so its secrets could be set before the first push. Commits use the GitHub no-reply email.
- `app/api/cron/daily/route.ts` checks `Authorization: Bearer <CRON_SECRET>` with a constant-time compare, then runs `select 1` through `@aws-amplifygen3/db-js` and `pg`. That is the connector the skill's ORM reference gives, and `pg` is in Next 16's default `serverExternalPackages`.
  - Responses carry `Cache-Control: no-store`.
  - Database errors go to the runtime log only, because the response ends up in a public workflow log.
- One random secret (`openssl rand -hex 32`) was piped, never printed, into `aws amplifygen3 var set CRON_SECRET --secret -e preview -e production` and `gh secret set CRON_SECRET`. The URL to ping is a repository secret too (`KEEPALIVE_URL`), so the preview URL isn't published.
- Tests:
  - **Local stack:** 401 with no token or a wrong one, and 200 `{"ok":true}` in 145 ms with the right one.
  - **Preview,** after a 33 s `aws amplifygen3 deploy`: 401 with no token, which also shows `CRON_SECRET` reached the deployment.
  - **The workflow's first manual run** (`gh workflow run keep-alive.yml`) succeeded with `{"ok":true,"ms":755}` from preview, both secrets masked in the log.
- `.github/workflows/keep-alive.yml` runs daily at 06:17 UTC and on demand. Pinging preview is enough to stop the pause, because the service pauses the backend only when none of its branches has been used for 7 days.
- No CLI command reports the compute a build uses. Builds so far took 16 to 21 s.

**Next**
- The owner asks AWS Support to apply the default Bedrock quotas, which are 0 on this new account.
- After the next production deploy (which carries the route; production's `CRON_SECRET` is already set), point `KEEPALIVE_URL` at production so the daily run also alerts if the judged app is down.
- Pick the final name. Then week 1 in PLAN.md: migrations, owner sign-in, the availability engine and the booking page.

## 2026-12-09: Week 1, the booking core

Everything below was done with the `aws-amplify` skill loaded, following its references for each step: `backend-migrations-create.md`, `backend-auth-grants-rls.md`, `backend-auth-policies.md`, `backend-page-with-login.md`, `backend-sdk-client.md`, `backend-sdk-auth.md`, `backend-database-orm.md`, `backend-deploy.md`, `deployment-deploy.md`, `backend-endpoint.md`, `core-var.md` and `isr-cache.md`. Next.js code followed the guides in `node_modules/next/dist/docs/` (AGENTS.md).

**Schema** (`migrations/`, each file made with `aws amplifygen3 local migration create --description ...`)
- Nine migrations: the `btree_gist` and `pg_trgm` extensions; `businesses`, `services`, `weekly_hours`, `time_off`, `bookings` and `agent_events` in `public`; and `book_slot()`.
- Following the skill's rule, each table's own migration grants it, enables row level security and adds owner policies written with `(select auth.uid())`. Owners get column-level insert and update grants, so they can't set ids, owners or creation times. Customers get no table access at all: the public page and the booking API read through server code.
- `bookings` has an exclusion constraint on `(business_id, tstzrange(starts_at, blocked_until))` for pending and confirmed bookings, so two live bookings of one business can never overlap, buffer included.
- `public.book_slot()` is the only way a booking is made. It re-checks every availability rule (published business, active service, lead time, horizon, opening hours and the slot grid, days off, at most 3 live bookings per contact and business in 24 hours) and returns `slot_taken` when the constraint fires. A `request_id` makes retries idempotent. Signed-in users and the anonymous key can't call it (`42501`): the booking API calls it from server code.
- `replace_weekly_hours()` (security invoker) saves an owner's whole week in one transaction.
- Each step was checked with `aws amplifygen3 local migration apply` and `aws amplifygen3 local db lint` (no findings), and the types were regenerated with `aws amplifygen3 local gen-types --output-file lib/db.types.ts`.

**Availability engine** (`lib/availability.ts`)
- A pure function, shared by the booking page, the booking API and the MCP tools to come.
- Daylight saving: turning a local time into an instant is ambiguous when clocks fall back, so the engine and `book_slot()` only ever turn instants into local wall-clock time, which is unambiguous. A start time that doesn't exist is skipped, a repeated one gives two slots, and durations are real elapsed minutes.
- 26 Vitest tests (`npm test`), including the spring and fall changeovers in New York, London, Lord Howe (30-minute shift) and Santiago (changeovers at midnight). Vitest 5 needed `@types/node` 24.

**App**
- `/b/[slug]`: the public booking page, prerendered on its first visit and then served from the ISR cache (`revalidate = 3600`, no Cache Components). It carries schema.org JSON-LD: a LocalBusiness subtype, address, opening hours, an offer catalog and a ReserveAction. The booking form loads open times from `GET /api/slots/<slug>/<service>/<date>` (all parameters in the path, `s-maxage=10`) and books with `POST /api/bookings`.
- `/login` and `/dashboard`: Amplify email and password sign-in, then a static dashboard that calls the Data API with the owner's JWT, so RLS decides what each owner sees. It covers creating the business, the profile and booking rules, services, weekly hours, days off, publishing, and upcoming bookings (confirm, decline, cancel). The backend URL and publishable key are inlined at build in `next.config.ts`, as the skill's recipe says.
- After each save the dashboard calls `POST /api/owner/revalidate` with the owner's JWT. The route reads the business through the Data API as that owner, so RLS proves ownership, then calls `revalidatePath`.
- `npm run build`: `/`, `/login` and `/dashboard` are static, `/b/[slug]` is ISR, and only the API routes run on demand.

**Tests on the local stack** (`scripts/e2e-booking.mjs`, run with `aws amplifygen3 local run` up)
- 33 checks, all passing: publishing and on-demand revalidation, the JSON-LD, open times, the booking rules, idempotent retries, row level security for a second owner and for the anonymous key, and daylight-saving parity. For parity, 96 probes on each of the next spring and fall changeover days confirm that `book_slot()` accepts exactly the times the engine offers.
- **10 simultaneous bookings of one slot through the API: exactly 1 succeeded and 9 got `slot_taken`**, on every run.
- The first run also fired 10 simultaneous `book_slot()` calls on 10 separate database connections, and at least one failed with `40P01 deadlock detected` instead of returning `slot_taken`. Postgres checks an exclusion constraint after inserting the index entry, so two transactions inserting overlapping rows can each wait for the other.
  - The fix is a new migration (applied migrations are never edited). `20261209104742_serialize_bookings_per_business.sql` makes `book_slot()` take a transaction-scoped advisory lock per business before its checks, so racing bookings for one business run one after another. A deadlock that still comes from elsewhere is reported as `slot_taken`. That also keeps the per-contact limit exact when requests race.
  - Three runs since: 1 success and 9 `slot_taken` every time, through the API and straight at the database.
- That first run also caught `/api/owner/revalidate` answering 400 instead of 401 without a token. Fixed.
- A browser pass in the Claude desktop app's built-in browser covered the whole flow: sign up, create a business, add a service, set hours, publish, book as a customer, see the booking in the dashboard, reload and stay signed in, sign out, get redirected from `/dashboard`, see a clear message for a wrong password, then sign in again.
  - It found two layout bugs, both fixed: the hours editor's time inputs stretched full width, and the day picker's header wrapped on a 375 px phone.
- Test owners were made with `example.com` addresses and deleted afterwards with `aws amplifygen3 local backend user delete --email <email> --yes`. The tests delete their businesses themselves (bookings cascade). No test data was left.

**Preview** (us-east-1)
- `aws amplifygen3 var set SITE_URL <preview URL> -e preview`, so the JSON-LD has absolute URLs. Preview deployments don't get `AMPLIFY_APP_URL`; production does. The URL came from `aws amplifygen3 env get --env preview` and is kept out of the repo, as on day one.
- Added `.amplifyignore` so the upload leaves out `.impeccable/`, a local design-tool cache that git ignores only through `.git/info/exclude`. The skill names `.gitignore` and `.amplifyignore` as the files the upload reads.
- `aws amplifygen3 deploy`: succeeded in 51 s (migrations 12 s with 9 applied, build 23 s, deploy 12 s). The backend was `READY` and `/health` answered 200. `aws amplifygen3 migration list --env preview` shows 9 applied and 0 pending, and `aws amplifygen3 db lint --env preview` found nothing. Its plpgsql function-body checks were skipped because `plpgsql_check` isn't installed there; the catalog and security checks ran.
- `scripts/e2e-booking.mjs` against preview, with the deployment's `AMPLIFY_BACKEND_URL` and publishable key from `aws amplifygen3 deployment get`: all 32 checks passed. The 10-connection database race only runs locally. This includes the 10 simultaneous bookings (1 success, 9 `slot_taken`) and both daylight-saving days. The two test owners were deleted with `aws amplifygen3 backend user delete --env preview --email <email> --yes`, and `aws amplifygen3 db query --env preview` showed 0 businesses and 0 bookings left.
- `scripts/edge-cache-check.mjs` (PLAN.md risk 3) against preview:
  - **Slot list:** each copy of the `s-maxage=10` response was served for 10 s: `age` climbed to 5, then reset when the copy expired. `x-cache` said `Miss from cloudfront` every time, so the copy is kept by a cache behind the edge location. A time just booked can therefore stay listed for up to 10 s; in this run it was still listed 4 s after the booking and gone 8 s after. Choosing it in that window gets `slot_taken` with the nearest open times, so that's acceptable.
  - **Booking page:** after an owner's save and `revalidatePath`, the first visit still got the old page (`age: 2`), and the next one, 2 s later, got the new page. That fits Next 16's docs, which say a route handler's `revalidatePath` revalidates the path on its next visit.
  - Its test owner was deleted the same way.

**Production** (after the owner's go-ahead)
- The week-1 commits were pushed to `origin` first. The push started nothing: the only workflow runs on a schedule, and the Amplify app isn't connected to the repository.
- Before deploying: production had no app tables, and all 9 migrations only add objects, so no `db dump` was needed. The serving deployment, `ouiwxob09k`, was noted in case the site had to roll back.
- `aws amplifygen3 deploy -e production`: succeeded in 44 s (migrations 9.7 s with 9 applied, build 23 s, deploy 8.3 s). The backend was `READY`, and `/health` and the site answered 200. `aws amplifygen3 migration list --env production` shows 9 applied and 0 pending, and `aws amplifygen3 db lint --env production` found nothing.
- Production needs no `SITE_URL`: its deployments get `AMPLIFY_APP_URL`, which `lib/server/site.ts` reads first.
- Checks that need no test account:
  - `/`, `/login` and `/dashboard` answer 200, and an unknown booking page answers 404.
  - The slots API answers 404 with `no-store` for an unknown business. The booking API answers 400 to an empty body, and the revalidate and cron routes answer 401 without a token.
  - The login page's JavaScript carries the production backend URL.
  - The backend's CORS preflight allows the production site's origin, with credentials, for sign-in and the Data API, and allows no other origin. The skill notes that each deploy tells the backend its environment's own domains.
  - The login page loads in the built-in browser with no console errors.
- No test owner was created in production.
- After the owner's go-ahead, `KEEPALIVE_URL` was set to the production URL (`gh secret set`). The daily keep-alive now pings the live app, so its run fails if production is down. Pinging any one environment keeps the whole backend awake, preview's included.
  - A manual run (`gh workflow run keep-alive.yml`), started 3 s after the change, returned `{"ok":true,"ms":447}`. That also shows production's `CRON_SECRET` matches the repository's.

**Open items**
- The auth `appName` is still unset, so the sign-in service shows users "App" as the app's name. It waits on the final product name.
- The booking API has no per-IP rate limit yet; there is only the per-contact limit in `book_slot()`.
- Customers can't yet manage or cancel a booking themselves; that is week 2. Owners can confirm, decline and cancel.
- The first visit to the booking page after an owner's save shows the old version once. Requesting the page right after revalidating might absorb that visit; not tried yet.
- The dashboard manages one business per owner (the first one created).
- The days-off editor blocks whole days only, though the table takes any time range.
