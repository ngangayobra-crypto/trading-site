# Red Ledger

Red Ledger is a paper-trading simulator built with React, Vite, TypeScript, Supabase, PostgreSQL RLS, Recharts, and TanStack Query. Orders use virtual funds only; the application does not accept deposits or withdrawals and does not place real-money trades.

## Local setup

Create a file named .env.local in the project root with the browser-safe Supabase project URL and anon or publishable key:

- VITE_SUPABASE_URL=https://your-project.supabase.co
- VITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key

Then run npm install and npm run dev.

Vite does not load a file named env.local; the leading dot is required. The anon or publishable key is intended for browser use and relies on the database's RLS policies. Never put a service-role or other secret key in a VITE_ variable.

## Supabase schema

Apply the migrations in order:

1. supabase/migrations/202607300001_initial_paper_trading.sql
2. supabase/migrations/202608050001_auth_and_paper_trading.sql
3. supabase/migrations/202610160001_repair_account_provisioning.sql
4. supabase/migrations/202610160002_fix_paper_order_status_ambiguity.sql
5. supabase/migrations/202610160003_fix_paper_order_realized_pnl_ambiguity.sql
6. supabase/migrations/202610160004_admin_market_simulation.sql
7. supabase/migrations/202610160005_admin_user_controls.sql

The second migration installs the Auth provisioning trigger, the place_paper_order and cancel_paper_order RPCs, and public-readable market candles. New accounts receive their profile, virtual cash account, and primary watchlist through the database trigger. The UI uses the existing RLS-protected tables and RPCs; it does not write directly to balances, positions, orders, trades, or transactions.

The third migration reinstalls the signup trigger and fills in only missing profile, account, and watchlist rows for users who signed up before provisioning was installed. Existing profiles, balances, and watchlists are preserved.

The sixth migration adds admin-only RPCs to configure and advance simulated markets. The seventh adds audited admin RPCs for profile status/role, virtual cash, positions, open-order cancellation, and append-only trade cash corrections. Trade rows themselves are intentionally immutable. These controls work only for users with the existing admin role and only operate on paper-trading records. To update an already deployed project, run only migrations 202610160004 and 202610160005 in the Supabase SQL Editor; do not rerun the initial schema migrations.

Enable email/password sign-in in Supabase Auth. To let users sign in immediately without a confirmation email, open the Email provider's settings in Supabase Auth and turn off **Confirm Email**. Supabase controls this project-level setting; the app does not send a custom confirmation redirect. With confirmation enabled, Supabase returns no session until the user confirms their address. Admin access is granted through the protected profiles.role field in the database.

## Deploying to Vercel

Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in the Vercel project's environment variables and redeploy. vercel.json rewrites nested app URLs to the Vite entry page so React Router can handle direct links and refreshes.

## Data

Markets and price charts read from public.markets and public.market_candles. Candle intervals only display when rows exist for that market and interval. Portfolio, watchlists, orders, trades, transactions, and notifications are loaded for the signed-in user. The admin panel reads aggregate data and audit rows only when the database profile grants the admin role.

The admin simulation controls set the chance that the next generated candle closes up, down, or flat, plus its volatility limits. These probabilities influence simulated price direction only; they do not determine an individual paper trader's chance of winning. Each admin generation action appends one 1-hour candle and advances the simulated market price. Live-data markets cannot be advanced by these controls.
