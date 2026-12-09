# Agent Storefront

Make an independent appointment business bookable by AI assistants in five minutes.

> Work in progress for the AWS **Amplify Your Ideas** hackathon (#AWSAmplifyCompetition), category *commercial potential*.

**Live:** https://agent-storefront.amplify.app (a placeholder until the first features ship)

## What works so far

- **An owner dashboard.** Sign up with email and password, then set up the business: profile and booking rules, services and prices, weekly opening hours, days off, publishing, and upcoming bookings to confirm, decline or cancel.
- **A booking page per business** at `/b/<slug>`, with schema.org JSON-LD (business type, opening hours, services and a ReserveAction) so search engines and agents can read it. Customers pick a service, a day and an open time, and get a confirmation code.
- **No double bookings.** A Postgres exclusion constraint refuses overlapping bookings, and `book_slot()` re-checks every rule when a booking is made. Ten simultaneous requests for one slot give exactly one booking.

## Coming next

- **An MCP endpoint for AI assistants.** Assistants can find a business, check availability and book an appointment.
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

## Tests

```bash
npm test
```

runs the availability engine's unit tests, daylight-saving changeovers included.

With `aws amplifygen3 local run` up, the end-to-end check runs the whole booking flow against the local stack: publishing, the JSON-LD, 10 simultaneous bookings of one slot, the booking rules, row level security and daylight-saving parity with the database. It signs up two `@example.com` test owners and prints the commands to delete them.

```bash
AMPLIFY_BACKEND_URL=http://localhost:3001 AMPLIFY_BACKEND_PUBLISHABLE_KEY=hpk_v1.local \
SITE_URL=http://localhost:3000 E2E_PASSWORD="$(openssl rand -base64 18)" npm run test:e2e
```

To run it against a preview deployment, take `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` from `aws amplifygen3 deployment get -e preview --output json` and set `SITE_URL` to the preview URL. Never run it against production. `scripts/edge-cache-check.mjs` measures, on a deployment, how long cached open times and booking pages stay stale.

## Deploy

```bash
aws amplifygen3 deploy                 # preview
aws amplifygen3 deploy -e production   # production
```

## Keep-alive

On the free plan, Amplify pauses the whole backend once none of its environments has been used for 7 days. To prevent that, [`.github/workflows/keep-alive.yml`](.github/workflows/keep-alive.yml) calls `/api/cron/daily` once a day, and that route runs one database query. It needs these settings:

- **GitHub repository secrets:** `KEEPALIVE_URL` (the base URL to ping) and `CRON_SECRET`.
- **Amplify secret:** the same `CRON_SECRET`, set with `aws amplifygen3 var set CRON_SECRET --secret`.

## License

[MIT](LICENSE)
