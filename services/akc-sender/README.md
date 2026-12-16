# akc-sender

Sends approved AKC withdrawals from the hot wallet. Runs on the VPS, never on
Vercel. Design and safety rules: the "AKC Phase 2: Withdraw to Wallet" plan and
the header of `index.mjs`.

## Setup (once)

1. Run `supabase/akc-withdrawals.sql` (after `akc-rewards.sql`).
2. Give the sender role a password, in the Supabase SQL editor:
   `alter role akc_sender with login password '<long random password>';`
3. On the VPS, as a dedicated user:
   ```
   mkdir -p /etc/akc-sender && chmod 700 /etc/akc-sender
   solana-keygen new -o /etc/akc-sender/hot-wallet.json   # a NEW keypair, small float only
   chmod 600 /etc/akc-sender/hot-wallet.json
   cp .env.example .env && chmod 600 .env                  # fill it in
   npm ci && npm start                                     # or a systemd unit
   ```
4. In Vercel: `AKC_SENDER_WEBHOOK_SECRET` (same as the VPS), `AKC_HOT_WALLET_ADDRESS`,
   `NEXT_PUBLIC_SOLANA_CLUSTER`, and on devnet `AKC_MINT` (the test mint).

## Going live

Keep `SOLANA_CLUSTER=devnet` until every gate in the plan is cleared (legal
review, cold storage, liquidity, listings). Then switch both the VPS and Vercel
to `mainnet-beta` with the real mint, fund the hot wallet with a small float
from the cold wallet, and open withdrawals to invited customers only from
`/admin/akc`.

## What it never does

- Credit AKC for tokens sent to DonutDash (withdrawals only).
- Touch the cold treasury: refills are manual, from the Ledger.
- Read customer data: the `akc_sender` role can only call its eight functions.
