# Agent Storefront

Make an independent appointment business bookable by AI assistants in five minutes.

> Work in progress for the AWS **Amplify Your Ideas** hackathon (#AWSAmplifyCompetition), category *commercial potential*.

**Live:** https://agent-storefront.amplify.app

## What works so far

- **An owner dashboard.** Sign in with a 6-digit code emailed to you (no password; the first code creates the account), then set up the business: profile and booking rules, services and prices, weekly opening hours, days off, publishing, and upcoming bookings to confirm, decline or cancel.
- **A booking page per business** at `/b/<slug>`, with schema.org JSON-LD (business type, opening hours, services and a ReserveAction) so search engines and agents can read it. Customers pick a service, a day and an open time, and get a confirmation code.
- **No double bookings.** A Postgres exclusion constraint refuses overlapping bookings, and `book_slot()` re-checks every rule when a booking is made. Ten simultaneous requests for one slot give exactly one booking.
- **An MCP endpoint for AI assistants** at `/api/mcp`. Assistants such as Claude can find a business, check open times, book an appointment and cancel one, using five tools: `find_businesses`, `get_business`, `check_availability`, `book_appointment` and `cancel_appointment`. A retried booking never books twice. Every call is logged with the assistant's name. The endpoint is stateless Streamable HTTP and serves both the 2026-07-28 MCP protocol and older clients. It is on in production.
- **A connector for each business** at `/api/mcp/b/<slug>`: the same five tools, for that one business, so an assistant can leave `slug` out. It is what the business's kit, booking page, JSON-LD and `/llms.txt` entry offer ("Add Maria's Barbershop to your assistant"). Calls on it count in that business's assistant stats, searches and misses included. `/api/mcp` still covers every business.
- **A time picker inside the chat** ([MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview)). In assistants that show MCP Apps, such as Claude, `check_availability` results come with a picker: open times by day in the business's time zone. Picking one opens a confirm step (business, service, time, length, price) where the customer adds a name and contact, and only its Book button books. The picker is one self-contained page that loads nothing, under a strict content security policy. Assistants without MCP Apps get the same text and data as before.
- **A manage link for every booking.** The customer can see the booking and cancel it until it starts. The link is signed, so it can't be guessed.
- **The owner's view of AI assistants.** Bookings made through an assistant carry an "AI assistant" badge with its name, and a 30-day summary shows which assistants checked times and booked. The bookings list updates itself every 10 seconds while the owner is on the page.
- **A calendar feed** for Google Calendar, Apple Calendar or Outlook, behind a private signed link the owner can replace or turn off from the dashboard.
- **An "Add to your assistant" kit** in the dashboard: the booking page link, the business's own connector link that customers add to their AI assistant, a QR code, and a printable shop-window sign (`/b/<slug>/sign`). Every booking page also explains how to book through an assistant.
- **A demo you can try without signing up.** Three made-up businesses in Austin, TX, named "(Demo)", take bookings on their pages and through the MCP endpoint, and `/demo` shows the owner's view of them, read-only: bookings arriving every few seconds, with the assistant badge and stats. Customers show there as first name and initial only, and assistants only by names from a fixed list. Assistants and `/llms.txt` are told these businesses are demos, and their pages stay out of search engines.
- **Security headers and `robots.txt`.** Pages can't be framed and send `nosniff`, a referrer policy and HSTS (`next.config.ts`); `robots.txt` keeps crawlers out of the dashboard, private links and the APIs.
- **`/llms.txt`**, which explains the site, the MCP tools and the published businesses to AI assistants and reviewers.
- **Rate limits** on `/api/mcp`, `/api/bookings` and `/api/manage/cancel`, per address, and per assistant at each address (an assistant's name is whatever the caller sends, so it never counts across addresses). A refused request gets 429 with `Retry-After` (or, for a tool call, an error result saying when to try again) and never reaches the database.

## Coming next

- **Five-minute onboarding.** The owner photographs a price list, and Amazon Bedrock turns it into services and prices.
- **A built-in assistant at `/try`** to test a booking end to end.

## Stack

- **Next.js 16** (App Router), hosted on **AWS Amplify Gen 3**, which also provides managed PostgreSQL, sign-in and the Data API
- **Amazon Bedrock** (Nova 2 Lite), connected through an Amplify integration
- Built with **Claude Code** and the **AWS Agent Toolkit `aws-amplify` skill**. The step-by-step record is in [docs/BUILD_LOG.md](docs/BUILD_LOG.md)

## Run it locally

You need Node.js 24, Docker, and AWS CLI 2.43 or later.

```bash
npm ci
aws amplifygen3 local run
```

`local run` starts a local backend (Postgres, sign-in and the Data API) in Docker, plus the dev server at http://localhost:3000.

`local run` applies the migrations in `migrations/`. Open http://localhost:3000, sign up, and set up a business from the dashboard.

To add the demo businesses, create their owner (an account nobody signs in to) and run the seed. Running it again adds nothing twice:

```bash
printf %s "$(openssl rand -base64 24)" | aws amplifygen3 local backend user create --email demo-owner@example.com --name "Demo owner" --email-verified
aws amplifygen3 local db query --file scripts/demo-seed.sql
```

## Tests

```bash
npm test
```

runs the unit tests: the availability engine (daylight-saving changeovers included), the five MCP tools, the MCP server in both protocol versions, a business's own connector, the time picker (its page, and its script run in a simulated MCP Apps host against the real tools' output), the manage links and the rate limits.

With `aws amplifygen3 local run` up, the end-to-end check runs the whole booking flow against the local stack: publishing, the JSON-LD, 10 simultaneous bookings of one slot, the booking rules, row level security and daylight-saving parity with the database. It signs up two `@example.com` test owners and prints the commands to delete them.

```bash
AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" npm run test:e2e
```

A second end-to-end check books and cancels through `/api/mcp`, as an assistant would. It covers the five tools, retries, taken slots, cancelling by confirmation code and by manage link, and what gets logged. It signs up one test owner.

```bash
AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" npm run test:e2e:mcp
```

Two more check the connectors and the time picker, with the same settings. `npm run test:e2e:business` connects to one business's own connector and checks that it sees, books and cancels only that business, and that the booking page, its JSON-LD and `llms.txt` point to it. `npm run test:e2e:app` reads the time picker's page as the server serves it, checks its content security policy and that it loads nothing, then books through it in a simulated MCP Apps host and finds the booking in the database. Each signs up one test owner.

```bash
AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" npm run test:e2e:app
```

All of them send `x-rate-limit-bypass` with `RATE_LIMIT_BYPASS_TOKEN` from the environment, when it is set, so they aren't refused part way through (see Settings below). Without it they print a warning.

A third check, `npm run test:e2e:limits`, sends requests until each limit answers 429, and checks the refusal, a wrong bypass token and, on a deployment, forged address headers. It needs only `SITE_URL`, makes no test user, and saves nothing. Locally each run uses a made-up address of its own, so it can run any time.

```bash
SITE_URL=http://localhost:3000 npm run test:e2e:limits
```

`npm run test:e2e:demo` checks the demo where the seed has run: the home page's links, the demo banner, a booking that shows up in `/demo` as first name and initial only and is then cancelled, and the demo marking in the MCP tools and `llms.txt`. It needs only `SITE_URL` (and `RATE_LIMIT_BYPASS_TOKEN` where set) and signs up no one; delete its two logged MCP calls afterwards, as the script's header says.

To run any of them against a preview deployment, take `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` from `aws amplifygen3 deployment get -e preview --output json` and set `SITE_URL` to the preview URL. Never run them against production. `scripts/edge-cache-check.mjs` measures, on a deployment, how long cached open times and booking pages stay stale.

To see the time picker in Claude, add a connector to a deployed site (Claude can't reach `localhost`): in Claude, open **Customize → Connectors**, choose **Add custom connector**, give the URL of a business's connector, such as `https://<site>/api/mcp/b/demo-marias-barbershop`, and pick no sign-in. Then ask it for open times. (On Claude's Free plan, one custom connector is allowed.)

To try the endpoint by hand, use [MCP Inspector](https://github.com/modelcontextprotocol/inspector):

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/api/mcp --transport http --method tools/list
```

## Deploy

```bash
aws amplifygen3 deploy                 # preview
aws amplifygen3 deploy -e production   # production
```

## Settings

Set these in each environment, then redeploy: variables take effect on the next deployment. Locally, put them in `.env.local`.

- `AGENT_API_ENABLED`: `/api/mcp` serves only while this is `true`. To turn the endpoint off, set it to `false` and redeploy.
  ```bash
  aws amplifygen3 var set AGENT_API_ENABLED true -e preview
  ```
- `MANAGE_LINK_SECRET`: signs the manage links and the calendar feed links, and must be 32 characters or more. Without it, bookings come without a manage link and owners can't make a calendar link. Changing it retires every link already sent.
  ```bash
  openssl rand -hex 32 | aws amplifygen3 var set MANAGE_LINK_SECRET --secret -e preview
  ```
- `RATE_LIMIT_BYPASS_TOKEN` (local and preview only, **never production**): a request with this value in the `x-rate-limit-bypass` header skips the rate limits, so the end-to-end checks can run. It must be 32 characters or more; without it, nothing skips them.
  ```bash
  openssl rand -hex 32 | aws amplifygen3 var set RATE_LIMIT_BYPASS_TOKEN --secret -e preview
  ```
- `PLACES_API_KEY`: an Amazon Location Service API key for the customer search (`/search`). With it, the search also lists other businesses nearby, and owners' addresses are put on the map when they save them. Without it, the search lists Agent Storefront businesses only, matched by city. Limit the key to the three actions the app uses; [lib/server/places.ts](lib/server/places.ts) has the command. Set `PLACES_ENABLED=false` to stop using it without removing it. Each instance makes at most 500 searches a day with it (about $1 at most).
  ```bash
  aws amplifygen3 var set PLACES_API_KEY --secret -e preview
  ```

## Keep-alive

On the free plan, Amplify pauses the whole backend once none of its environments has been used for 7 days. To prevent that, [`.github/workflows/keep-alive.yml`](.github/workflows/keep-alive.yml) calls `/api/cron/daily` once a day, and that route runs one database query. The same call tidies the demo: it removes visitors' demo bookings a day after they were made, and adds the next few days' sample bookings. It needs these settings:

- **GitHub repository secrets:** `KEEPALIVE_URL` (the base URL to ping) and `CRON_SECRET`.
- **Amplify secret:** the same `CRON_SECRET`, set with `aws amplifygen3 var set CRON_SECRET --secret`.

## License

[MIT](LICENSE)
