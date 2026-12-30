# CS Metrics Dashboard

Executive customer-service dashboard for refunds, disputes, support response times, and subscriptions. Built with Next.js App Router, TypeScript, Tailwind CSS, Recharts, and Supabase. Designed to deploy on Vercel.

All reporting uses **event date** in **America/Los_Angeles**, currency **USD**, with **dollar % as the primary rate** and **count % shown alongside**.

## What it shows

- Global date range: last 7 / 30 / 90 days, or a custom `YYYY-MM-DD` range in America/Los_Angeles
- Sync freshness for Shopify Orders, Shopify Payments Disputes, PayPal, Convesio, Commslayer, CheckoutChamp, and Loop
- Per-processor refund and dispute rates, volumes, and pre-dispute alerts
- Commslayer CS responses, tickets replied, FRT, and ART
- Subscription activity and churn
- WNW reason breakdowns for refunds, disputes, and cancellations

Missing credentials, sync errors, and never-synced sources render as **Awaiting credentials** or **Sync error** with `—`. They are never shown as `0%`.

## Database

The schema is already applied in the dedicated Supabase project. A copy of the migration lives at `supabase/migrations/001_init_cs_dashboard.sql`.

Tables:

- `transactions`, `refunds`, `disputes`
- `support_metrics`
- `subscriptions`, `subscription_daily_snapshots`
- `sync_runs`

RLS is enabled. The app reads and writes **only on the server** with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Never expose the service role key to the browser.

## Local development

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Verification:

```bash
npx tsc --noEmit
npm test
npm run build
```

## Environment variables

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only service role key |
| `CRON_SECRET` | Bearer token for `/api/cron/sync` and `/api/sync` |
| `SYNC_LOOKBACK_DAYS` | Optional sync window, default 90 |
| `SHOPIFY_STORE_DOMAIN` | `your-store.myshopify.com` |
| `SHOPIFY_ADMIN_ACCESS_TOKEN` | Read-only Admin API token |
| `SHOPIFY_API_VERSION` | Optional, default `2026-01` |
| `PAYPAL_CLIENT_ID` / `PAYPAL_CLIENT_SECRET` | Single PayPal REST app |
| `PAYPAL_ACCOUNTS_JSON` | Optional multi-account JSON array |
| `PAYPAL_ENV` | `live` or `sandbox` |
| `COMMSLAYER_API_TOKEN` | Read-only integration token with `reports:read` |
| `COMMSLAYER_ACCOUNT_ID` | Optional account label |
| `COMMSLAYER_API_BASE_URL` | Default `https://app.commslayer.com/api/integration/v1` |
| `COMMSLAYER_CSV_PATH` | Optional per-agent CSV fallback |
| `CHECKOUTCHAMP_LOGIN_ID` / `CHECKOUTCHAMP_PASSWORD` | Read-only API user |
| `CHECKOUTCHAMP_API_BASE_URL` | Default `https://api.checkoutchamp.com` |
| `CONVESIO_API_KEY` | Read-only ConvesioPay secret |
| `CONVESIO_API_BASE_URL` | Default `https://api.convesiopay.com` |
| `CONVESIO_CSV_PATH` | Optional CSV fallback |
| `LOOP_API_KEY` | Read-only Loop admin token |
| `LOOP_API_BASE_URL` | Default `https://api.loopsubscriptions.com/admin/2026-04` |

## Read-only source credentials

Every sync module uses read-only endpoints. The dashboard never mutates orders, refunds, disputes, subscriptions, or tickets.

### Shopify

Create a custom app with read-only scopes:

- `read_orders` (and `read_all_orders` if you need orders older than 60 days)
- For disputes: `read_shopify_payments_accounts` and `read_shopify_payments_disputes`

Orders/refunds sync independently of disputes. If the disputes scope is denied, `shopify_payments_disputes` is stored as `pending_credentials` with the missing-scope instructions.

Payment gateways are mapped to `shopify_payments`, `paypal`, `convesio`, or `other`. Processor cards prefer the native processor source when that source has synced, so PayPal volume is not double-counted from Shopify and PayPal together.

### PayPal

Create a REST app with Transaction Search and customer disputes **read** scopes. For multiple accounts, set:

```json
[{"label":"main","clientId":"...","clientSecret":"...","env":"live"}]
```

### Commslayer

Create an integration token with `reports:read`. The sync reads `/reports/daily`. You can also point `COMMSLAYER_CSV_PATH` at a per-agent export containing `Tickets Replied`, `Messages Sent`, `Private Notes Sent`, `First Response Time`, and `Avg Response Time`.

### CheckoutChamp

Create an API user limited to query endpoints (`transactions/query`, `purchase/query`). Whitelist the server IP if required.

### Convesio

Use a secret key that can list payments. `GET /v1/payments` is read-only. CSV import is available as a fallback.

### Loop

Generate an admin token with read scopes for subscriptions and cancellation flow logs.

## API

- `GET /api/dashboard?preset=7d|30d|90d|custom&start=YYYY-MM-DD&end=YYYY-MM-DD&processor=all|shopify_payments|paypal|convesio&platform=all|checkoutchamp|loop|shopify`
- `GET /api/cron/sync` — Vercel Cron, `Authorization: Bearer $CRON_SECRET`
- `POST /api/sync?source=paypal` — on-demand sync, same bearer token

`vercel.json` schedules the cron at `0 8 * * *` (08:00 UTC, midnight Pacific Standard Time) so it stays compatible with the Vercel Hobby plan.

## Vercel deployment

1. Import `TeamAmala/cs-metrics-dashboard` into the Amala Vercel team.
2. Add the environment variables from `.env.example`.
3. Set `CRON_SECRET` and confirm the cron job is enabled.
4. Deploy. After the first successful sync, processor cards switch from **Awaiting credentials** to live rates.

## Metric definitions

- Refund rate ($): `SUM(refunds.amount_usd) / SUM(transactions.amount_usd) * 100`
- Refund rate (count): `COUNT(refunds) / COUNT(transactions) * 100`
- Dispute rate ($): filed `chargeback` dollars / transaction dollars
- Dispute rate (count): filed `chargeback` count / transaction count
- `inquiry` and `pre_dispute_alert` are excluded from dispute rates
- Churn rate: cancellations / starting active subscribers
- Visual targets: refund rate < 8%, dispute ratio < 1%, FRT < 4h

Blank or unrecognized refund, dispute, and cancellation reasons are stored as `Uncategorised`. Raw values are preserved in `raw_reason`.
