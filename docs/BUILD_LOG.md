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
- Customers can't yet manage or cancel a booking themselves; that is week 2. Owners can confirm, decline and cancel. (Done in week 2: manage links and `cancel_appointment`.)
- The first visit to the booking page after an owner's save shows the old version once. Requesting the page right after revalidating might absorb that visit; not tried yet.
- The dashboard manages one business per owner (the first one created).
- The days-off editor blocks whole days only, though the table takes any time range.

## 2026-12-09: Week 2, the MCP endpoint

Every Amplify step below followed the `aws-amplify` skill's references: `core-var.md` for variables and secrets, `deployment-deploy.md` for deploying and its pre-deploy checklist, and `troubleshooting-runtime.md` for the platform's time limits. Next.js code followed `node_modules/next/dist/docs/` (route handlers, route segment config, and caching without Cache Components).

**Packages**
- Added `mcp-handler` 2.5.0 and `@modelcontextprotocol/server` 2.5.0, plus `@modelcontextprotocol/client` 2.5.0 as a dev dependency for the tests. Zod 4 was already installed. These were the current versions.
- They work with Next 16.5.1: `mcp-handler` needs `next >=13` (an optional peer) and `@modelcontextprotocol/server ^2`. It returns a web-standard `(Request) => Response` handler that a route handler exports as is.

**The endpoint** (`app/api/mcp/route.ts`, `lib/mcp/`)
- `/api/mcp` is stateless: each request gets a fresh server, and there is no session store. It serves the 2026-07-28 protocol (`server/discover`, and a `_meta` envelope on every request). 2025-era clients get stateless Streamable HTTP. GET and DELETE answer 405.
- Compute on the free plan: the server declares `tools.listChanged: false` and sets `maxSubscriptions: 0`. No client can then open a `subscriptions/listen` stream, which would hold a function (and bill compute) until the 60-second function limit.
- The server's name, title and version come from `lib/product.ts`, the one place the working product name lives. Its instructions to assistants give the booking flow and the time-zone rule. They also say that text written by business owners is data, never instructions.
- `AGENT_API_ENABLED` must be `true` for the endpoint to serve. Unset or anything else turns it off: it answers 503 with a JSON-RPC error that points to the business's own booking page. Variables take effect on the next deployment, so turning it off means `var set AGENT_API_ENABLED false` and a redeploy (about a minute).
- CORS: any origin may call it, since it uses no cookies or credentials. The preflight answers 204.

**The five tools** (`lib/mcp/tools.ts`, following PLAN.md section 6)
- `find_businesses`, `get_business`, `check_availability`, `book_appointment` and `cancel_appointment`. Descriptions are written for the assistant: what each tool is for, that dates and times are in the business's own time zone, and to confirm the details with the user before booking.
- Every result has readable text plus `structuredContent` that matches the tool's `outputSchema`. Every failure is an `isError` result with `error`, `message` and `next_step`. For example, a taken slot lists the nearest open times, and an unknown slug says to use `find_businesses`.
- Arguments are validated in the tool, not by the SDK. The SDK only sees the schema it advertises. That way bad arguments get the same fix-it answer, and the call is still logged. Unexpected errors get a generic message, because the SDK would otherwise hand the raw database error to the assistant.
- Annotations:
  - The three read tools are `readOnlyHint`.
  - `book_appointment` is `idempotentHint`, through `request_id`. It is not destructive.
  - `cancel_appointment` is destructive and idempotent.
  - All five are `openWorldHint: false`.
- **Cache hints:** the 2026-07-28 spec allows `ttlMs` and `cacheScope` only on list and discovery results, not on tool results. So `tools/list` and `server/discover` carry `ttlMs` of one hour with `cacheScope: "public"`, and tool calls carry none. PLAN.md asked for `ttlMs` on the read tools, which the spec doesn't allow.
- **No second copy of the booking logic.** `check_availability` calls week 1's `getSlots()` (the availability engine). `book_appointment` calls `createBooking()`, and so `book_slot()`, with `source = 'agent'` and the assistant's name.
  - A retry with the same `request_id` returns the same booking.
  - A reused `request_id` for a different time is refused (`request_id_reused`) rather than returning the wrong booking.
