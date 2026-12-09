# Agent Storefront

Make an independent appointment business bookable by AI assistants in five minutes.

> Work in progress for the AWS **Amplify Your Ideas** hackathon (#AWSAmplifyCompetition), category *commercial potential*.

**Live:** https://agent-storefront.amplify.app (a placeholder until the first features ship)

## What it will do

- **An MCP endpoint for AI assistants.** Assistants can find a business, check availability and book an appointment.
- **A booking page per business,** with schema.org markup so search engines and agents can read it.
- **Five-minute onboarding.** The owner photographs a price list, and Amazon Bedrock turns it into services and prices.
- **A built-in assistant at `/try`** to test a booking end to end.
- **An owner dashboard** for bookings and opening hours.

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
