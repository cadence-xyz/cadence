export interface OraclePricePoint {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  publishTime: number;
  source: "pyth-hermes";
}

const PYTH_FEED_IDS: Record<OraclePricePoint["symbol"], string> = {
  SOL: "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d",
  BTC: "e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43",
  ETH: "ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace",
};

interface HermesResponse {
  parsed?: Array<{
    id: string;
    price: {
      price: string;
      conf: string;
      expo: number;
      publish_time: number;
    };
  }>;
}

export async function fetchOraclePrices(): Promise<OraclePricePoint[]> {
  const params = Object.values(PYTH_FEED_IDS)
    .map((id) => `ids[]=${id}`)
    .join("&");
  const url = `https://hermes.pyth.network/v2/updates/price/latest?${params}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Pyth Hermes returned ${res.status}`);
  }
  const data = (await res.json()) as HermesResponse;
  const idToSymbol = Object.fromEntries(
    Object.entries(PYTH_FEED_IDS).map(([sym, id]) => [id, sym as OraclePricePoint["symbol"]]),
  );

  return (data.parsed ?? [])
    .map((entry) => {
      const symbol = idToSymbol[entry.id];
      if (!symbol) return null;
      const scale = Math.pow(10, entry.price.expo);
      return {
        symbol,
        priceUsd: Number(entry.price.price) * scale,
        confidenceUsd: Number(entry.price.conf) * scale,
        publishTime: entry.price.publish_time,
        source: "pyth-hermes" as const,
      };
    })
    .filter((item): item is OraclePricePoint => item !== null);
}
