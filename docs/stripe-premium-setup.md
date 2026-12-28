# Alpha Genesis Stripe premium payments — setup

Premium payment — not a trading deposit. Paper/demo trading stays paper/demo.
Premium sells tool access only (more AI/agent runs). It never promises
profit, returns, or winning trades, and it is not an AGW sale.

Tiers already in the app:

- **Alpha Pro — $19 CAD/month**
- **Operator — $49 CAD/month**

Checkout stays OFF and takes no payment until every value below is in
Render and `STRIPE_CHECKOUT_ENABLED` is exactly `true`. Card details are
entered only on Stripe's hosted checkout page; Alpha never sees them.

## 1. Stripe Dashboard — TEST mode first

1. Open the Stripe Dashboard and turn on **Test mode**.
2. **Product catalog → Add product**: `Alpha Pro`, recurring price
   **$19 CAD / month**. Copy its Price ID.
3. **Product catalog → Add product**: `Operator`, recurring price
   **$49 CAD / month**. Copy its Price ID.
4. **Developers → Webhooks → Add endpoint**:
   - Endpoint URL:
     `https://alpha-genesis-project.onrender.com/api/premium/checkout/webhook`
   - Events: `checkout.session.completed`,
     `customer.subscription.created`, `customer.subscription.updated`,
     `customer.subscription.deleted`
   - Copy the endpoint's signing secret.
5. **Developers → API keys**: copy the **test** secret key.
6. Optional but recommended: **Settings → Billing → Customer portal** —
   turn the portal on so Manage / cancel works for subscribers.

Copy each value only into Render in the next step — never into chat,
code, or this repo.

## 2. Render — alpha-genesis-env Environment Group

Render Dashboard → Environment Groups → `alpha-genesis-env` → add/edit
rows, **name on the left, value on the right**:

| Name (left) | Value (right) |
|---|---|
| `STRIPE_SECRET_KEY` | Stripe **test** secret key |
| `STRIPE_PRICE_ALPHA_PRO` | Alpha Pro test Price ID |
| `STRIPE_PRICE_OPERATOR` | Operator test Price ID |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret |
| `STRIPE_CHECKOUT_ENABLED` | `true` |
| `ALPHA_PUBLIC_BASE_URL` | `https://alpha-genesis-project.onrender.com` |

Save, then wait for the `alpha_genesis_project` deploy to show **Live**
before testing. Check
`https://alpha-genesis-project.onrender.com/api/premium/checkout/status`
— `checkoutReady` should be `true` and `missingEnvNames` empty. The
status page shows names/booleans only, never secret values.

## 3. Test the whole flow in test mode

1. Sign in to Alpha Genesis, open **Waitlist, Leaderboard & Premium**.
2. Click **Alpha Pro — $19 CAD/month** and pay on Stripe with the test
   card `4242 4242 4242 4242`, any future expiry, any CVC.
3. Back in Alpha you should see the payment-received notice, and your
   plan should show **premium** once Stripe's webhook lands.
4. Click **Manage / cancel subscription** and confirm the Stripe
   customer portal opens; cancel there and confirm the plan returns to
   free after the subscription ends/is deleted.
5. Also test cancelling at checkout — no payment should be taken.

## 4. Go live (only after test mode passes)

1. Complete Stripe account activation (identity, bank, tax details) in
   Stripe only.
2. Turn **Test mode off** and repeat step 1 in live mode: live products/
   prices, live webhook endpoint (same URL/events), live secret key.
3. Replace the `STRIPE_*` values in Render `alpha-genesis-env` with the
   live values, keep `STRIPE_CHECKOUT_ENABLED=true`, save, wait for
   **Live**, and re-check the status endpoint.
4. Make one small real purchase yourself and refund/cancel it in Stripe
   to prove live mode end to end before advertising premium.

To stop payments instantly, set `STRIPE_CHECKOUT_ENABLED` to `false` in
Render and save; checkout returns to the honest not-configured state.
