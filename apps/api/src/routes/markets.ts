import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { fetchOraclePrices } from "../services/oracle.js";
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
  depositUsdc: z.coerce.number().min(10).max(500).default(15),
  annualVol: z.coerce.number().min(0.1).max(3).optional(),
  autoRoll: z.boolean().default(true),
});

const ladderSchema = z.object({
  symbol: z.enum(["SOL", "BTC", "ETH"]).default("SOL"),
  durationSecs: z.coerce.number().int().min(300).max(86400).default(3600),
  depositUsdc: z.coerce.number().min(10).max(500).default(15),
  offsets: z.array(z.number().min(-25).max(25)).min(1).max(6).default([-3, 0, 3]),
  annualVol: z.coerce.number().min(0.1).max(3).optional(),
  autoRoll: z.boolean().default(true),
});

marketsRouter.get("/health", (_req, res) => {
  res.json({
    ok: true,
    service: "cadence-api",
    network: config.SOLANA_NETWORK,
    authorityPubkey,
    canSignAuthority,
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
    const prices = await fetchOraclePrices();
    res.json({ prices });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get("/resolutions", (_req, res) => {
  const resolutions = getResolutionProofs();
  res.json({ count: resolutions.length, resolutions });
});

marketsRouter.post("/markets/roll", async (req, res, next) => {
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

marketsRouter.post("/markets/ladder", async (req, res, next) => {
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

marketsRouter.post("/markets/resolve-due", async (_req, res, next) => {
  try {
    const result = await resolveDueMarkets();
    res.json(result);
  } catch (err) {
    next(err);
  }
});
