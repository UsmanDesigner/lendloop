# LendLoop

**Borrow what you need. Lend what you don't.**

A neighborhood tool-lending board. Neighbors list tools, ask to borrow each other's tools for a date range, and get automated notifications and overdue reminders through n8n.

Stack: Next.js 15 (App Router) · Clerk · Convex · n8n · TypeScript

---

## What it does

| Area | Details |
| --- | --- |
| Public page | Tagline, read-only list of available tools (name + category only), "Sign in to lend or borrow" via Clerk |
| Users | List tools (name, category, condition, description), edit/delete own listings, request to borrow for a date range, approve/decline requests on own tools, mark loans as returned, cancel own pending requests |
| Views | Browse (availability + category filter), My listings, My requests, Incoming requests |
| Admin | Remove any listing, see all loans, mark a lender as **Trusted Lender** |
| Automation | Request notifications on every status change, daily overdue reminders with write-back, error workflow |
| Bonus | Each loan shows recent automation activity, e.g. "Reminder sent 2 days ago" |

---

## Architecture

```
 Browser (Next.js + Clerk)
      │  Clerk JWT
      ▼
 Convex ──────────────────────────────────────────────┐
  queries / mutations   ← RBAC enforced here           │
  automation.ts                                        │
   ├─ enqueueLoanNotification (inside the mutation)    │
   └─ deliverNotification action ── HMAC-signed POST ──┼──▶ n8n: Loan request notification
                                                       │      verify HMAC → dedupe → notify → 200
  http.ts                                              │
   ├─ GET  /n8n/overdue-loans    ◀── HMAC-signed ──────┼──── n8n: Daily overdue reminders
   └─ POST /n8n/reminder-status  ◀── HMAC-signed ──────┘      fetch → remind → write back
                                                       n8n: Error handler (any failed run)
```

**Data model** (`convex/schema.ts`)

- `users`: Clerk `tokenIdentifier`, name, email, `role` (`admin` | `user`), `trustedLender`
- `tools`: owner, name, category, condition, description, `removed` (soft delete keeps loan history readable)
- `loans`: tool, borrower, lender, start/end date, status (`requested` → `approved` | `declined` | `cancelled`, `approved` → `returned`)
- `automationEvents`: one row per notification or reminder, unique `idempotencyKey`, status, attempts, timestamp

### Roles and access control

Every rule is enforced in Convex functions, not only in the UI (`convex/lib/auth.ts`):

- `requireUser` / `requireAdmin` / `requireToolOwnerOrAdmin` run at the top of each function.
- New users are always created as `user`. The role is never read from the client. Admins are promoted with an **internal** mutation that only the Convex dashboard or CLI can call.
- Users can edit and delete only their own listings. Admins can remove any listing but cannot edit other people's content.
- Only the lender can approve, decline or mark returned. Only the borrower can cancel. A user can't borrow their own tool.
- Approving re-checks for overlapping approved loans, so two lenders' clicks can't double-book a tool (Convex mutations are transactional).
- Admin-only queries (`admin.listUsers`, `loans.all`) throw for non-admins even if called directly.

---

## Local setup

### 1. Prerequisites

