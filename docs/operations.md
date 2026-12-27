# Operations

How to run the app somewhere other than your laptop, and how the author's AWS deployment works. For settings see [configuration.md](configuration.md); for the management CLI see [MANAGE.md](../MANAGE.md).

## What a deployment needs

Self-hosting does not require AWS. The app is:

- **Backend:** one Node 24 process. Build with `npm run build:backend` (it builds the shared package first), then run `npm start --prefix backend` (`node --env-file=../.env dist/index.js`), or `node dist/index.js` from `backend/` with the variables in the environment. It serves the API and, with local image storage, generated images.
- **Database:** a SQLite file on local disk (`SQLITE_DB_PATH`), migrated automatically on startup. Back it up; there is nothing else stateful except images.
- **Frontend:** static files from `npm run build` (`frontend/dist`), served by any web server, with `/api/*` proxied to the backend (or `VITE_API_BASE_URL` pointing at the backend's origin).
- **Images:** a local directory (`IMAGE_STORAGE_PROVIDER=local`) or an S3 bucket behind a public URL.
- **TLS and a domain** if anyone other than you will sign in (Google OAuth and secure cookies need https).

The AWS setup below is one way to provide those pieces. What an instance stores and sends to AI providers is described in [privacy-and-data.md](privacy-and-data.md).

## AWS (the author's production setup)

The app deploys to AWS via GitHub Actions (`.github/workflows/deploy.yml`). Infrastructure is provisioned with Terraform (`terraform/`):

| Resource | Purpose |
|---|---|
| AWS Lightsail | Ubuntu VPS running the Node backend behind Nginx |
| S3 | Frontend static files, generated images, database backups |
| CloudFront | CDN for frontend and images |
| Route53 | DNS for API and frontend domains |
| SSM Parameter Store | Secrets and app settings |

**First-time setup:**
1. Copy `terraform/terraform.tfvars.example` to `terraform/terraform.tfvars` and fill in your values.
2. Create the Terraform IAM user (`./scripts/create-terraform-user.sh`), then `terraform apply` in `terraform/`.
3. Fill in SSM parameters: `./scripts/fill-ssm-params.sh`.
4. Provision the TLS cert: `./scripts/provision-cert.sh`.
5. Bootstrap the instance: `./scripts/deploy/setup-service.sh`.
6. Create a `v*` tag (`./scripts/bump-version.sh`) and push it to trigger a full deploy.

**OS blueprint:** new instances use `lightsail_blueprint_id` (default `ubuntu_24_04`). Terraform ignores blueprint changes on an existing instance, so changing it never rebuilds the live server by accident. To move the live server to a new blueprint, back up the database (`backup-db.yml`), snapshot the instance and the `dnd-fam-ftw-data` disk, set `lightsail_blueprint_id` in `terraform.tfvars`, then run `terraform plan -replace=module.lightsail.aws_lightsail_instance.app` (the data disk must not be in the plan) and apply. Afterwards remove the old host key from `known_hosts`, run `./scripts/provision-cert.sh` and `./scripts/deploy/setup-service.sh`, and redeploy the current `v*` tag with the Deploy workflow (`force_backend` on).

### Security headers

The API sets `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin` on every response, including local pictures served by `express.static` (`backend/src/app.ts`). Its JWTs are signed and verified with HS256 only (`services/authService.ts`).

The frontend's CloudFront response headers policy (`terraform/modules/frontend/main.tf`) currently sends `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`. Proposed full policy, not applied yet (replace `<api-origin>` with the `api_url` output, for example `https://api.dnd-fam-ftw.erikzaadi.com`, and `<image-origin>` with the origin of `S3_IMAGE_PUBLIC_BASE_URL` when it is not the frontend domain; drop it otherwise):

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: <api-origin> <image-origin>; media-src 'self' blob: <api-origin>; connect-src 'self' <api-origin>; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'
```

- `script-src 'self'`: the build has no inline scripts; this is the part that limits a future XSS.
- `style-src 'unsafe-inline'`: React `style` props and runtime-injected styles; the Google Fonts stylesheet is linked from `frontend/index.html`.
- `img-src data:`: the dragon favicon is an inline SVG data URL. `blob:` in `img-src`/`media-src` covers spoken narration (TTS audio blobs).
- `connect-src <api-origin>`: `apiFetch` and the live update `EventSource` streams.

After applying it, check sign-in (email code and Google), TV sign-in, the MCP OAuth consent page, pictures, music and narration audio, with the browser console open for CSP violations. `Content-Security-Policy-Report-Only` with the same value is a safe first step.

### Shared story link previews

Chat apps read link previews from the HTML without running JavaScript. For a shared story to show its own title and picture, `/story/*` on the frontend domain has to be answered by the backend's `GET /preview/story/:token`, which returns the built `index.html` (fetched from `FRONTEND_URL` and kept for a minute) with the story's Open Graph and Twitter tags and `noindex`. Unknown and revoked links get the site's generic tags. The page then loads the app as usual.

Shared heroes work the same way: `/hero/*` goes to `GET /preview/hero/:token`, with the hero's name, level and portrait.

On AWS this needs a CloudFront cache behavior for `/story/*`, and another for `/hero/*`, whose origin is the API domain (HTTPS only) with origin path `/preview`, caching disabled (the backend answers `Cache-Control: no-store`, so a revoked link loses its preview at once) and no cookies or query strings forwarded. Until that behavior exists, `/story/*` falls back to the plain `index.html` and the generic preview. Scene pictures show only when image URLs are absolute (S3 storage, or an absolute `LOCAL_IMAGE_PUBLIC_BASE_URL`); otherwise the generic picture is used.

## Legacy: laptop / home server at a subpath

The app can also run at a subpath (`/dnd-fam-ftw/`) behind Nginx on a Linux machine:

```bash
# First time setup on the server
./scripts/install-ubuntu.sh

# Push local changes to the server and restart
./scripts/re-deploy.sh
```

The backend runs as a systemd service. `re-deploy.sh` sets `VITE_BASE_PATH=/dnd-fam-ftw/` for the frontend build. MCP OAuth is not supported under a path prefix.

For shared story and hero link previews at a subpath, add these inside the same `server { ... }` block as the other `/dnd-fam-ftw/` locations, and set `APP_BASE_PATH=/dnd-fam-ftw/` and `FRONTEND_URL` for the backend:

```nginx
location /dnd-fam-ftw/story/ {
    proxy_pass http://localhost:3001/preview/story/;
    proxy_set_header Host $host;
}

location /dnd-fam-ftw/hero/ {
    proxy_pass http://localhost:3001/preview/hero/;
    proxy_set_header Host $host;
}
```

## Production management scripts (AWS)

Production commands run via SSH wrapper scripts under `scripts/deploy/`. These scripts:

1. Load config from `scripts/deploy/.env.deploy` (or exported env vars)
2. Open a temporary SSH tunnel to the Lightsail instance
3. Run the command remotely
4. Close the tunnel on exit

### Prerequisites

Copy `scripts/deploy/.env.deploy.example` to `scripts/deploy/.env.deploy` and fill in your values (host, SSH key path, etc.). Alternatively, export the required vars before running.

### dnd-fam-ftw-prod-cli - remote CLI

Runs management commands on the production instance. Same `<resource> <sub-command>` interface as the local CLI:

```bash
./dnd-fam-ftw-prod-cli users list
./dnd-fam-ftw-prod-cli users add someone@gmail.com "Their Name"
./dnd-fam-ftw-prod-cli namespaces list
./dnd-fam-ftw-prod-cli namespaces add-user <nsId> someone@gmail.com
./dnd-fam-ftw-prod-cli namespaces set-limits <nsId> --max-sessions 5 --max-turns 100
./dnd-fam-ftw-prod-cli sessions list --json
./dnd-fam-ftw-prod-cli metrics
./dnd-fam-ftw-prod-cli invite-requests list
```

### run-ssh.sh - interactive SSH session

Opens an interactive shell on the production instance.

```bash
./scripts/deploy/run-ssh.sh
```

### node-version.sh

Prints the Node.js version running on the instance. Useful for confirming upgrades.

```bash
./scripts/deploy/node-version.sh
```

### restart-instance.sh

Restarts the Lightsail instance via the AWS CLI. Use when the app is wedged and a service restart isn't enough.

```bash
./scripts/deploy/restart-instance.sh
```

### smoke-test.sh

Checks that the API health endpoint and frontend are reachable after a deploy.

```bash
./scripts/deploy/smoke-test.sh
```

### deploy-backend.sh

Manual backend deploy: builds the backend locally, rsyncs the `dist/` output to the instance, pulls parameters from SSM, writes the app env file, and restarts the systemd service. CI does not call it; `.github/workflows/deploy.yml` builds and writes `app.env` itself, from the same SSM parameters.

```bash
./scripts/deploy/deploy-backend.sh
```

### deploy-frontend.sh

Builds the frontend with production env vars, syncs the output to S3, and invalidates the CloudFront distribution. Called by CI but can be run manually.

```bash
./scripts/deploy/deploy-frontend.sh
```

### setup-service.sh

One-time bootstrap after a fresh instance. Creates app directories, installs the systemd service, and writes the Nginx config. Run once after `terraform apply` + cert provisioning.

```bash
./scripts/deploy/setup-service.sh
```

---

## One-time setup scripts

These run once during initial infrastructure setup. Not needed for day-to-day operations.

| Script | When to run |
|---|---|
| `./scripts/create-terraform-user.sh [aws-profile]` | Before first `terraform apply` - creates the IAM user and policy Terraform needs |
| `./scripts/fill-ssm-params.sh [aws-profile] [ssm-prefix]` | After `terraform apply` - fills SSM parameters with actual secret values |
| `./scripts/provision-cert.sh` | After `terraform apply` - obtains a Let's Encrypt TLS cert via DNS-01 / Route 53 |
| `./scripts/bump-version.sh [patch\|minor\|major]` | Create a new version tag (reads latest tag, increments patch by default, or minor/major with the rest reset to 0, opens the tag message in your editor prefilled with the commits since the last tag; push it yourself). With `--print` first it only prints the next tag and creates nothing (used by `release-draft.yml`). |
| `./scripts/publish-release.sh` | Publish the waiting draft release: shows its notes, asks (`y`, `n`, or `e` to edit the notes in `$EDITOR`, default vim, and save them to the draft), then publishes it. That creates the `v*` tag, which starts `deploy.yml` and deploys to production. Stops when no draft is waiting or `release-draft.yml` is still rebuilding it. |
| `./scripts/install-ubuntu.sh` | Legacy local laptop deploy - installs deps and systemd service on an Ubuntu server |
| `./scripts/re-deploy.sh` | Legacy local laptop deploy - pushes local changes and restarts the service |
| `./scripts/sync-to-server.sh` | Legacy local laptop deploy - rsync only, no restart |

### Email sign-in (SES) setup

Email, signup, and usage settings are **SSM parameters** under the SSM prefix (default `/dnd-fam-ftw/prod`). Both the CI deploy (`.github/workflows/deploy.yml`) and `deploy-backend.sh` append every parameter under that prefix to `app.env`, so SSM is the single source for them. Never create one with a placeholder value: an invalid value (e.g. `EMAIL_PROVIDER=PLACEHOLDER`) stops the new release from starting and the deploy rolls back.

| SSM parameter | Value |
| --- | --- |
| `EMAIL_PROVIDER` | `ses` (absent = no email sign-in) |
| `EMAIL_FROM` | `terraform output -raw email_from` |
| `SIGNUP_MODE` | `invite_only` (default when absent) or `open` |
| `SUPPORT_URL` | optional, e.g. `https://ko-fi.com/<you>` |
| `KOFI_VERIFICATION_TOKEN` | optional, SecureString, from Ko-fi > Settings > API |
| `MCP_ENABLED` | optional, `true` for the AI assistant pilot |
| `MCP_PUBLIC_URL` | optional, `https://<api domain>/mcp` |
| `MCP_DAILY_PAID_CALLS_PER_TOKEN` | optional, default 200 |
| `MCP_DEFAULT_TIERS` | optional, default `unlimited`, e.g. `unlimited,supporter` |
| `MCP_OAUTH_ENABLED` | optional, `true` for assistant sign-in (needs `MCP_PUBLIC_URL`) |
| `MCP_OAUTH_IDLE_DAYS` | optional, default 14, `0` keeps unused assistant connections |
| `DAILY_SPEND_LIMIT_USD` | optional, e.g. `3` |
| `SIGNUP_DAILY_CAP` | optional, default 25 |
| `SIGNUP_NOTIFY_EMAIL` | optional, default `ADMIN_EMAIL` |

`AUTH_MODE=enabled` is written by the deploy itself; `SES_REGION` falls back to the deploy's `AWS_REGION`.

1. **Terraform user permissions.** Re-run `./scripts/create-terraform-user.sh <admin-profile>` so the Terraform user gets the `SESManagement` statement from `terraform/terraform-iam-policy.json`. Existing keys stay valid.
2. **Infrastructure.** Set `mail_domain` (e.g. `mail.yourdomain.com`, under `hosted_zone_name`) in `terraform/terraform.tfvars`, then:
   ```bash
   cd terraform
   export AWS_PROFILE=dnd-fam-ftw-terraform
   terraform init
   terraform plan -out ses.plan    # expect module.email[0] creates + in-place app user policy update, no destroys
   terraform apply ses.plan
   terraform output -raw email_from
   ```
   This creates the SES domain identity with Easy DKIM, a custom MAIL FROM (`bounce.<mail_domain>`) with MX/SPF, a DMARC record, account-level suppression for bounces and complaints, and `ses:SendEmail` for the app IAM user scoped to that identity.
3. **Wait for verification** (`<region>` = `aws_region` from `terraform.tfvars`):
   ```bash
   aws sesv2 get-email-identity --region <region> --email-identity mail.yourdomain.com \
     --query '{Sending:VerifiedForSendingStatus,Dkim:DkimAttributes.Status}'
   ```
4. **Production access** (once per region, needs an admin profile; the Terraform user cannot request it):
   ```bash
   AWS_PROFILE=<admin-profile> aws sesv2 put-account-details --region <region> \
     --production-access-enabled --mail-type TRANSACTIONAL \
     --website-url https://app.yourdomain.com --contact-language EN \
     --use-case-description "One-time sign-in codes for a small family game, sent only on request, plus occasional owner notices. No marketing."
   aws sesv2 get-account --region <region> --query '{Production:ProductionAccessEnabled,Review:Details.ReviewDetails.Status,Quota:SendQuota}'
   ```
   Wait for `Production: true` (the sandbox only sends to verified addresses).
5. **Enable email sign-in** (signup stays invite-only):
   ```bash
   P=/dnd-fam-ftw/prod
   aws ssm put-parameter --region <region> --type String --name $P/EMAIL_PROVIDER --value ses
   aws ssm put-parameter --region <region> --type String --name $P/EMAIL_FROM --value "$(cd terraform && terraform output -raw email_from)"
   aws ssm put-parameter --region <region> --type String --name $P/SUPPORT_URL --value https://ko-fi.com/<you>        # optional
   aws ssm put-parameter --region <region> --type String --name $P/DAILY_SPEND_LIMIT_USD --value 3                    # optional
   ```
   Then deploy the backend: the Deploy workflow via workflow_dispatch with `force_backend` (SSM changes are not detected as code changes), or a version tag.
6. **Smoke test:** `./scripts/deploy/dnd-fam-ftw-prod-cli email-outbox send-test <address>` to a Gmail, an Outlook, and a non-Google custom-domain mailbox. Check spam placement and DKIM/SPF/DMARC pass in the headers. Then sign in with an email code from a fresh browser.
7. **Open signup:** `aws ssm put-parameter --region <region> --type String --overwrite --name $P/SIGNUP_MODE --value open` (create without `--overwrite` the first time) and force a backend deploy. Roll back with `--value invite_only` and another deploy; email and Google sign-in keep working for existing accounts.

---

## CI/CD

GitHub Actions handles automated deploys. Workflows live in `.github/workflows/`:

| Workflow | Trigger | What it does |
|---|---|---|
| `deploy.yml` | `v*` tag, manual | First runs `lint.yml` and `test.yml` (all jobs) on the exact SHA. Tags deploy backend and frontend; manual runs deploy what changed since the last deployed SHA (shared package, root package files, `.nvmrc` and the deploy workflow count for both; an unknown comparison SHA rebuilds). Backend ships as a versioned release with automatic rollback. Shares the `production-mutation` concurrency group with restores and is never cancelled mid-run. |
| `lint.yml` | Push, PR, manual, called by deploy | Lint + typecheck for shared, backend, frontend, workflows and shell scripts. Always reports the stable **Lint result** check (use it for branch protection). |
| `test.yml` | Push, PR, manual, called by deploy | Backend unit + integration, frontend unit, E2E (failure traces uploaded as artifacts). Always reports the stable **Test result** check. |
| `metrics.yml` | Sunday 10:00 UTC, manual | Gathers usage metrics, Ko-fi donations and TV sign-ins since the last report, and pending invite requests. Emails the full report, with an AI summary and every realm that played besides admin (the 25 busiest), to `SIGNUP_NOTIFY_EMAIL` (default `ADMIN_EMAIL`) through `cli email-outbox owner-report`, then sends a short Pushover ping. The run log and run page show counts only. The report window moves only after the email is queued and Pushover accepted the ping |
| `visual-snapshots.yml` | `v*` tag, manual | Runs Playwright visual snapshot tests against a seeded prod instance; compare against S3 baselines. First run: dispatch with `update_snapshots=true` to generate baselines. |
| `renew-cert.yml` | Scheduled (monthly) | Renews the Let's Encrypt cert via `certbot renew` |
| `backup-db.yml` | Daily 02:00 UTC, manual | Consistent copy via `VACUUM INTO` (`dist/scripts/backupDatabase.js`), integrity-checked, uploaded with a metadata JSON (app version, schema summary, counts) to `s3://<SNAPSHOTS_BUCKET_NAME>/db-backups/`. Retention follows the bucket lifecycle rule (90 days). Recovery point: up to ~24h. Requires a backend release that contains the backup script. |
| `restore-db.yml` | Manual only | Inputs: `backup_date` (YYYY-MM-DD), `target` = `drill` (default: restores into a disposable copy, starts the app on a spare port against it, verifies, deletes; production untouched) or `production` (verifies the backup, keeps a `.pre-restore-*` copy, restores, checks startup, ownership and readable sessions/history). Run a drill first. |
| `release-draft.yml` | Push to main; issue closed as completed; after `risk-label.yml` merges a PR; manual | Keeps one running draft GitHub Release, which is the changelog (there is no CHANGELOG.md). On every push to main, after a 30-second wait, `scripts/draft-release.sh add-merged-prs` rebuilds the draft from every pull request merged since the latest `v*` tag, each as its title, number, the issues it closes and its risk level (ending in "Thanks @login" when the author is neither the repo owner nor a bot such as the factory, Claude or Dependabot), so grouping stays right and none appears twice, and creates the draft when none is waiting. Runs share one concurrency group, so a newer push cancels a run still waiting or going, and a burst of merges ends up as one rebuild; the newest run always covers what a cancelled one would have added. Under **Features**, pull requests with no parent issue get their own line first, and ones whose closed issue has a parent are grouped under that parent's title. Pull requests that change only `.github/`, `deploy/`, `terraform/` or `scripts/` go under **CI and tooling** at the bottom; one that also touches game code is a feature. Text written by hand between the marker comment and the first heading is kept, and a run that would change nothing leaves the draft alone. The suggested version comes from `bump-version.sh --print`, picked by how many areas changed. A pull request counts under the issues it closes, or the ones it is "Part of" (for example `Part of #152`) when it closes none. Each parent issue, or an issue with no parent, is one group, and a feature pull request that names no issue is its own group. `patch` for at most one group with at most 4 pull requests, `minor` for two or more groups or a 5th pull request in one group. Bug fixes (every issue the pull request closes is labeled `bug`) are counted per bug, the issue they close or its parent: a bug whose fix took more than 2 pull requests makes it `minor`, smaller fixes keep it `patch`. CI and tooling pull requests don't count. The version only goes up. `scripts/draft-release.sh check-version-rule` checks the rule, who gets thanked and the risk counts against fixed cases with no GitHub calls, and the lint workflow runs it. When an issue closes as completed by someone with write access, `scripts/draft-release.sh issue-closed` closes its parent as completed if every sub-issue is now closed as completed (GitHub moves it to Done), and a grandparent the same way; a parent with a sub-issue closed as not planned stays open, with a Pushover notification asking a person to decide. When a parent is done, closed this way or by hand, it sends a Pushover notification that it's a good moment to release, with how many unreleased pull requests are low, medium and high risk ("all low" when they all are; ones merged without a `risk:*` label are counted apart), without creating a draft. Never publishes, tags, opens a pull request or deploys: publishing the draft creates the `v*` tag, which starts `deploy.yml`, and the next merged pull request starts a new draft. Publishing also fills that release's milestone (`release-milestone.yml`). Pushes made with `GITHUB_TOKEN` don't start workflows, so `risk-label.yml` starts this one after it merges a PR, with each issue it closed as `closed_issue`. Uses only `GITHUB_TOKEN` and the `PUSHOVER_TOKEN` and `PUSHOVER_USER` secrets. |
| `release-milestone.yml` | Release published; manual | `scripts/release-milestone.sh <tag>` puts everything that shipped in the release on a milestone named after its tag, so each issue shows its version and `milestone:v0.7.0` works in search: every pull request merged between the previous `v*` tag (the highest version below this one, even a tag with no release) and this tag, the same ones the draft release lists (`scripts/release-prs.sh` is shared by both scripts); every issue they close that is closed as completed; and every parent, walking up, whose sub-issues are all closed as completed, even if the parent itself isn't closed yet. An item already on another milestone keeps it (an issue keeps the first version it shipped in). The milestone is found by title and reused, reopened only when something new goes on it, then closed with a link to the release and the publish date as its due date, so a second run changes nothing. The job summary lists what was added, kept or skipped and why. A manual run with no tag backfills every published `v*` release, oldest first, and is a dry run (prints what it would change) unless `dry_run` is unticked. Skips drafts, prereleases and tags that don't start with `v`; issues that shipped only in tags with no release get no milestone. Never changes tags, releases, issue states, labels or statuses. Uses only `GITHUB_TOKEN` (`contents: read`, `issues: write`, `pull-requests: write`) and the `PUSHOVER_TOKEN` and `PUSHOVER_USER` secrets (failure notice). A release published with `GITHUB_TOKEN` starts no run; use a manual run then. |
| `parent-status.yml` | Issue status changed, closed or reopened; after each Claude Factory run; when the factory starts a build; manual | `scripts/parent-status.sh sync` keeps every open parent issue's status in step with its sub-issues: In progress while any open sub-issue is In progress or In review, Backlog when none is (never Todo, so the factory queue never picks a parent). A parent whose sub-issues are all closed is left to `release-draft.yml`, which closes it. Each run checks all open parents, so a cancelled pending run loses nothing. Uses only `GITHUB_TOKEN`. |
| `claude-factory.yml` | Issue moved to Todo (status category `planned`) or labeled `approved` by erikzaadi, after each successful build, every 15 minutes, manual | Claude (anthropics/claude-code-action) builds approved issues one at a time from a queue and opens one pull request each: small and focused, or split into unlabeled sub-issues when the work is large (`no-factory` on a sub-issue that needs workflow, deploy, terraform or `package.json` changes); runs install, lint, tsc and test first. Claude gets the issue and only erikzaadi's comments, from a file a step writes before it starts (`factory-issue.json`, kept out of git), and is refused the `gh` options that show comments. It can't edit `.github/`, `deploy/`, `scripts/deploy/`, `terraform/`, `package.json`, lockfiles, `.npmrc` or `.nvmrc`. An issue labeled `no-factory` (see [AGENTS.md](../AGENTS.md#issue-labels)) is never queued: an approval gets one comment saying it is built outside the factory, and a queued issue that gets the label leaves the queue. A build adds `runner:factory` to its issue. An approval re-reads the issue and queues it (the `factory-queued` label) only if it is still open and Todo (for the label: not already started or closed), so duplicate events or using both the board and the label queue it once. The build job runs in one concurrency group and always picks from the queue itself: the oldest queued issue that is still in Todo and was queued by the workflow. An issue moved out of Todo leaves the queue. The label sets the status to Todo, and the build sets In progress. A build that stops without a pull request (it split the issue into sub-issues, asked a question, or found an unmerged dependency) moves the issue to Backlog. Issue statuses are a GitHub public preview, so the label stays as a fallback. The job summary shows the final result and any API error (never the whole transcript). A failed build comments the error on the issue and moves it to Backlog (unless its pull request is open); move it back to Todo to retry. A build that fails because the Anthropic account is out of credits puts its issue back in Todo and the queue instead, and pauses the factory with the `factory-paused` repo label. While paused, each run first makes a one-turn test request with no tools; when it works, the run removes the label and builds as usual, so the factory resumes within 15 minutes of adding credits (a manual build-next run checks at once). Sends a Pushover notification when a build starts, when one fails, and once each when the factory pauses and resumes. Never merges, tags, bumps the version or deploys. Authenticates with Anthropic workload identity federation (no stored API key) and needs the Claude GitHub App on the repo. A manual run builds the next queued issue, or with mode `smoke` only says hello; both work once the file is on the default branch. |
| `issue-status.yml` | Test or Lint finishes on a PR; PR opened, reopened, new commit, ready for review or back to draft | Sets the status of each open issue named by a `Closes #N` line: **In review** once every check on the PR's latest commit has passed (including **Test result** and **Lint result**) and the PR isn't a draft, otherwise **In progress**. Moving an issue to In review also sends a Pushover notification that its PR is ready to merge (a plain curl, so still no PR code). Merging closes the issue, which GitHub sets to Done. Uses only `GITHUB_TOKEN` (`issues: write`, `pull-requests: read`, `checks: read`) and the `PUSHOVER_TOKEN` and `PUSHOVER_USER` secrets, never checks out PR code, skips forks. Issue statuses are a GitHub public preview. The checks-passed part works only once the file is on the default branch (`workflow_run`). |
| `pr-screenshots.yml` | PR that touches the frontend, `packages/shared` or the MCP turn card, forks included | Takes phone and wide pictures of the screens the PR's files map to (`frontend/tests/screens/screens.ts`, at most 8), on the merge base and on the PR, and uploads the ones that look different as the `pr-screenshots` artifact (14 days) with `changes.json`. A `Screens: car, home` line in the PR description adds screens and `Screens: none` skips them; it counts from the next push. Runs PR code, so it has no secrets and a read-only token. Not a required check. |
| `pr-screenshots-comment.yml` | `pr-screenshots.yml` finishes on a PR; every night; manually | `scripts/pr-screenshots.sh post` puts the pictures on the `ci-screenshots` branch, under `pr-<number>/<short sha>/`, and keeps one comment on the PR up to date. The nightly or manual run rewrites the branch to one commit with only open PRs' folders, so a closed PR's comment stops showing its pictures by the next day. Uses only `GITHUB_TOKEN` (`contents: write` for that branch, `pull-requests: write`, `actions: read`), checks out main and never PR code, and accepts only files from the artifact whose name, size and PNG signature fit. Works only once the file is on the default branch (`workflow_run`). |
| `risk-label.yml` | Lint or Test finishes on a PR, forks included | `scripts/label-risk.sh label` sets one of `risk:low`, `risk:medium`, `risk:high` and keeps one comment with the reasons up to date. The level is the higher of `scripts/risk-level.sh` (rules at the top of the script) and an optional `Risk: low\|medium\|high` line in the PR description; editing that line counts from the next Lint run. A level label erikzaadi set by hand stays, also after new commits, until it is removed. PRs from forks also get `risk:fork`. The comment also says whether the PR merges by itself. Each issue in this repository that the PR closes (`Closes #N`, not `Part of #N`) then gets the same level, higher or lower, with the other `risk:*` level labels removed and no comment, since an issue's label is a guess made before the code; a failure to label an issue is logged and does not fail the job. A second job then rebase-merges it (`scripts/label-risk.sh merge`) when it has `risk:low`, Lint and Test both passed on its latest commit, it targets main, has no conflicts, is not a draft or from a fork, and has no `hold` label. After a merge it closes the issues the PR closes, starts `release-draft.yml` (once per closed issue, so finished parents close too) and `parent-status.yml`, and deletes the branch unless another open PR is based on it, because merges with the built-in token do none of that; Lint and Test therefore don't run on main for that merge, only in the next deploy. Removing `hold`, or marking a draft ready, counts from the next Lint or Test run: rerun one, or merge by hand. Uses only `GITHUB_TOKEN`, checks out main and never PR code. Works only once the file is on the default branch (`workflow_run`). |

Required GitHub secrets (in the `production` environment): `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `LIGHTSAIL_INSTANCE_NAME`, `LIGHTSAIL_HOST`, `SSH_PRIVATE_KEY`, `API_DOMAIN`, `FRONTEND_DOMAIN`, `FRONTEND_BUCKET_NAME`, `IMAGE_BUCKET_NAME`, `CF_DIST_ID`.
Required GitHub variable (in the `production` environment): `SNAPSHOTS_BUCKET_NAME`.

The factory board's Status column uses the issue status names (Backlog, Todo, In progress, In review, Done), so cards follow the issues, and dragging a card to Todo queues it for a build.

Required repository variables for `claude-factory.yml` (IDs from the Anthropic Console, not secrets): `ANTHROPIC_FEDERATION_RULE_ID`, `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID`; optional `ANTHROPIC_WORKSPACE_ID` when the federation rule spans more than one workspace.

### Backend releases and rollback

The backend runs from `/opt/dnd-fam-ftw/current`, a symlink to `/opt/dnd-fam-ftw/releases/<release-id>`. Each deploy uploads a new release directory, keeps the previous `app.env` as `app.env.previous`, switches the symlink atomically, restarts, and verifies `/health` reports the new version (`/health` also reads the database and answers 503 when that read fails; only a direct call from the server itself, such as this verify step, also gets `db` and the `migrations` count, while calls through nginx get just `status` and `version`); if not, the previous release and env file are restored and the deploy fails. The newest 5 releases are kept. Right before activating, the deploy has the running release back up the database (the same integrity-checked `backupDatabase.js backup` as `backup-db.yml`) to `s3://<SNAPSHOTS_BUCKET_NAME>/db-backups/pre-deploy/<release-id>/app.db` with its metadata in `app.json`; the `db-backups/` lifecycle rule keeps these 90 days too. If that backup fails, the deploy stops before activating and Pushover says so. A first deploy with no running release, or one built before the backup script existed, skips it with a warning. `restore-db.yml` restores daily backups only for now; a pre-deploy backup can be inspected as in [Inspecting a backup locally](#inspecting-a-backup-locally). The release verify step calls `/health` on the server itself, so it also gets the `db` field, and requires `db: "ok"`: a release whose database read fails is rolled back like one with the wrong version. The deploy smoke test calls the public `/health`, which shows no database details, and fails when it answers 503. The first deploy after this change migrates the old plain `current/` directory into `releases/legacy-*` automatically.

Manual rollback (code/config only, never the database; schema migrations are additive so older releases run on the newer schema):

```bash
./scripts/deploy/rollback-backend.sh --list          # releases, * = active
./scripts/deploy/rollback-backend.sh                 # back to the release before the current one
./scripts/deploy/rollback-backend.sh <release-id>    # a specific release
./scripts/deploy/rollback-backend.sh --restore-env   # also restore app.env.previous
```

Frontend rollback: before each frontend deploy the live `index.html` and `version.json` are copied to `previous/` in the frontend bucket. If the smoke test fails after a frontend deploy, the deploy copies them back, invalidates CloudFront and fails the run; the old hashed assets are still in S3, so the previous release works as before. To test it, run Deploy manually with `force_frontend` and `simulate_smoke_failure`. To go back further by hand, re-run the Deploy workflow on the earlier tag with `force_frontend`. Old hashed assets stay in S3 for 30 days (pruned only after a passing smoke test), so open tabs keep working across releases.

Pause switch: while the repo has a `deploy-paused` label, the Deploy workflow still runs lint and tests, then stops before touching the server and says so (Pushover too). A failed deploy or a rollback (backend or frontend) adds the label and says so in the Pushover message. Delete the label to resume. A manual run with `force_paused` deploys even while the label exists.

### Inspecting a backup locally

Download a backup and run CLI commands against it:

```bash
# List available backups
aws s3 ls s3://<SNAPSHOTS_BUCKET_NAME>/db-backups/

# Download a backup
aws s3 cp s3://<SNAPSHOTS_BUCKET_NAME>/db-backups/app-YYYY-MM-DD.db ./app-backup.db

# Run CLI against the backup (full path required)
SQLITE_DB_PATH=${PWD}/app-backup.db ./dnd-fam-ftw-cli namespaces list
SQLITE_DB_PATH=${PWD}/app-backup.db ./dnd-fam-ftw-cli sessions list --json
```
