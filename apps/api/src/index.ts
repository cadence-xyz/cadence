import cors from "cors";
import express from "express";
import pino from "pino";
import { pinoHttp } from "pino-http";
import { config } from "./config.js";
import { marketsRouter } from "./routes/markets.js";
import { resolveDueMarkets } from "./services/roller.js";
import { authorityPubkey, canSignAuthority } from "./services/solana.js";

const logger = pino({ name: "cadence-api" });
const app = express();

app.use(cors());
app.use(express.json());
app.use(pinoHttp({ logger }));

app.use("/api", marketsRouter);

app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    logger.error({ err }, "Unhandled API error");
    res.status(500).json({ error: err.message || "Internal server error" });
  },
);

if (canSignAuthority) {
  setInterval(async () => {
    try {
      const { resolved, rolled } = await resolveDueMarkets();
      if (resolved.length > 0) {
        logger.info(
          { resolved: resolved.length, rolled: rolled.length },
          "Auto-resolved and rolled due Cadence markets",
        );
      }
    } catch (err) {
      logger.warn({ err }, "Auto-resolver tick failed");
    }
  }, 30_000);
}

app.listen(config.PORT, () => {
  logger.info(
    {
      port: config.PORT,
      network: config.SOLANA_NETWORK,
      authorityPubkey,
      canSignAuthority,
    },
    "Cadence API listening",
  );
});