Node 20+, Docker (for n8n), a free [Clerk](https://clerk.com) app and a free [Convex](https://convex.dev) account.

### 2. Install and start Convex

```bash
npm install
npx convex dev          # logs in, creates a dev deployment, writes .env.local
```

### 3. Clerk

1. In Clerk, create a JWT template named **convex** (Clerk has a Convex preset).
2. Copy the Frontend API URL (issuer).
3. Set the env vars:

```bash
npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-app>.clerk.accounts.dev
```

Add to `.env.local` (see `.env.example`):

```
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
```

### 4. Run the app

```bash
npm run dev            # http://localhost:3000 (keep `npx convex dev` running)
```

Sign in once, then make yourself admin:

```bash
npx convex run users:setRole '{"email":"you@example.com","role":"admin"}'
```

### 5. n8n

```bash
cp .env.example .env    # set LENDLOOP_WEBHOOK_SECRET (openssl rand -hex 32), CONVEX_SITE_URL, N8N_ENCRYPTION_KEY
docker compose up -d    # http://localhost:5678
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```

In the n8n UI, open each workflow and activate it. The two main workflows already point to **LendLoop - Error handler** as their error workflow (Settings → Error workflow). If you import through the UI instead of the CLI, re-select it there.

Give Convex the same secret and the webhook URL:

```bash
npx convex env set LENDLOOP_WEBHOOK_SECRET <same value as in .env>
npx convex env set N8N_LOAN_WEBHOOK_URL https://<public-n8n-url>/webhook/lendloop-loan-events
```

> Convex runs in the cloud, so it can't reach `localhost:5678`. In development, expose n8n with a tunnel (`cloudflared tunnel --url http://localhost:5678` or ngrok) and use that URL, or use n8n Cloud. The overdue workflow calls *out* to Convex, so it works without a tunnel.

### Environment variables

| Where | Variable | Purpose |
| --- | --- | --- |
| Next.js `.env.local` | `NEXT_PUBLIC_CONVEX_URL` | Convex client URL (written by `convex dev`) |
| Next.js `.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | Clerk |
| Convex env | `CLERK_JWT_ISSUER_DOMAIN` | Lets Convex verify Clerk JWTs |
| Convex env | `LENDLOOP_WEBHOOK_SECRET` | HMAC secret shared with n8n |
| Convex env | `N8N_LOAN_WEBHOOK_URL` | n8n webhook for loan events |
| n8n `.env` | `LENDLOOP_WEBHOOK_SECRET` | Same HMAC secret |
| n8n `.env` | `CONVEX_SITE_URL` | Convex HTTP actions base URL (`*.convex.site`) |
| n8n `.env` | `N8N_ENCRYPTION_KEY` | Encrypts n8n's stored credentials |

No secret is in the code or in the exported workflow JSON. The Code nodes read secrets from `$env`, and the JSON only contains the variable names.

---

## Automations

### Request notification (`n8n/workflows/loan-request-notification.json`)

1. A loan mutation (`request`, `respond`, `cancel`, `markReturned`) calls `enqueueLoanNotification`. This writes an `automationEvents` row with key `notify:<loanId>:<status>` and schedules `deliverNotification`. Because it's scheduled inside the mutation, the webhook fires only if the mutation commits.
2. The action sends `{ "payload": "<json string>" }` with `x-lendloop-timestamp` and `x-lendloop-signature: sha256=HMAC(secret, timestamp + "." + payload)`. Sending the payload as a string means n8n verifies the exact bytes Convex signed, so JSON re-serialization can't break it.
3. n8n checks the signature (constant-time) and that the timestamp is within 5 minutes. It also drops duplicate `eventId`s using workflow static data. It builds the message and notifies the recipient (a logged mock by default), then returns 200. Bad signatures get a 401.
4. If n8n doesn't return 2xx, Convex retries up to 5 times with backoff (10s, 30s, 2m, 10m), then marks the event `failed` and logs an error.

Recipients: the lender gets new and cancelled requests. The borrower gets approved, declined and returned.

### Overdue reminders (`n8n/workflows/overdue-reminders.json`)

1. Runs daily at 09:00 and signs a `GET /n8n/overdue-loans` request (the signed string is the path, so a captured signature can't be reused on another endpoint).
2. Convex returns approved loans past their end date, skipping any that already got a reminder today.
3. n8n sends a reminder per borrower (mock log by default) and POSTs `{ loanId, reminderDate, status }`, signed over the raw body, to `/n8n/reminder-status`.
4. Convex upserts by key `reminder:<loanId>:<date>`, so retries never create a second record or reminder, and a late `failed` can't overwrite `sent`.

Both HTTP nodes retry 3 times. Any failure that survives the retries triggers **LendLoop - Error handler**, which logs a structured alert (swap in a Slack or Email node to page someone). Nothing fails silently: Convex-side failures are stored on the event and shown in the app.

The Code node sources live in `n8n/code/`. `npm run build:workflows` regenerates the JSON from them.

---

## Security and data-minimization decisions

- **Authorization on the server.** Every query and mutation checks identity and ownership in Convex. The UI only hides buttons.
- **No client-chosen roles.** Users start as `user`, and promotion is an internal mutation.
- **Public data is minimal.** The anonymous query returns only tool name and category, with no IDs, owners or descriptions. Signed-in users see the owner's first name and trust badge, never emails.
- **Webhooks carry only what the message needs:** recipient first name and email, tool name, dates and status. No user IDs, roles, descriptions or the other party's contact details. The overdue endpoint returns the same minimal shape.
- **Signed in both directions** with HMAC-SHA256, timestamp checks (5 min window) and constant-time comparison. Signing code is shared and unit-tested against the n8n code (`npm test`).
- **Secrets in env and credentials only.** `.env*` is git-ignored, and the workflows reference `$env` names.
- **Idempotency everywhere.** Unique keys for notifications and reminders, dedupe in n8n, and write-backs that upsert.
- **Validation.** Dates are checked server-side (no past starts, end ≥ start, max 30 days). Overlaps with approved loans are rejected, and text lengths are capped.
- **Soft deletes** keep loan history consistent, and pending requests on a removed tool are cancelled.

---

## Tests and checks

```bash
npm test          # HMAC sign/verify, replay/tamper rejection, n8n ↔ Convex signature parity, idempotency in n8n
npm run typecheck
npm run build
```

---

## What I'd change for production

- **Real delivery.** Swap the mock nodes for transactional email (Resend, Postmark) or Slack, and add user notification preferences and unsubscribe.
- **Stronger replay protection.** Store recent signature nonces instead of relying only on the 5-minute window. Rotate the shared secret using two active secrets during rollover.
- **Durable dedupe in n8n.** Use a small database or Redis instead of workflow static data. Run n8n in queue mode with Postgres, and alert through PagerDuty or Slack from the error workflow.
- **Roles in Clerk.** Sync roles to Clerk metadata through a webhook and audit-log every admin action (who removed what, who granted Trusted Lender).
- **Timezones.** Use the user's timezone for due dates and reminder timing, since everything is UTC today.
- **Scale.** Paginate the browse and admin lists, add rate limiting on requests, and add e2e tests (Playwright) for the main flows.
- **Observability.** Add Sentry for the frontend and Convex log streams, plus a dashboard of failed automation events with a retry button.
