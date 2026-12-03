import { useCallback, useEffect, useState } from "react";
import type { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PublicKey } from "@solana/web3.js";
import type { LadderMarket } from "../components/HedgeCalculator";
import { quoteSwap } from "./pm-amm-helpers";

export interface UserStrikePosition {
  market: LadderMarket;
  yesTokens: number;
  noTokens: number;
  yesRaw: number;
  noRaw: number;
  yesExitUsdc: number | null;
  noExitUsdc: number | null;
  claimableUsdc: number | null;
}

/**
 * Reads YES and NO token balances across candidate markets in a single batched
 * RPC call (`getMultipleParsedAccounts`), plus live early-exit quotes for held
 * positions.
 */
export function useUserPositions(
  client: PmAmmClient,
  owner: PublicKey | null,
  markets: LadderMarket[],
) {
  const [positions, setPositions] = useState<UserStrikePosition[]>([]);
  const [loading, setLoading] = useState(false);

  const refreshPositions = useCallback(async () => {
    if (!owner || markets.length === 0) {
      setPositions([]);
      return;
    }

    // Cap to top 24 markets (48 ATAs max -> fits inside a single RPC batch)
    const slice = markets.slice(0, 24);
    const ataPairs = slice.map((m) => {
      const mPk = new PublicKey(m.address);
      return {
        market: m,
        mPk,
        yesAta: getAssociatedTokenAddressSync(client.yesMint(mPk), owner),
        noAta: getAssociatedTokenAddressSync(client.noMint(mPk), owner),
      };
    });

    const allAtas = ataPairs.flatMap((p) => [p.yesAta, p.noAta]);
    setLoading(true);
    try {
      const resp = await client.connection.getMultipleParsedAccounts(allAtas);
      const values = resp.value;
      const held: Array<{
        market: LadderMarket;
        mPk: PublicKey;
        yesRaw: number;
        noRaw: number;
      }> = [];

      ataPairs.forEach((pair, idx) => {
        const yesAcc = values[idx * 2];
        const noAcc = values[idx * 2 + 1];

        const parseRaw = (acc: (typeof values)[number]): number => {
          if (!acc || !("parsed" in acc.data)) return 0;
          const amountStr = acc.data.parsed?.info?.tokenAmount?.amount;
          return amountStr ? Number(amountStr) : 0;
        };

        const yesRaw = parseRaw(yesAcc);
        const noRaw = parseRaw(noAcc);
        if (yesRaw > 0 || noRaw > 0) {
          held.push({ market: pair.market, mPk: pair.mPk, yesRaw, noRaw });
        }
      });

      const enriched: UserStrikePosition[] = await Promise.all(
        held.map(async (item) => {
          const yesTokens = item.yesRaw / 1_000_000;
          const noTokens = item.noRaw / 1_000_000;
          let yesExitUsdc: number | null = null;
          let noExitUsdc: number | null = null;
          let claimableUsdc: number | null = null;

          if (item.market.resolved) {
            if (item.market.winner === "yes" && yesTokens > 0) {
              claimableUsdc = yesTokens;
            } else if (item.market.winner === "no" && noTokens > 0) {
              claimableUsdc = noTokens;
            } else {
              claimableUsdc = 0;
            }
          } else if (item.market.secondsLeft > 0) {
            try {
              const onChain = await client.fetchMarket(item.mPk);
              if (onChain) {
                if (item.yesRaw > 0) {
                  yesExitUsdc =
                    quoteSwap(onChain, "yesToUsdc", item.yesRaw).out / 1_000_000;
                }
                if (item.noRaw > 0) {
                  noExitUsdc =
                    quoteSwap(onChain, "noToUsdc", item.noRaw).out / 1_000_000;
                }
              }
            } catch {
              // ignore quote errors near expiry
            }
          }

          return {
            market: item.market,
            yesTokens,
            noTokens,
            yesRaw: item.yesRaw,
            noRaw: item.noRaw,
            yesExitUsdc,
            noExitUsdc,
            claimableUsdc,
          };
        }),
      );

      setPositions(enriched);
    } catch {
      // ignore transient RPC errors
    } finally {
      setLoading(false);
    }
  }, [client, owner, markets]);

  useEffect(() => {
    refreshPositions();
  }, [refreshPositions]);

  return { positions, loading, refreshPositions };
}