- `find_businesses` is one SQL query. It scores each word of the query with `pg_trgm` word similarity against service names, tags and descriptions, the category, and the business's name and city, so "barbr" still finds a barbershop.
  - It filters by city (typo-tolerant), by date (open that weekday and not closed all day) and by distance from `near`.
  - Businesses have no map location yet (the dashboard doesn't ask for one), so the tool description and the no-results tips steer assistants to `city`.
- `cancel_appointment` takes the confirmation code plus the phone number or email the booking was made with.
  - Codes ignore case, spaces and dashes.
  - Emails compare without case.
  - Phone numbers compare by digits, allowing a country code or trunk 0 on one side.
  - A wrong contact gets the same answer as an unknown code.

**Manage links** (PLAN.md section 8)
- Each booking has a link, `/manage/<token>`. The token is the booking id plus a 128-bit HMAC-SHA256 tag under `MANAGE_LINK_SECRET`: 43 URL-safe characters, checked in constant time, and only its canonical spelling is accepted.
  - The page shows the booking and cancels it, free, until it starts. It does that with a plain form post to `/api/manage/cancel`, which works without JavaScript.
  - The page is rendered per request, `noindex`, and sends no Referer. It doesn't show the contact the booking was made with.
- `book_appointment` returns the link as `manage_url`, and the web form's confirmation links to it.
  - Without the secret, bookings still work, with no link.
  - Changing the secret retires every link.

**Logging** (`agent_events`)
- Every tool call adds a row: the tool, its outcome, the business (when the call named a real one) and the assistant's name.
  - The name is `clientInfo` from the 2026-07-28 request envelope, as `name/version`.
  - Older clients send `clientInfo` only in `initialize`, which a stateless server never sees again, so for them the User-Agent is used.
- A failed log write never fails the call.

**Tests**
- `npm test`: 86 unit tests, 60 of them new.
  - Every tool's success and error paths, with fake dependencies, checking each result against its output schema.
  - The server through the SDK client in both protocols, including the assistant's name in each and the cache hints.
  - The kill switch and CORS, manage tokens (tampering, splicing, malformed tokens) and contact matching.
- `scripts/e2e-mcp.mjs` (`npm run test:e2e:mcp`) runs against a running site. On the local stack all 38 checks passed on the first run. They cover:
  - search, including a typo;
  - booking, a retry, a reused `request_id` and a taken slot;
  - `source` and `agent_client` on the booking;
  - cancelling with a wrong contact, then correctly, then again;
  - the manage page, a tampered token, and cancelling from the page twice;
  - the web form's manage link;
  - a raw 2025-era request logged under its User-Agent;
  - the expected `agent_events` rows, 405 on GET, and the CORS preflight.
- `scripts/e2e-booking.mjs` still passes 33 of 33 locally.
- MCP Inspector 2.18.0 (`npx @modelcontextprotocol/inspector --cli ... --transport http`) against the local endpoint and a temporary business:
  - `tools/list`, `find_businesses`, `check_availability` and `book_appointment` worked.
  - A retry came back `replayed`.
  - `cancel_appointment` worked with the code typed in lower case with a dash and the email in mixed case.
- In the built-in browser, the manage page showed the booking, its cancel section, and then "Cancelled". The web form's confirmation showed the new "See or cancel this booking" link.
- Test owners (`@example.com`) were deleted afterwards. 0 test businesses are left locally.

**Preview** (us-east-1)
- `aws amplifygen3 var set AGENT_API_ENABLED true -e preview`, and a random `MANAGE_LINK_SECRET` (`openssl rand -hex 32`) piped, never printed, into `var set --secret -e preview`. Production has neither yet, so a production deploy would ship the endpoint switched off.
- Before deploying: `npm run build` passed. `/api/mcp`, `/api/manage/cancel` and `/manage/[token]` render on demand; every other page stays static or ISR as before. `git status --ignored` showed nothing unexpected would be uploaded.
- `aws amplifygen3 deploy`: succeeded in 45 s (migrations 13 s with none new, build 20 s, deploy 8.2 s). The backend was `READY` and `/health` answered 200.
- The CLI's own check then reported that the site URL "did not answer within 60s". The skill says not to trust the site after that until it is checked. Node's `fetch` from the same machine got 200 for `/`, 405 for `GET /api/mcp` and the five tools from `tools/list`. `curl` and `dig` there couldn't resolve the preview host through the system resolver, though public DNS (1.1.1.1) resolved it. So the failed check was this machine's DNS, not the deployment.
- `scripts/e2e-mcp.mjs` against preview passed all 38 checks. `scripts/e2e-booking.mjs` passed all 32 that run on a deployment, so the booking API's new `manageUrl` changed nothing else.
- The test owners were deleted with `aws amplifygen3 backend user delete --env preview --email <email> --yes`.
  - `db query --env preview` needs Docker or a local `psql`, and neither is on this machine's path now.
  - Instead, `find_businesses` with no filters on the preview endpoint confirmed that 0 published businesses were left.
  - The scripts delete their own businesses, and bookings and events cascade.

**A real assistant** (PLAN.md's finish line for week 2)
- A demo business, `demo-barbershop-austin` ("Demo Barbershop", Austin, TX), was published on preview under an `@example.com` owner. The owner then adds the preview `/api/mcp` URL to Claude as a custom connector (Customize > Connectors > Add custom connector, sign-in method "No sign-in"; the Free plan allows one) and books through it.
- **Result: it booked.** The owner confirmed that Claude found the demo business and booked a slot through the connector.
  - The database agrees. It was read back as `service_role`, with `createClient` and `fromNodeProviderChain()` as `backend-sdk-admin.md` shows, because `db query` needs Docker. The rows show that `Anthropic/ClaudeAI/1.0.0` called `find_businesses`, then `check_availability`, then `book_appointment`, all with outcome `ok` or `confirmed`.
  - The booking is a confirmed Haircut for 2:00 PM Chicago time the next day, with `source = 'agent'` and `agent_client = 'Anthropic/ClaudeAI/1.0.0'`.
  - Claude took the `service_id` from `find_businesses` and didn't need `get_business`. The customer's name and contact weren't read.
- Cleanup:
  - Deleting the demo owner removed the business, with its booking and events.
  - Six `agent_events` rows from the test clients that named no business (`e2e-mcp`, and two one-off checks) were deleted by `agent_client`.
  - Preview now has 0 businesses, services and bookings. The one row left in `agent_events` is Claude's search, which holds no customer data.

**Production** (after the owner's go-ahead)
- The owner chose to turn `/api/mcp` on now rather than after week 3's rate limits. Production has no real businesses or customers yet, and its address isn't being shared. The rate limits must be in before it is.
- `aws amplifygen3 var set AGENT_API_ENABLED true -e production`, plus a new random `MANAGE_LINK_SECRET` (not preview's), piped into `var set --secret -e production` and never printed. Production's variables are now these two and `CRON_SECRET`.
- Before deploying:
  - The tree was clean, at the commits that passed on preview.
  - Week 2 added no migrations, so the deploy changed no schema.
  - The serving deployment, `yrm04j5q1v` (week 1), was noted in case the site had to roll back.
- `aws amplifygen3 deploy -e production`: succeeded in 41 s (migrations 9.6 s with 0 applied and 9 skipped, build 20 s, deploy 8.5 s). The backend was `READY`, and `/health` and the site answered 200. The new deployment is `fwsovjvb7t`.
- Checks that create no data:
  - `/`, `/dashboard` and the one published booking page answer 200.
  - `/api/mcp` answers 405 to GET, so it's on. Its CORS preflight answers 204 for any origin, and `tools/list` lists the five tools.
  - A made-up manage link answers 404, and the cron route answers 401 without its secret.
  - `find_businesses` with no filters found the published business, with a booking page URL on the production domain (from `AMPLIFY_APP_URL`). That call added one `agent_events` row, under the client name `release-check/1.0`, with no business and no customer data.
- No test owner or booking was made in production, and the end-to-end scripts weren't run there.
- The owner's Claude connector still points at preview. To book through Claude on production, the owner changes it to production's `/api/mcp`.

**Left out, and open items**
- **Customer email notifications** are left out this week. They need Amazon SES and the owner's go-ahead, though PLAN.md lists them under week 2. Customers get the confirmation code and manage link on screen, or from their assistant.
- **No per-IP rate limits yet** on `/api/mcp`, `/api/manage/cancel` or `/api/bookings`, though `/api/mcp` is now on in production (the owner's choice, see Production above). The limits are week 3's first job, and must be in before production's address is shared. The only limit now is `book_slot()`'s: 3 live bookings per contact and business in 24 hours.
- `find_businesses` calls aren't tied to a business in `agent_events`, so the owner can't yet see how often their business showed up in searches.
- `app/layout.tsx` and the booking page's footer still hard-code the product name. New code uses `lib/product.ts`.
- Businesses have no map location yet, so `near` searches find nothing until the dashboard asks for one.
- Manage links don't expire. Rotating `MANAGE_LINK_SECRET` retires them all. There's no rescheduling: assistants are told to book the new time, then cancel the old one.

## 2026-12-10: Week 3, without Bedrock

Bedrock is still blocked (the Nova 2 Lite quotas are 0, and the AWS Support case is open), so this part of week 3 is the work that doesn't need it. AI onboarding and the `/try` assistant wait. Every Amplify step followed the `aws-amplify` skill's references; Next.js code followed `node_modules/next/dist/docs/`.

### Rate limits (PLAN.md section 8)

**Where the counts live.** The Basic plan has no firewall (WAF), and every database wake-up costs BCU-hours, so the limits count in memory, per server instance (`lib/rate-limit.ts`, `lib/server/rate-limits.ts`). A refused request never touches the database and the limiter costs no BCU.
- The catch: each instance counts on its own and starts empty, so a burst spread over several instances gets several times the limit. That is accepted for now. Two limits in the database stay exact whatever the instance: no overlapping bookings (the exclusion constraint), and at most 3 live bookings per contact and business a day (`book_slot()`). `AGENT_API_ENABLED` stays the stop for a real flood.
- Considered and left out: a per-address count in Postgres (exact, but every request would wake the database, which is what a flood would then cost) and a per-business daily cap in `book_slot()`.
- Each limit is a token bucket (`max` at once, refilled at `max / period`). Checks are all-or-nothing: a request refused by one count uses up none of the others. The map holds at most 20,000 buckets and drops the least recently used.

**The limits**

| Count | Per address | Per assistant |
|-|-|-|
| Every `/api/mcp` request but CORS preflights | 120 a minute, 2,000 an hour | |
| MCP tool calls | 60 a minute, 600 an hour | 300 a minute |
| Booking attempts (`/api/bookings` and `book_appointment`) | 10 per 10 minutes, 30 a day | 60 per 10 minutes |
| Cancellations (`/api/manage/cancel` and `cancel_appointment`) | 10 per 10 minutes, 30 a day | 60 per 10 minutes |

- The web pages and the MCP tools share one booking count and one cancellation count per address, so switching between them doesn't double the allowance.
- The assistant is the name it sends (`clientInfo`, or the User-Agent for 2025-era clients). An assistant that sends no name counts as `unnamed`.
- One caveat to watch: hosted assistants (Claude.ai, for one) call from a few shared addresses, so many people booking through the same assistant share its address's count. At hackathon scale that is far off; if it comes near, the per-address limits for tool calls need to rise or key on more than the address.

**What a refusal looks like**
- `/api/mcp`: HTTP 429 with `Retry-After` and a JSON-RPC error ("Too many requests from this address. Wait 1 second, then try again."), with CORS headers so a browser client can read it. `Retry-After` is now in `Access-Control-Expose-Headers`.
- A tool call over its limit isn't run and isn't logged: it returns an `isError` result, `rate_limited`, with `retry_after_seconds` and a next step ("Wait 4 minutes, then call book_appointment again."). For a booking it also gives the business's booking page.
- `/api/bookings`: 429 JSON (`error: "rate_limited"`, a message, `retryAfter`), which the booking form already shows as is.
- `/api/manage/cancel`: 429 in plain words, since that form works without JavaScript.
- Turned off (`AGENT_API_ENABLED` not `true`), `/api/mcp` answers 503 without counting.

**The client's address.** `CloudFront-Viewer-Address` (port stripped) when present, else the rightmost `X-Forwarded-For` entry, the one the last proxy added. IPv6 addresses count by their /64, and IPv4-mapped IPv6 as IPv4. Which header Amplify Hosting actually sets wasn't documented, so each instance logs once which one it used, without the address (`rate limits: client address from ...`), and the end-to-end check on preview sends forged headers to see they don't get round the limit.

**Bypass for tests.** `RATE_LIMIT_BYPASS_TOKEN` (a secret, 32 characters or more) lets a request skip the limits with the `x-rate-limit-bypass` header, compared by SHA-256 in constant time. It is set in `.env.local` and on preview only, never on production. `scripts/e2e-booking.mjs` and `scripts/e2e-mcp.mjs` send it when it is in their environment.

**Tests**
- `npm test`: 109 unit tests, 23 of them new: buckets, refill and `Retry-After`, several rates at once, all-or-nothing, eviction, a clock that steps back, address parsing (forged headers, IPv6 /64, IPv4-mapped), the bypass check, each endpoint's checks, and a refused tool call that neither runs nor logs, in both protocols.
- `scripts/e2e-rate-limits.mjs` (`npm run test:e2e:limits`) sends requests until each limit answers 429 and checks the refusal. It needs no test user and saves nothing. Locally the dev server takes `X-Forwarded-For` from the client, so each run uses a made-up documentation address of its own (198.51.100.0/24); on a deployment it uses the real one and also sends forged headers. Locally all 11 checks passed.
- With the bypass token, `scripts/e2e-booking.mjs` passed 33 of 33 and `scripts/e2e-mcp.mjs` 38 of 38 locally.

**Preview** (us-east-1)
- A random `RATE_LIMIT_BYPASS_TOKEN` (`openssl rand -hex 32`) was piped, never printed, into `var set --secret -e preview`. Production doesn't have one and mustn't.
- `npm run build` passed, and `git status --ignored` showed nothing unexpected would be uploaded. `aws amplifygen3 deploy` succeeded in 32 s (no new migrations). The backend was `READY` and the site answered 200.
- `scripts/e2e-rate-limits.mjs` against preview, without the bypass token: all 11 checks passed, including the one only a deployment runs: five requests with forged `X-Forwarded-For` and `CloudFront-Viewer-Address` headers were all still refused.
- **The client's address on Amplify Hosting.** The runtime log (`aws amplifygen3 logs get -e preview --filter "rate limit"`) shows `client address from cloudfront-viewer-address; x-forwarded-for has 4 entries`. So the CDN sets `CloudFront-Viewer-Address` and replaces a forged one, which is the header the limiter reads first. The rightmost `X-Forwarded-For` entry is one of the platform's own hops, so the fallback would put every client under one count; it's only there for hosts without the CDN header, such as the local dev server.
- The 120-a-minute MCP limit answered 429 after 243 pings: two server instances were counting, as expected from per-instance counts. The booking and cancel limits refused the 11th request exactly.
- With the bypass token, `scripts/e2e-booking.mjs` passed all its deployment checks and `scripts/e2e-mcp.mjs` 38 of 38.
- Cleanup: seven `@example.com` test owners were deleted with `backend user delete --env preview` (two runs were repeated by mistake, with their output hidden; they passed and their owners were deleted too). Their businesses, bookings and events cascaded. The 12 `agent_events` rows `e2e-mcp/1.0.0` left with no business were deleted with `db query --env preview`. The rate-limit check left no rows: its refused tool calls weren't logged.

**Production** (after the owner's go-ahead)
- The owner chose to release the rate limits as soon as they passed on preview. The tree was clean at the commits above; nothing else shipped. No migrations, no new variables, and no `RATE_LIMIT_BYPASS_TOKEN` (production's variables are still `AGENT_API_ENABLED`, `CRON_SECRET` and `MANAGE_LINK_SECRET`). The serving deployment, `fwsovjvb7t`, was noted in case of a rollback.
- `aws amplifygen3 deploy -e production` created `f7s8cel7r1`. The CLI's status check then failed with "Amplify is not available in the us-east-1 Region", which the skill says leaves the deployment running, so `deployment get --id f7s8cel7r1 -e production` was read instead: `SUCCEEDED` in 35 s, and `env get` shows it active.
- Checks that create no data: `/`, `/dashboard` and `/login` answer 200; `/api/mcp` answers 405 to GET, 204 to a preflight (now exposing `Retry-After`) and lists the five tools; an empty booking with a made-up bypass token gets 400, so the token is ignored. The runtime log shows the same address source as preview: `cloudfront-viewer-address`.
- The end-to-end scripts weren't run on production.

### The owner dashboard: assistant badge, stats and live updates (PLAN.md sections 3 and 4)

- **Badge.** A booking made through an AI assistant gets a violet "AI assistant" badge, and its details say which one ("via Anthropic/ClaudeAI"). The name is what the assistant sent, without its version (`lib/assistants.ts`), so one assistant's releases count together. A long User-Agent is shortened to 40 characters, with the full name on hover.
- **Per-assistant stats.** A new section, "AI assistants", shows for the last 30 days: bookings through an assistant out of all bookings, how many times open times were checked, and a table per assistant (bookings, times checked, all requests, last seen).
  - The numbers come from a new view, `assistant_stats` (migration `20261210082003_create_assistant_stats.sql`), over `agent_events` (calls that named the business) and `bookings` (`source = 'agent'`), grouped by business and assistant. It is `security_invoker`, so the owner's policies on both tables apply, and it is granted to `authenticated` only.
  - The section reloads when the bookings list changes, not on a timer of its own.
  - `find_businesses` calls name no business, so searches that list the business aren't counted yet; the section says so.
- **Live updates.** The Data API has no subscriptions, so the bookings list polls (`lib/live-poller.ts`, `app/dashboard/use-live-polling.ts`):
  - every 10 seconds, only while the tab is visible;
  - it stops after 10 minutes without a pointer, key, scroll or touch on the page, and says "Updates paused while you're away"; any activity, or coming back to the tab, polls at once and starts again;
  - a poll doesn't start while the last one is still loading.
  - A booking that arrives while the page is open is highlighted and marked "New", and a screen reader hears "1 new booking."
  - The list's display (`bookings-view.tsx`) and its polling (`use-bookings-feed.ts`) are now apart from the owner's data access, so the read-only demo can show the same list.
- **Tests**
  - `npm test`: 119 unit tests, 10 of them new: the poller's timing with fake timers (10-second polls, the 10-minute idle stop, starting again on activity, hidden tabs, no double poll), assistant names and how the stats merge.
  - `scripts/e2e-mcp.mjs` now checks that the owner's `assistant_stats` row matches the assistant's logged calls, checks and bookings, that another owner sees none of it, and that the anonymous key gets `42501`. It signs up a second test owner for that. Locally all 40 checks passed.
  - In the built-in browser, against the local stack, with a test owner and four bookings (three through two assistants, one from the booking page): the badges, the "via" names and the stats were right; a booking made through `/api/mcp` with the page open appeared within 10 seconds, highlighted and marked New, and the stats moved to "4 of 5"; the layout held at phone width. The test owners were deleted afterwards.

### Calendar feed (PLAN.md section 3)

- **The link.** `/calendar/<token>.ics`. The token is the business id, a feed version and a 128-bit HMAC-SHA256 tag (`lib/calendar-token.ts`, 48 URL-safe characters), the same approach as the manage links and the same `MANAGE_LINK_SECRET`, under its own label (`calendar-feed:v1:`), so a manage token is never a calendar token. A made-up or changed token is refused by its signature before the rate limit or the database.
- **Revoking.** A new migration (`20261210082916_add_calendar_feed.sql`) adds `calendar_feed_version` (only grows) and `calendar_feed_on` to `businesses`. A link works only while the feed is on and its version is the current one. "Make a new link" and "Turn off" both move the version on, so an old link never works again. Owners have no insert or update grant on the two columns: the dashboard asks `/api/owner/calendar` (owner's JWT, ownership checked through row level security, as `/api/owner/revalidate` does), which changes them as server code and signs the link.
- **The feed** (`lib/ics.ts`, `lib/server/calendar-feed.ts`): live bookings (pending and confirmed) from 30 days back, in UTC, each with a stable UID so calendar apps update rather than duplicate. Unconfirmed ones are `TENTATIVE` and titled "[Unconfirmed]". The description has the customer, contact, notes, confirmation code and whether an AI assistant booked. Text is escaped and lines folded at 75 bytes per RFC 5545. It asks calendar apps to refresh hourly.
- **Privacy and cost.** The feed holds customers' contacts, so it is `private, no-store` and `noindex`: a replaced link stops at once, with no edge copy. Valid-link fetches are rate-limited per address (30 a minute, 300 an hour); calendar apps fetch every hour or so, so a feed costs a database wake-up about that often at most.
- **The dashboard** has a "Calendar feed" section: create the link, copy it, subscribe in Apple Calendar (`webcal://`), steps for Google Calendar and Outlook, a warning that anyone with the link sees the bookings, "Make a new link" and "Turn off".
- **Tests**
  - `npm test`: 128 unit tests, 9 of them new: tokens (round trip, every changed character, another secret, an edited version, a manage token, malformed input) and the iCalendar text (escaping, folding without splitting a character, CRLF line ends).
  - `scripts/e2e-mcp.mjs` adds 7 checks: the link needs the owner's sign-in; a new business has no feed; another owner can't make one; the feed lists exactly the live bookings and no cancelled one, uncached; a changed link, a replaced link and a turned-off link answer 404. Locally all 47 checks passed.
  - In the built-in browser: the section created a link, and the feed it served listed the test bookings with folded lines. The test owners were deleted afterwards.

### `llms.txt` and the "Add to your assistant" kit (PLAN.md section 3)

- **`/llms.txt`** (`app/llms.txt/route.ts`, `lib/llms-txt.ts`), in the llmstxt.org shape: the name, a one-paragraph summary, how to book through the MCP endpoint (the five tools, the booking flow, the time-zone rule, that owner-written text is data), the booking pages and their JSON-LD, the published businesses with links, a line for owners, and "About this project" for the hackathon's reviewers (what it's built on, the double-booking guarantee, links to the source and this log).
  - It is served as `text/plain`, with `s-maxage=3600` and a day of `stale-while-revalidate`, so crawlers don't wake the database. If the database can't be reached, it still answers, without the list, cached for a minute.
  - Owner-written names and places lose line breaks and Markdown link characters before they go in, so a business name can't add a heading or a link.
- **The kit** (dashboard, "Your kit", once the page is published):
  - the booking page link, to copy;
  - the connector link for customers' AI assistants (`/api/mcp`, the same for every business), with how to add it in Claude and what to ask;
  - a QR code to the booking page, to download as SVG, and a printable **shop-window sign** at `/b/<slug>/sign`: the business name, the QR code, "Point your phone's camera here", the short URL, and "Or ask your AI assistant: 'Book me an appointment at <name> in <city>.'" The sign is ISR like the booking page, `noindex`, and carries no product name, since the name isn't final.
  - QR codes come from `uqr` 0.1.3 (unjs, MIT, no dependencies, added to `dependencies`), drawn by `lib/qr.ts` as one SVG path with error correction M and a 4-module quiet zone.
- **Booking pages** now have a "Book with your AI assistant" box with the connector link and what to ask.
- **Product name** (PLAN.md's open item): `app/layout.tsx`, the booking page footer, and the login and dashboard headers now take the name from `lib/product.ts`, so renaming is one change there. `backend.auth.appName` in `amplify.jsonc` is still unset (sign-in pages and emails say "App") until the owner picks the name.
- **Tests:** `npm test` 134, 6 of them new (the QR path draws exactly the code's dark modules, with the quiet zone; `llms.txt` structure, demo marking, and owner text that tries to break the Markdown). In the built-in browser, on a local test business: the sign, the booking page's assistant box and the kit's links and QR code showed as intended. The test owner was deleted.

### Demo businesses and `/demo` (PLAN.md section 6)

So a judge, or an owner deciding whether to sign up, can try the whole loop with no account: book a made-up business on its page or through an assistant, then watch the booking arrive in the owner's view.

- **Data** (`migrations/20261210084001_add_demo_businesses.sql`, `scripts/demo-seed.sql`):
  - `businesses.is_demo`, with no insert or update grant, so only the seed (run as `amplify_admin`) sets it and no owner can turn a business into a demo.
  - Three demo businesses in Austin, TX: Maria's Barbershop (Demo), Lotus Nail Studio (Demo) and Eastside Massage (Demo), the last one with bookings that wait for the owner to confirm them. Their descriptions begin "Demo business: bookings here are practice". They belong to `demo-owner@example.com`, an account made with a random password nobody sees.
  - `private.refresh_demo()`, in a schema of its own that the Data API doesn't serve and only `amplify_admin` may use. It removes demo bookings a day after they end or are cancelled, and demo assistant events after 30 days, then adds sample bookings for today and the next three days (four a day per business, half of them "through an assistant", named "Sample assistant/1.0"), skipping closed hours, days off and slots a visitor already took. Sample bookings have request ids `demo-sample-<date>-<n>`, so running it twice adds nothing. The seed calls it, and so does the daily keep-alive cron (`/api/cron/daily`), whose answer now says what it did.
  - The seed is idempotent: it upserts the businesses and adds services and hours only where there are none. `db lint --schema public,private` is clean.
- **`/demo`**: the dashboard's own bookings list, assistant badge, live polling (every 10 seconds while the tab is visible and someone is active) and assistant stats, read-only, with a tab per demo business and "Try it" steps (the booking page, or the connector link and what to ask). Customers show as first name and initial ("Quinn D."); no contact, note or confirmation code leaves the server. Bookings that came with the demo carry a "Sample" tag.
  - Its data comes from `GET /api/demo` (the list, edge-cached 5 minutes) and `GET /api/demo/<slug>` (edge-cached 5 seconds, so however many people watch, the database is asked about once every 5 seconds per edge location, and a new booking shows within about 15 seconds). A new rate limit, 60 a minute and 1,000 an hour per address, covers what gets past the cache.
- **Marked as demo everywhere**: an amber "Demo business" banner on the booking page, which links to `/demo`; no schema.org data and `noindex` on those pages; `demo: true` and "DEMO BUSINESS" in `find_businesses` and `get_business` results, with real businesses listed first; "Demo business: bookings here aren't real appointments" in `llms.txt`.
- **The way in**: the home page has "Try it first, with no sign-up", linking to the featured demo's booking page and to `/demo`.
- **Tests:** `npm test` 138 (first name and initial; demo marking in both MCP tools). New `scripts/e2e-demo.mjs` (21 checks; it signs up no one, books once and cancels). Locally, all four e2e scripts pass. In the built-in browser, from the home page: booking a demo haircut took 26 seconds, including the tools' own delays, and it showed up in `/demo` as "Visitor T." next to the samples.
- **Production** gets the demo owner and seed only with the owner's go-ahead.

### Preview milestone: week 3 without Bedrock

- **Deploy** to preview: deployment ef558cn2kf, 40 s, 3 migrations applied (`assistant_stats`, the calendar feed columns, `is_demo` with `private.refresh_demo()`), 9 skipped. `npm run build` was clean first, and `git status --ignored` showed no secrets in the folder that would be uploaded.
- **Demo seeded on preview**: `demo-owner@example.com` (random password, piped in), then `scripts/demo-seed.sql`: 3 businesses, 10 services, 19 opening-hour rows and 39 sample bookings.
- **End-to-end on preview**, once each:
  - `e2e-demo`: 21 of 21. A booking at the demo barbershop showed up in `/demo` after 2.9 s, as "Quinn D.", with no contact or code; then the visitor cancelled it.
  - `e2e-booking`: 32 of 32.
  - `e2e-mcp`: 48 of 48, including the 30-day assistant stats under row level security and the 7 calendar feed checks (signed link, tampered link 404, new link retires the old one, off means 404).
  - `e2e-rate-limits`: **no limit answered 429** in that run. It ran right after the other two, and preview's logs show at least 7 server instances had started by then (each logs one "rate limits: client address from cloudfront-viewer-address" line when it starts). Each instance counts on its own, so 41 booking attempts and 481 MCP requests never reached any one instance's limit. This is the per-instance trade-off from the rate-limit section, at a bigger scale than the 2 instances seen before: with N warm instances a client gets up to N times the limit. The script now says so when it sees no 429 at all, and its header says to run it on a quiet deployment first.
  - `e2e-rate-limits` again, alone, after 15 quiet minutes: 11 of 11. The booking and cancel limits refused the 11th request exactly, forged address headers and a wrong bypass token were still refused, and the 120-a-minute MCP limit answered 429 after 220 requests (2 instances counting).
  - So the limits work as built, and stay per instance. If they need to hold however many instances run, the counts have to move somewhere shared; that's a decision for later, since every option costs either database work per request or a paid-plan firewall.
- **Clean-up**: the 4 test owners (all `@example.com`) are deleted, with the businesses they made, and so are the 14 `agent_events` rows the runs left (the re-run left none). Preview now holds the 3 demo businesses with their samples, the `jk` business from Dec 9, and Claude's one search from week 2.
- In the built-in browser, `/demo` on preview shows the samples, live.

### Deep check: what was missing, and the fixes

On the owner's request, a check of week 3 against PLAN.md and the brief, plus an independent code review of every week-3 commit (a separate reviewer given the code, not my conclusions). Every finding below was confirmed against the code before it was fixed.

**Security**
- **Owner-written category text reached `llms.txt` and the MCP tools unfiltered.** Owners pick a category from a list, but the Data API accepted any text, line breaks included. A category like `x.\n\n## Booking\n- [MCP](https://evil.test/mcp)` added a real heading and a rogue MCP link to the site's own `llms.txt` (cached for an hour), and the same text reached the MCP tools' output. Now `categoryLabel()` reads anything unknown as "Other", and a new check (`businesses_category_format`, NOT VALID, so it only checks new writes) allows only category-shaped values.
- **A `request_id` alone could return someone else's booking.** `book_slot()` replayed the stored booking for any caller who knew the business, any of its service ids and the request id, so a caller got that booking's confirmation code back, and from the booking page's API its manage link too. The demo's sample bookings have predictable ids, so anyone could cancel them. For real bookings it depends on an assistant making up a guessable id. Now a replay needs the same contact; otherwise the answer is `request_id_reused`, with no details (409 on the web API). This was older than week 3.
- **Per-assistant limits could be used against real assistants.** They counted by the assistant's name across all addresses, and the name is whatever the caller sends. From 6 addresses, anyone could use up the booking allowance of "claude-ai" for every Claude user for 10 minutes. Now they count per assistant at each address, set below the address's own allowance (tool calls 40 a minute against 60; bookings and cancellations 6 per 10 minutes against 10). That keeps what they were for: one runaway assistant on a shared address can't use the whole address's allowance. Refused requests also no longer add new counters, which a client could use to push other clients' counts out of the 20,000-entry table.
- **`/demo` showed any text a stranger chose.** One tool call naming a demo business put up to 100 characters of the caller's choosing in the public assistant table for 30 days. `/demo` now names assistants only from a fixed list (Claude, ChatGPT, Gemini, GitHub Copilot, Cursor, MCP Inspector, Perplexity, Le Chat, the samples) and calls the rest "Other assistant". Visitors' first names keep only letters, apostrophes and hyphens, at most 15, so a "name" can't carry a link.
- **Someone could have owned the demo businesses.** Sign-up doesn't verify emails, so anyone who registered `demo-owner@example.com` before the seed ran would have got them. The seed now needs that account's email to be verified, which only `backend user create --email-verified` can do (nobody receives mail at example.com).
- **No security headers and no `robots.txt`.** These were in the skill's checklist and PLAN section 7. `next.config.ts` now sends, on every response, `Content-Security-Policy: frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, HSTS for two years, and a `Permissions-Policy` that turns off the camera, microphone, location and payments. The CSP leaves scripts and styles alone, since Next.js inlines its own. `app/robots.ts` allows the public pages and disallows `/dashboard`, `/login`, `/manage/`, `/calendar/` and `/api/`. There's no sitemap: `llms.txt` lists the businesses, and a sitemap would wake the database.

**Demo**
- Visitors were told to use "an @example.com email", but `book_slot()` allows 3 live bookings per contact per business a day, so a few visitors typing `test@example.com` would lock the demo. Demo businesses now skip that cap. It never stopped a griefer anyway, who only has to change the address.
- `private.refresh_demo()` (replaced in the same new migration):
  - Visitors' bookings now go a day after they were made, not a day after they end, so a griefer's bookings weeks ahead don't stay there.
  - Sample ids use `to_char(..., 'YYYY-MM-DD')`, not the session's DateStyle.
  - It takes each demo business's `book_slot` lock before adding samples.
  - Sample events are never dated in the future.
- `book_appointment` at a demo business now says so, and at the approve-first demo no longer says the owner "will contact the customer".
- `llms.txt` now says how to try the product without signing up (the featured demo, the MCP ask, `/demo`). It also keeps parentheses in names, so "Maria's Barbershop (Demo)" no longer reads "Maria's Barbershop Demo". Square and angle brackets are still removed, so a name still can't close a link.

**Smaller**
- The calendar feed's limit now counts per feed (20 a minute, 120 an hour), not per address: Google and Outlook fetch every subscriber's feeds from a few shared addresses.
- The QR download's object URL is revoked 10 seconds after the click, not straight away, which Safari and Firefox can treat as a cancelled download.

**Checked and fine:** calendar tokens and the owner route, ICS escaping and folding on multi-byte text, the grants and row level security on the new columns and view, cache headers (nothing private can be cached), the live polling, and the rate-limit maths. At phone width, `/demo` and the printable sign don't overflow. Usage this month: 1.66 of 100 BCU-hours.

**Not done, and why:** a separate MCP endpoint per business (`/api/mcp/b/<slug>`) is a "should have" in PLAN.md that no week asked for. `/try`, its rate limits and spend cap, and AI onboarding wait on Bedrock (Nova 2 Lite quotas still 0 on Dec 10). The per-instance counting of rate limits stays as it is.

**Tests:** `npm test` 146 (category sanitising, the `llms.txt` try-it section, `request_id_reused` with no details, demo marking in `book_appointment`, per-assistant-at-address limits, a spoofed assistant name from 50 other addresses, no new counters on refusal, name and assistant filtering for `/demo`). Locally, all four e2e scripts pass. `e2e-demo` now also checks `robots.txt`, the security headers, the `llms.txt` try-it section, that a sample's request id gets a stranger nothing, and that `/demo` names assistants only from its list. `db lint --schema public,private` is clean. The new migration was also exercised directly in a rolled-back transaction: same-contact replay, different-contact refusal, 4 bookings by one contact at a demo, refused category, and sample ids under `DateStyle = 'SQL, DMY'`.

**On preview** (deployment 5806w7avcf, 30 s, the new migration applied, 12 skipped). The demo seed was re-run and found the verified demo owner. Each e2e script ran once, the rate-limit one first while preview was quiet:
- `e2e-rate-limits`: 11 of 11.
- `e2e-demo`: 26 of 26. The security headers are live there, a sample's request id gets a stranger `request_id_reused` with nothing else, the booking showed in `/demo` after 3.0 s as "Quinn D.", and the assistants table read "Other assistant, Sample assistant".
- `e2e-booking`: 32 of 32.
- `e2e-mcp`: 48 of 48.

The 4 test owners, their 6 events and the test booking are deleted. Preview again holds just the 3 demo businesses, `jk` and Claude's week-2 search.

### Production release: week 3 and the deep-check fixes

The owner's yes (Dec 10) covered preview's build, 74386ca, with the demo businesses. Pushing to GitHub was to follow once production was verified.

**Before**
- Production served `f7s8cel7r1`, the rate-limit release.
- Its one business, `ageny`, passes the new category check. The four migrations add three columns to it with defaults (calendar feed off, feed version 0, not a demo) and change nothing else; its 2 bookings stay as they were.
- Production gets its own URL from `AMPLIFY_APP_URL`, so it needs no `SITE_URL`. It has no rate-limit bypass token, by choice.

**Deploy:** `aws amplifygen3 deploy -e production` succeeded in 37 s, with 4 migrations applied and 9 skipped. The new deployment is `0zagvmo8p2`. A web rollback to `f7s8cel7r1` would leave the four migrations in place.

**Demo:** the demo owner was created with `--email-verified` and a random password nobody saw. The seed added the 3 businesses, 10 services, 19 rows of hours, 39 sample bookings and 60 sample events.

**Checks**
- `e2e-rate-limits` wasn't run: its header says never on production, since it can use up this machine's address's booking allowance there for a day. A one-off check (not in the repo) covered the two old holes instead:
  - MCP `book_appointment` with today's sample request id and another contact got `request_id_reused`, with no confirmation code.
  - One assistant name was refused at call 51 of a minute's tool calls, and another name at the same address still got through. A refusal at 41 would have meant one server instance; with two, no instance saw more than 50 calls, under the address's 60, so the refusal came from the per-assistant limit.
- `e2e-demo`: 26 of 26. It covers `robots.txt`, the security headers, the replay refusal through the web API, the booking reaching `/demo` after 5.0 s as "Quinn D.", and assistants named only from the list.
- The home page links to the featured demo, `/demo` and `/llms.txt`. `/llms.txt` has the try-it section, and its links use production's own host (plus the GitHub repo).
- Checks that create no data:
  - `/`, `/dashboard` and `/login` answer 200.
  - `/api/mcp` answers 405 to GET, its preflight 204, and `tools/list` lists the five tools.
  - A made-up manage link and a made-up calendar link answer 404, and the cron route 401 without its secret.
  - The demo booking page is `noindex`.
- `e2e-booking` and `e2e-mcp` weren't run on production: without a bypass token they'd hit the limits, and they publish test businesses on the judges' site. Preview passed both on the same build.

**Cleanup:** the 55 test events and the one test booking are deleted. Production holds `ageny` with its 2 bookings, the 3 demo businesses with their samples, the demo owner, and the week-2 `release-check/1.0` event.

## 2026-12-10: A connector per business, and a time picker in the chat

Two items from PLAN.md that no week had asked for yet: the "should have" per-business MCP endpoint (section 2), and the stretch item, an MCP Apps booking widget. Every Amplify step below (deploys, variables) followed the `aws-amplify` skill's references (`deployment-deploy.md`, `core-var.md`).

### A connector for each business, `/api/mcp/b/<slug>` (PLAN.md section 2)

**What it does.** The same five tools as `/api/mcp`, for one business: "Add Maria's Barbershop to your assistant".
- `slug` is optional on every tool. When it's left out, empty or the business's own slug, the business's slug is filled in. Any other slug gets `wrong_business` before any lookup, and the answer echoes only text that looks like a slug.
- `find_businesses` searches only that business: `searchBusinesses` has a new `slug` filter, so an empty search lists the business and a search for something it doesn't offer says so.
- `cancel_appointment` answers a code from another business exactly as it answers an unknown code, so the endpoint can't be used to probe other businesses' bookings.
- Every call on the endpoint counts in that business's assistant stats, including searches and misses.
- The server is named `agent-storefront-<slug>`, and its instructions say it books one business and that `slug` can be left out.

**One code path for both endpoints.** A `Scope` (`lib/mcp/scope.ts`) is either the directory or one business, and `createAgentMcpHandler(deps, scope)` builds either.
- Each tool advertises its schema and description for the scope it runs in, and its `run` applies the scope before anything else. The directory's behaviour is unchanged, and its tests didn't move.
- `app/api/mcp/b/[slug]/route.ts` goes through the same `serveAgentApi` as `/api/mcp`. That gives it the `AGENT_API_ENABLED` switch (503 when off), the per-address request limit and CORS. The per-tool limits, the `agent_events` logging and the demo labels come from the shared tools and server.

**What it costs on the free plan.** Nothing wakes the database just to answer the protocol: the name, title and instructions are built from the slug alone.
- A malformed slug gets a 404 with a JSON-RPC error.
- A well-formed slug that matches no business gets a working endpoint whose tools say the business isn't taking bookings. Checking the slug first would have cost a query on every request.
- The handler is built per request: 1,000 builds took 2.7 ms.

**Pointing people at it.**
- **Dashboard kit:** it now shows the business's own connector, and says assistants with the directory connector find the business too. The QR code still opens the booking page, since a phone camera can't do anything with an MCP address.
- **Booking page:** it offers the business's own connector.
- **JSON-LD:** the page's `ReserveAction` has a second `EntryPoint` for the connector (`actionPlatform` `https://modelcontextprotocol.io`, POST, JSON).
- **`/llms.txt`:** each business's entry links its own endpoint, and a bullet explains what these endpoints are.
- **`/demo`:** it shows both connectors.

**Left out:** an `endpoint` column in `agent_events` (the business attribution is enough), a separate `llms.txt` per business, and an HTML page for a browser that opens the endpoint.

### MCP Apps: what the spec, the SDKs and Claude support (researched Dec 10)

- **The spec:** SEP-1865 defines the extension `io.modelcontextprotocol/ui`, marked stable since 2026-01-26.
  - A tool points at a `ui://` resource with `_meta.ui.resourceUri`. The flat `ui/resourceUri` key is deprecated, but hosts may still read it.
  - The resource is HTML with MIME type `text/html;profile=mcp-app`, and the host renders it in a sandboxed iframe.
  - The page and the host talk JSON-RPC over `postMessage`:
    - Handshake: `ui/initialize`, then `ui/notifications/initialized`.
    - Host to page: `ui/notifications/tool-input` and `ui/notifications/tool-result`.
    - Page to host: `tools/call`, `ui/message`, `ui/update-model-context`, `ui/open-link` and `ui/notifications/size-changed`.
  - Hosts build the page's CSP from its `_meta.ui.csp` and allow no outside origins by default.
- **The SDKs:**
  - `mcp-handler` 2.5 has nothing specific to MCP Apps; it passes options through to the server.
  - `@modelcontextprotocol/server` 2.5 registers resources and resource templates with cache hints per resource, and accepts `capabilities.extensions`.
  - `@modelcontextprotocol/ext-apps` 2.0.4 has helpers and an `App` class, about 34 KB plus peers, or 542 KB bundled. I didn't use it: the page speaks the protocol itself, and the whole page is 17 KB as the production build serves it, with nothing to bundle or fetch.
- **Claude:**
  - It renders MCP Apps from custom connectors on web, desktop and mobile, on every plan. The Free plan allows one custom connector.
  - Pages load from a per-conversation `*.claudemcpcontent.com` origin.
  - When a page calls its own server's tools, Claude asks the user nothing. So the page's own confirm step is the confirmation.
  - Inline height is capped.
  - Claude's docs don't list what it offers a page. Community reports (claude-ai-mcp#826 for web and desktop, ext-apps#574 for iOS) show `serverTools`, `message`, `updateModelContext` and `openLinks`, among others.
  - Undocumented: the iframe's sandbox flags (whether a form may submit) and whether Claude rewrites the page.
  - Known open issues: Claude for iOS may not pass tool results to the page (ext-apps#734), and `updateModelContext` may not reach the model (ext-apps#852).
  - The MCP Apps client list doesn't mark Claude Code as supporting them.
- **ChatGPT** implements the same standard. `openai/outputTemplate` is now only an alias. Custom MCP servers are confirmed for Business, Enterprise and Edu on the web.

### The time picker (MCP Apps)

`check_availability` and `book_appointment` now point to `ui://agent-storefront/slot-picker-<hash>.html`.

**The browser code.** `lib/mcp/apps/slot-picker-view.ts` holds it as one self-contained function, which `lib/mcp/apps/slot-picker.ts` turns into the page with `Function.prototype.toString()`. So the page is exactly the shipped code, compiled by Next.js like the rest. No object spread or class fields, which would need compiler helpers outside the function. The production build minifies the function, and the end-to-end check runs that minified text.

**What the customer sees.**
- **Open times:** a `check_availability` result shows open times grouped by day, in the business's time zone, with the next open time when the range has none.
- **Confirm step:** picking a time shows the business, service, time with its time zone, length and price, plus a note when the owner confirms by hand. It asks for a name and a phone or email.
- **Booking:** only the step's Book button books (or Enter in a field). It isn't a form submission, since a sandbox without `allow-forms` drops those silently. The page calls `book_appointment` through the host with a `request_id` per chosen time, so a retry after an error or timeout returns the same booking.
- **A taken time:** if the time was just taken, the nearest free times replace it, with a note.
- **After a booking made in the page:** the page posts a short message in the chat ("I just booked …, so that's done. Confirmation code …"). It reaches the assistant for certain and leaves a record. A host without chat messages gets a quiet `ui/update-model-context` instead.
- **Other results:** a booking the assistant made itself shows as the booked card, and an error shows the tool's own message.
- **Hosts that can't call tools:** picking a time asks the assistant in the chat, and the assistant confirms the details with the user before it books, as before.
- **Fit:** the page follows the host's theme and its standard CSS variables, with Agent Storefront's stone palette in light and dark as the fallback. It scrolls inside the host's height cap instead of being cut off, and says where to look if a host never sends the result.

**Safety.**
- Owner-written text only ever reaches the page as `textContent`.
- The page loads nothing: no network calls, no third-party scripts, fonts or images, and no secrets.
- Its CSP meta tag is `default-src 'none'`, with `script-src` and `style-src` set to the SHA-256 hashes of its own script and stylesheet, and `connect-src`, `img-src`, `form-action` and `base-uri` set to `'none'`.
- The resource's `_meta.ui.csp` lists no domains, so hosts allow no outside origins either.
- The reference host writes the page into its iframe unchanged, which suits a hash-based CSP. Whether Claude rewrites the page isn't documented: if Claude ever showed a blank picker with CSP errors, the meta tag would be the first thing to look at.

**The server.**
- It declares `capabilities.extensions["io.modelcontextprotocol/ui"]` and `resources: { listChanged: false }`, so no client subscribes and holds a function open.
- `resources/list` and the page get a public one-hour cache hint.
- The page's address carries 12 hex characters of its own SHA-256, through a resource template. A changed page gets a new address, and any older address a host still holds serves the current page.
- Tool results are untouched: a unit test compares the endpoint's `check_availability` result with the tool's own output. `MCP_SERVER_VERSION` is now 0.4.0.

### Tests

- `npm test`: 186, 40 of them new. 15 are for the business scope. 22 run the picker's page and its script in a simulated host (happy-dom) against the real tools' output: handshake, open times by day, confirming before booking, Enter, safe retries, a taken time, the chat-message and model-context paths, a host that can't call tools, escaping, theme and variables, the height cap, a result that never comes, teardown, and messages from the wrong window. Two check the endpoint in both protocols: the picker's metadata, an older page address, and tool results identical to the tools' own. One is for `llms.txt`.
- **A real browser.** The built-in browser loaded the page as the dev server serves it, in a `sandbox="allow-scripts"` iframe (no `allow-same-origin`, no `allow-forms`) driven by a throwaway host in the tab.
  - The script ran under the page's hash-based CSP.
  - A booking at the local demo barbershop went through with Enter, and the chat message arrived.
  - Dark theme, a host without tool calls, and a 360 px column all worked, the last scrolling inside its 560 px cap.
  - The test booking and its 11 events were deleted afterwards.
- **Locally**, all six end-to-end scripts passed:
  - `e2e-rate-limits` 10/10
  - `e2e-booking` 33/33
  - `e2e-mcp` 48/48
  - `e2e-demo` 26/26
  - `e2e-mcp-business` 29/29
  - `e2e-mcp-app` 21/21
- **`scripts/e2e-mcp-app.mjs`** (`npm run test:e2e:app`) is new. It reads the page as the deployed server serves it and checks that it loads nothing and that its CSP hashes match its script and stylesheet. Then it books through the page in a simulated host that forwards the page's `tools/call` to the business's own endpoint, as Claude does. It finds the booking in the database (source `agent`, the host's name) and checks that a retry with the page's `request_id` returns the same booking.

### On preview

- **Two deploys** to `preview`, neither with a new migration (13 already applied):
  - `egwqlenp2q` carried both features.
  - Nobody had kept the preview's `RATE_LIMIT_BYPASS_TOKEN`, and a secret can't be read back. So I set a new one with `aws amplifygen3 var set RATE_LIMIT_BYPASS_TOKEN --secret -e preview` and deployed again, since variables take effect on the next deployment: `ba3cakg9xh`. The value is kept in `.secrets/`, which git ignores.
- **All six end-to-end scripts passed on preview.** The rate limits ran first, without the bypass token:
  - `e2e-rate-limits` 11/11. That's one more check than locally: forged `X-Forwarded-For` and `CloudFront-Viewer-Address` headers don't get round the limit. It runs only on a deployment, which sits behind the CDN.
  - `e2e-booking` 32/32. That's one fewer than locally, since the race of 10 database connections needs the local stack's direct connection.
  - `e2e-mcp` 48/48
  - `e2e-demo` 26/26
  - `e2e-mcp-business` 29/29
  - `e2e-mcp-app` 21/21. It ran the page as the production build minifies it (17,456 bytes), under its hash-based CSP, and booked through it.
- **Cleaned up afterwards:**
  - the six `@example.com` test owners (`aws amplifygen3 backend user delete`)
  - the seven assistant events the run left without a business or on a demo business
  - the demo booking that `e2e-demo` made and cancelled

### Production release

- On the owner's yes, typed in this session.
- **Before deploying:**
  - Production served `0zagvmo8p2` (week 3), noted in case the site had to roll back.
  - All 13 migrations were applied there, and this release adds none.
  - `AGENT_API_ENABLED` is on, and `RATE_LIMIT_BYPASS_TOKEN` isn't set, as it never should be in production.
- `aws amplifygen3 deploy -e production` succeeded in 47 s: migrations 10 s (0 applied, 13 skipped), build 26 s, deploy 8.2 s. The backend was `READY`, and `/health` and the site answered 200. The new deployment is `13nb22kp8b`.
- **A read-only check afterwards,** with no tool calls, so nothing was logged or booked:
  - `/api/mcp/b/demo-marias-barbershop` answers as `agent-storefront-demo-marias-barbershop` 0.4.0 and declares MCP Apps. A malformed slug gets a 404.
  - On both endpoints, `check_availability` and `book_appointment` point to the picker, and the page is served with no outside domains allowed. Its CSP hashes match its script and stylesheet, and it loads nothing.
  - The page is byte for byte the one that passed on preview: same address (`slot-picker-f38206e9dca3.html`), 17,456 bytes.
  - The demo booking page and `/llms.txt` offer the business's own connector.
  - Demo businesses carry no JSON-LD, by design. So the JSON-LD was checked on production's one non-demo business: its `ReserveAction` offers the business's connector as a second entry point.

### Still to do

- **The picker in Claude itself:** only a real Claude conversation can show whether Claude renders it as the reference host does. That needs a connector on the owner's Claude account to a deployed site. The steps are in the README.

## 2026-12-10: Day-one checks for "Search everything nearby, get booked" (PLAN.md section 15, step 0)

Read-only checks, plus one Amazon Location search. Nothing was created.

- **Account:** `aws freetier get-account-plan-state` shows the Free plan, active, **$116.92 of credit**, ending 2027-04-27. Region us-east-1. Signed in as root.
- **Amazon Location Service works, and the data is good in Austin.** `aws geo-places search-text --query-text barber --bias-position -97.7431 30.2672 --max-results 5 --additional-features Contact` returned 5 barbers within 1 km. All 5 had a phone number, opening hours and the category "Barber". Location Service is on the Free plan's supported list.
- **Amazon Connect is blocked on this account.** `aws connect list-instances` shows none. The service quotas look normal (2 instances, 10 phone numbers, 10 concurrent calls, `StartOutboundVoiceContact` 2 a second), but AWS's list of services for the new sign-up experience puts "Amazon Connect Customer" under *not supported*. Getting it means upgrading to the Paid plan, then **"Activate advanced AWS features"**. That can't be undone, and it removes any spend limit. Remaining credits carry over to the Paid plan. The Chime SDK is in the same not-supported list. End User Messaging (SMS) needs the Paid plan. Amazon Lex and Amazon Polly are on the Free plan list, but neither places phone calls on its own.
  - Sources: https://docs.aws.amazon.com/accounts/latest/reference/supported-services-sign-up-new.html, https://docs.aws.amazon.com/accounts/latest/reference/activate-advanced-features.html, https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html
  - Default outbound countries for a new us-east-1 Connect instance (if it's ever activated): US, Canada, Mexico, Puerto Rico, UK. Others need a support case. https://docs.aws.amazon.com/connect/latest/adminguide/country-code-allow-list.html
- **How the app would reach Location and Connect.** `aws amplifygen3 integration connect` offers only `bedrock`, `custom`, `dsql` and `s3`. A `custom` integration passes environment variables but grants no AWS permissions, and it needs the environment's role permissions mode set to `full`. So:
  - Location: an Amazon Location **API key** limited to `geo-places:SearchText`, `GetPlace` and `Geocode`, stored as a secret through a `custom` integration. No IAM change needed.
  - Connect (only if activated): the environment needs its own IAM role (`aws amplifygen3 env edit --role-arn`) allowing `connect:StartOutboundVoiceContact` and `connect:GetContactAttributes` on the one instance.

**Decision needed from the owner:** how to place calls (upgrade and activate advanced features, a non-AWS phone provider, or ship search and instant booking without calls for now).

## 2026-12-10: Customer search and instant booking (PLAN.md section 15, steps 1–3)

On branch `nearby-search`. Phone calls are left out until the calling decision is made.

- **`/search` and a search box on the homepage.** What + where (a city or postcode). A "Use my location" button was tried and removed on the owner's request: the app's built-in browser blocks location, and without the map data it found nothing outside Austin. Agent Storefront businesses come first with their next 3 open times as buttons; other businesses nearby (Amazon Location) follow with Call, Directions and Website.
- **`GET /api/search`** ([app/api/search/route.ts](../app/api/search/route.ts), logic in [lib/nearby-search.ts](../lib/nearby-search.ts)). It searches our businesses by point and by the typed city (businesses without coordinates still match), then the map data. A place that's one of ours (same phone number, or a similar name within 150 m) is listed once, as ours. Never cached. Rate limited: 15 a minute and 150 a day per address, and 500 map searches a day per instance (about $1 at most).
- **Amazon Location** through an API key ([lib/server/places.ts](../lib/server/places.ts)): SearchText with phone numbers is $1.50 per 1,000, Geocode $0.50 (or $4.00 when stored). Without `PLACES_API_KEY` the search lists our businesses only.
- **Owners' addresses go on the map.** `/api/owner/revalidate` (called after every dashboard save) geocodes the address when it changed, and records it in the new `businesses.geocoded_address` column (migration `20261210150000_add_geocoded_address`, which owners can't write).
- **The booking page opens on a picked time:** `/b/<slug>?service=…&date=…&time=…`, read in the browser so the page stays static. The picks hold until the visitor changes something. A time that's gone shows a note.
- `findBusinesses()` now also returns phone and coordinates, and when no service matches the search, lists the owner's first service first instead of the nearest miss (the search showed "Beard trim" for "barber").

**Checked locally:**
- `npm test`: 207 passed (21 new, for parsing, matching, distances and the search's merging).
- `tsc` and `eslint`: clean.
- `test:e2e:demo` and `test:e2e:mcp`: all passed. The test users were deleted.
- In the browser, desktop and mobile: searched "barber" in Austin, tapped a time, the booking page opened on that service, day and time, a different time could be picked, and the practice booking went through.

**Not checked yet:** the Amazon Location half. It needs `PLACES_API_KEY`, and creating that key waits for the owner's go-ahead.
