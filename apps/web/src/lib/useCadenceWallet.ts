import { useCallback, useEffect, useMemo, useState } from "react";
import { AnchorProvider } from "@anchor-lang/core";
import { PmAmmClient } from "@pm-amm/sdk";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { LAMPORTS_PER_SOL, type PublicKey } from "@solana/web3.js";
import { IS_MAINNET, PROGRAM_ID, RPC_URL, USDC_MINT } from "./network";
import { useBurnerWallet } from "./useBurnerWallet";

export interface WalletBalances {
  sol: number;
  usdc: number;
}

export interface CadenceWalletState {
  mode: "adapter" | "burner" | "readonly";
  client: PmAmmClient;
  canSign: boolean;
  publicKey: PublicKey | null;
  balances: WalletBalances | null;
  statusLabel: string;
  error: string | null;
  refresh: () => void;
}

export function useCadenceWallet(useDevnetBurner: boolean): CadenceWalletState {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [adapterBalances, setAdapterBalances] = useState<WalletBalances | null>(
    null,
  );

  // Only activate burner wallet when explicitly enabled on devnet
  const burnerEnabled = !IS_MAINNET && useDevnetBurner && !wallet.connected;
  const burner = useBurnerWallet({
    storageKey: "cadence-devnet-burner",
    rpc: RPC_URL,
  });

  const readOnlyClient = useMemo(
    () => PmAmmClient.readOnly(connection, PROGRAM_ID, USDC_MINT),
    [connection],
  );

  const adapterClient = useMemo(() => {
    if (
      !wallet.connected ||
      !wallet.publicKey ||
      !wallet.signTransaction ||
      !wallet.signAllTransactions
    ) {
      return null;
    }
    const anchorWallet = {
      publicKey: wallet.publicKey,
      signTransaction: wallet.signTransaction,
      signAllTransactions: wallet.signAllTransactions,
    };
    const provider = new AnchorProvider(connection, anchorWallet as never, {
      commitment: "confirmed",
    });
    return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
  }, [
    connection,
    wallet.connected,
    wallet.publicKey,
    wallet.signTransaction,
    wallet.signAllTransactions,
  ]);

  const fetchAdapterBalances = useCallback(async () => {
    if (!wallet.publicKey) {
      setAdapterBalances(null);
      return;
    }
    try {
      const solLamports = await connection.getBalance(wallet.publicKey);
      let usdc = 0;
      try {
        const ata = getAssociatedTokenAddressSync(USDC_MINT, wallet.publicKey);
        const tokenBal = await connection.getTokenAccountBalance(ata);
        usdc = tokenBal.value.uiAmount ?? 0;
      } catch {
        usdc = 0;
      }
      setAdapterBalances({
        sol: solLamports / LAMPORTS_PER_SOL,
        usdc,
      });
    } catch {
      // Ignore transient RPC read errors
    }
  }, [connection, wallet.publicKey]);

  useEffect(() => {
    if (wallet.connected && wallet.publicKey) {
      fetchAdapterBalances();
    } else {
      setAdapterBalances(null);
    }
  }, [wallet.connected, wallet.publicKey, fetchAdapterBalances]);

  if (adapterClient && wallet.publicKey) {
    return {
      mode: "adapter",
      client: adapterClient,
      canSign: true,
      publicKey: wallet.publicKey,
      balances: adapterBalances,
      statusLabel: "Connected",
      error: null,
      refresh: fetchAdapterBalances,
    };
  }

  if (burnerEnabled && burner.client) {
    return {
      mode: "burner",
      client: burner.client,
      canSign: burner.status === "ready",
      publicKey: burner.publicKey,
      balances: burner.balances,
      statusLabel: `Burner (${burner.status})`,
      error: burner.error,
      refresh: burner.refresh,
    };
  }

  return {
    mode: "readonly",
    client: readOnlyClient,
    canSign: false,
    publicKey: null,
    balances: null,
    statusLabel: "Connect wallet",
    error: null,
    refresh: () => {},
  };
}
