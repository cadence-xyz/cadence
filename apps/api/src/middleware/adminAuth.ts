import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.js";

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function createAdminAuthMiddleware(opts: {
  network: "devnet" | "mainnet-beta";
  adminApiKey?: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!opts.adminApiKey) {
      if (opts.network === "mainnet-beta") {
        res.status(503).json({
          error:
            "ADMIN_API_KEY must be configured on mainnet-beta before mutative endpoints can be called.",
        });
        return;
      }
      next();
      return;
    }

    const headerKey = req.header("x-api-key");
    const authHeader = req.header("authorization");
    const bearerKey = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : undefined;
    const provided = headerKey || bearerKey;

    if (!provided || !constantTimeEquals(provided, opts.adminApiKey)) {
      res.status(401).json({ error: "Unauthorized: invalid or missing admin API key" });
      return;
    }

    next();
  };
}

export const requireAdminAuth = createAdminAuthMiddleware({
  network: config.SOLANA_NETWORK,
  adminApiKey: config.ADMIN_API_KEY,
});
