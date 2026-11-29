import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@solana/web3.js";
import "dotenv/config";

const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const WALLET_PATH = resolve(process.cwd(), "devnet-wallet.json");

function ensureWallet(): Keypair {
  if (existsSync(WALLET_PATH)) {
    const raw = JSON.parse(readFileSync(WALLET_PATH, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(raw));
  }
  const kp = Keypair.generate();
  writeFileSync(WALLET_PATH, JSON.stringify(Array.from(kp.secretKey)));
  console.log(`Generated new devnet builder wallet: ${WALLET_PATH}`);
  return kp;
}

async function main() {
  const wallet = ensureWallet();
  const pubkey = wallet.publicKey.toBase58();
  console.log(`Builder wallet: ${pubkey}`);

  // Request devnet mUSDC + SOL from the pm-AMM faucet (1 claim/hr limit)
  const faucetRes = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: pubkey }),
  });
  const faucetBody = await faucetRes.text();
  console.log(`Faucet (${faucetRes.status}): ${faucetBody}`);

  // Dynamic import after devnet-wallet.json exists so solana.ts loads it as authority
  const { createCrowdVault, createRollingMarket } = await import(
    "../services/roller.js"
  );

  console.log("Creating Pyth-anchored SOL 15m rolling market...");
  const solMarket = await createRollingMarket({
    symbol: "SOL",
    durationSecs: 900,
    depositUsdc: 50,
    autoRoll: true,
  });
  console.log(
    `SOL market live: ${solMarket.name} -> https://solscan.io/account/${solMarket.marketPda}?cluster=devnet`,
  );

  console.log("Creating Pyth-anchored BTC 1h rolling market...");
  const btcMarket = await createRollingMarket({
    symbol: "BTC",
    durationSecs: 3600,
    depositUsdc: 50,
    autoRoll: true,
  });
  console.log(
    `BTC market live: ${btcMarket.name} -> https://solscan.io/account/${btcMarket.marketPda}?cluster=devnet`,
  );

  console.log("Creating ETH Crowd-Bootstrapped Commitment Vault...");
  const vault = await createCrowdVault({
    name: "ETH breaks +2% in next 2h?",
    commitDurationSecs: 1800,
    marketDurationSecs: 7200,
    minTotalUsdc: 50,
  });
  console.log(
    `Commitment Vault live: https://solscan.io/account/${vault.vaultPda}?cluster=devnet`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
