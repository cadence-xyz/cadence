# Cadence

Rolling micro-markets and crowd-bootstrapped prediction vaults on Solana, powered by the `$PREDICT` pm-AMM.

## Concept (Option A)
- **Auto-rolling short-duration markets** (15m / 1h / daily SOL, BTC, ETH price targets and live events) using pm-AMM dynamic liquidity decay (`sqrt(T - t)`).
- **Crowd-bootstrapped Commitment Vaults** (pm-AMM market types 04 and 05) so anyone can fund and launch a market in seconds and become an LP.
- **Automated Oracle Resolution** via Express 5 + Prisma + Postgres + Pyth/price feeds, solving pm-AMM's manual resolution gap with verifiable settlement logs.
- **Real-time Indexing & UX** using OrbitFlare WebSockets + React/TypeScript trading terminal.

## Hackathon Targets
- **Main Track ($100K):** Perps and Prediction Markets on Solana (Dec 1-8, 2026)
- **Sponsor Bounty ($1K + up to $25K Backable):** Best use of the pm-AMM by PREDICT (Spark)
