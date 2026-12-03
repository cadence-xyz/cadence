import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { requireAdminAuth } from "../middleware/adminAuth.js";
import { fetchOraclePrices, fetchSol24hHistory } from "../services/oracle.js";
import { computeRealizedAnnualVol } from "../services/pricing.js";
import { getResolutionProofs } from "../services/registry.js";
import {
  createRollingMarket,
  createStrikeLadder,
  resolveDueMarkets,
} from "../services/roller.js";
import {
  authorityPubkey,
  canSignAuthority,
  getTreasurySummary,
  listMarkets,
} from "../services/solana.js";

export const marketsRouter = Router();

const rollMarketSchema = z.object({
  symbol: z.enum(["SOL", "BTC", "ETH"]).default("SOL"),
  direction: z.enum(["above", "below"]).optional(),
  offsetPct: z.coerce.number().min(-25).max(25).default(0),
  durationSecs: z.coerce.number().int().min(300).max(86400).default(3600),
  depositUsdc: z.coerce.number().min(5).max(500).default(10),
  annualVol: z.coerce.number().min(0.1).max(3).optional(),
  autoRoll: z.boolean().default(false),
});

const ladderSchema = z.object({
  symbol: z.enum(["SOL", "BTC", "ETH"]).default("SOL"),
  durationSecs: z.coerce.number().int().min(300).max(86400).default(3600),
  depositUsdc: z.coerce.number().min(5).max(500).default(10),
  offsets: z.array(z.number().min(-25).max(25)).min(1).max(6).default([-1, 0, 1]),
  annualVol: z.coerce.number().min(0.1).max(3).optional(),
  autoRoll: z.boolean().default(false),
});

marketsRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "cadence-api",
    network: config.SOLANA_NETWORK,
    usdcMint: config.USDC_MINT,
    authorityPubkey,
    canSignAuthority,
    autoRollEnabled: config.AUTO_ROLL_ENABLED,
    maxActiveMarkets: config.MAX_ACTIVE_MARKETS,
  });
});

marketsRouter.get("/markets", async (req, res, next) => {
  try {
    const includeExpired = req.query.all === "true";
    const markets = await listMarkets(!includeExpired);
    res.json({ count: markets.length, markets });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get("/treasury", (_req, res) => {
  res.json(getTreasurySummary());
});

marketsRouter.get("/oracle/prices", async (_req, res, next) => {
  try {
    const [prices, solCloses] = await Promise.all([
      fetchOraclePrices(),
      fetchSol24hHistory(),
    ]);
    const realizedVol24h = computeRealizedAnnualVol(solCloses, 3600);
    res.json({ prices, solSparkline24h: solCloses, realizedVol24h });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get("/resolutions", (_req, res) => {
  const resolutions = getResolutionProofs();
  res.json({ count: resolutions.length, resolutions });
});

marketsRouter.post("/markets/roll", requireAdminAuth, async (req, res, next) => {
  try {
    const parsed = rollMarketSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const created = await createRollingMarket(parsed.data);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});

marketsRouter.post("/markets/ladder", requireAdminAuth, async (req, res, next) => {
  try {
    const parsed = ladderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const result = await createStrikeLadder(parsed.data);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

marketsRouter.post("/markets/resolve-due", requireAdminAuth, async (_req, res, next) => {
  try {
    const result = await resolveDueMarkets();
    res.json(result);
  } catch (err) {
    next(err);
  }
});
