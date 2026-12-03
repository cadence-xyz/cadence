export interface OraclePricePoint {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  change24hPct: number | null;
  publishTime: number;
  source: "binance+coinbase" | "binance" | "coinbase";
}

const SYMBOLS: Array<OraclePricePoint["symbol"]> = ["SOL", "BTC", "ETH"];

interface Binance24hTicker {
  symbol: string;
  lastPrice: string;
  priceChangePercent: string;
}

async function fetchBinance24h(): Promise<
  Partial<Record<OraclePricePoint["symbol"], { price: number; change24hPct: number }>>
> {
  const pairParam = encodeURIComponent(
    JSON.stringify(SYMBOLS.map((s) => `${s}USDT`)),
  );
  const res = await fetch(
    `https://api.binance.com/api/v3/ticker/24hr?symbols=${pairParam}`,
  );
  if (!res.ok) throw new Error(`Binance returned ${res.status}`);
  const rows = (await res.json()) as Binance24hTicker[];
  const out: Partial<
    Record<OraclePricePoint["symbol"], { price: number; change24hPct: number }>
  > = {};
  for (const row of rows) {
    const sym = row.symbol.replace(/USDT$/, "") as OraclePricePoint["symbol"];
    if (SYMBOLS.includes(sym)) {
      out[sym] = {
        price: Number(row.lastPrice),
        change24hPct: Number(row.priceChangePercent),
      };
    }
  }
  return out;
}

async function fetchCoinbasePrice(
  symbol: OraclePricePoint["symbol"],
): Promise<number> {
  const res = await fetch(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`);
  if (!res.ok) throw new Error(`Coinbase returned ${res.status}`);
  const data = (await res.json()) as { data?: { amount?: string } };
  const val = Number(data.data?.amount);
  if (!Number.isFinite(val)) throw new Error(`Invalid Coinbase price for ${symbol}`);
  return val;
}

/**
 * Fetches live spot prices and 24h % changes from Binance and Coinbase in parallel,
 * returning the midpoint and cross-exchange spread as confidence.
 */
export async function fetchOraclePrices(): Promise<OraclePricePoint[]> {
  const now = Math.floor(Date.now() / 1000);
  const [binanceResult, coinbaseResults] = await Promise.all([
    fetchBinance24h().catch(
      () =>
        ({}) as Partial<
          Record<OraclePricePoint["symbol"], { price: number; change24hPct: number }>
        >,
    ),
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
    if (b && typeof c === "number") {
      points.push({
        symbol,
        priceUsd: (b.price + c) / 2,
        confidenceUsd: Math.abs(b.price - c) / 2,
        change24hPct: Number.isFinite(b.change24hPct) ? b.change24hPct : null,
        publishTime: now,
        source: "binance+coinbase",
      });
    } else if (b) {
      points.push({
        symbol,
        priceUsd: b.price,
        confidenceUsd: b.price * 0.001,
        change24hPct: Number.isFinite(b.change24hPct) ? b.change24hPct : null,
        publishTime: now,
        source: "binance",
      });
    } else if (typeof c === "number") {
      points.push({
        symbol,
        priceUsd: c,
        confidenceUsd: c * 0.001,
        change24hPct: null,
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

let cachedSolHistory: { ts: number; closes: number[] } | null = null;

export async function fetchSol24hHistory(): Promise<number[]> {
  const now = Date.now();
  if (cachedSolHistory && now - cachedSolHistory.ts < 60_000) {
    return cachedSolHistory.closes;
  }
  try {
    const res = await fetch(
      "https://api.binance.com/api/v3/klines?symbol=SOLUSDT&interval=1h&limit=25",
    );
    if (!res.ok) throw new Error(`Binance klines ${res.status}`);
    const rows = (await res.json()) as Array<Array<string | number>>;
    const closes = rows.map((r) => Number(r[4])).filter(Number.isFinite);
    if (closes.length >= 2) {
      cachedSolHistory = { ts: now, closes };
      return closes;
    }
  } catch {
    // ignore transient failure
  }
  return cachedSolHistory?.closes ?? [];
}
