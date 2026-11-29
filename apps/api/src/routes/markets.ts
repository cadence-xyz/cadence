import { Router } from "express";
import { z } from "zod";
import { config } from "../config.js";
import { fetchOraclePrices } from "../services/oracle.js";
import { getResolutionProofs } from "../services/registry.js";
import {
  createCrowdVault,
  createRollingMarket,
  resolveDueMarkets,
} from "../services/roller.js";
import {
  authorityPubkey,
  canSignAuthority,
  listMarkets,
  listVaults,
} from "../services/solana.js";

export const marketsRouter = Router();

const rollMarketSchema = z.object({
  symbol: z.enum(["SOL", "BTC", "ETH"]),
  durationSecs: z.coerce.number().int().min(300).max(86400).default(900),
  depositUsdc: z.coerce.number().min(10).max(500).default(50),
  autoRoll: z.boolean().default(true),
});

const createVaultSchema = z.object({
  name: z.string().min(3).max(64),
  commitDurationSecs: z.coerce.number().int().min(60).max(86400).default(600),
  marketDurationSecs: z.coerce.number().int().min(300).max(604800).default(3600),
  minTotalUsdc: z.coerce.number().min(10).max(1000).default(50),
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

marketsRouter.get("/vaults", async (_req, res, next) => {
  try {
    const vaults = await listVaults();
    res.json({ count: vaults.length, vaults });
  } catch (err) {
    next(err);
  }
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

marketsRouter.post("/markets/resolve-due", async (_req, res, next) => {
  try {
    const result = await resolveDueMarkets();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

marketsRouter.post("/vaults", async (req, res, next) => {
  try {
    const parsed = createVaultSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.flatten() });
      return;
    }
    const created = await createCrowdVault(parsed.data);
    res.status(201).json(created);
  } catch (err) {
    next(err);
  }
});
