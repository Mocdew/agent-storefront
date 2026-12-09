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
