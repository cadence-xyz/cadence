export interface OraclePricePoint {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  publishTime: number;
  source: "binance+coinbase" | "binance" | "coinbase";
}

const SYMBOLS: Array<OraclePricePoint["symbol"]> = ["SOL", "BTC", "ETH"];

async function fetchBinancePrices(): Promise<Partial<Record<OraclePricePoint["symbol"], number>>> {
  const pairParam = encodeURIComponent(JSON.stringify(SYMBOLS.map((s) => `${s}USDT`)));
  const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbols=${pairParam}`);
  if (!res.ok) throw new Error(`Binance returned ${res.status}`);
  const rows = (await res.json()) as Array<{ symbol: string; price: string }>;
  const out: Partial<Record<OraclePricePoint["symbol"], number>> = {};
  for (const row of rows) {
    const sym = row.symbol.replace(/USDT$/, "") as OraclePricePoint["symbol"];
    if (SYMBOLS.includes(sym)) {
      out[sym] = Number(row.price);
    }
  }
  return out;
}

async function fetchCoinbasePrice(symbol: OraclePricePoint["symbol"]): Promise<number> {
  const res = await fetch(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`);
  if (!res.ok) throw new Error(`Coinbase returned ${res.status}`);
  const data = (await res.json()) as { data?: { amount?: string } };
  const val = Number(data.data?.amount);
  if (!Number.isFinite(val)) throw new Error(`Invalid Coinbase price for ${symbol}`);
  return val;
}

/**
 * Fetches live spot prices from Binance and Coinbase in parallel, returning the
 * midpoint and cross-exchange spread as confidence. Falls back cleanly if one
 * exchange is temporarily unavailable.
 */
export async function fetchOraclePrices(): Promise<OraclePricePoint[]> {
  const now = Math.floor(Date.now() / 1000);
  const [binanceResult, coinbaseResults] = await Promise.all([
    fetchBinancePrices().catch(() => ({} as Partial<Record<OraclePricePoint["symbol"], number>>)),
    Promise.all(
      SYMBOLS.map(async (sym) => {
        try {
          return [sym, await fetchCoinbasePrice(sym)] as const;
        } catch {
          return [sym, undefined] as const;
        }
      }),
    ),
  ]);

  const coinbaseMap = Object.fromEntries(coinbaseResults) as Partial<
    Record<OraclePricePoint["symbol"], number>
  >;

  const points: OraclePricePoint[] = [];
  for (const symbol of SYMBOLS) {
    const b = binanceResult[symbol];
    const c = coinbaseMap[symbol];
    if (typeof b === "number" && typeof c === "number") {
      points.push({
        symbol,
        priceUsd: (b + c) / 2,
        confidenceUsd: Math.abs(b - c) / 2,
        publishTime: now,
        source: "binance+coinbase",
      });
    } else if (typeof b === "number") {
      points.push({
        symbol,
        priceUsd: b,
        confidenceUsd: b * 0.001,
        publishTime: now,
        source: "binance",
      });
    } else if (typeof c === "number") {
      points.push({
        symbol,
        priceUsd: c,
        confidenceUsd: c * 0.001,
        publishTime: now,
        source: "coinbase",
      });
    }
  }

  if (points.length === 0) {
    throw new Error("All oracle price feeds failed");
  }
  return points;
}
