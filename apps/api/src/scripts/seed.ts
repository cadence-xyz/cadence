import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@solana/web3.js";
import "dotenv/config";

const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";
const WALLET_PATH = resolve(process.cwd(), "devnet-wallet.json");
const NETWORK = process.env.SOLANA_NETWORK === "mainnet-beta" ? "mainnet-beta" : "devnet";

function ensureDevnetWallet(): Keypair {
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
  if (NETWORK === "devnet" && !process.env.RESOLVER_SECRET_KEY) {
    const wallet = ensureDevnetWallet();
    const pubkey = wallet.publicKey.toBase58();
    console.log(`Devnet builder wallet: ${pubkey}`);

    const faucetRes = await fetch(FAUCET_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pubkey }),
    });
    const faucetBody = await faucetRes.text();
    console.log(`Faucet (${faucetRes.status}): ${faucetBody}`);
  } else if (NETWORK === "mainnet-beta") {
    if (!process.env.RESOLVER_SECRET_KEY) {
      throw new Error("RESOLVER_SECRET_KEY is required to seed on mainnet-beta");
    }
    console.log("Seeding on Solana MAINNET with configured RESOLVER_SECRET_KEY...");
  }

  // Dynamic import after devnet-wallet.json exists so solana.ts loads it as authority
  const { createStrikeLadder } = await import("../services/roller.js");

  const depositUsdc = NETWORK === "mainnet-beta" ? 10 : 15;
  console.log(
    `Seeding 3-strike SOL 1h ladder (-1%, ATM, +1%) at ${depositUsdc} USDC each on ${NETWORK}...`,
  );
  const { epochId, markets } = await createStrikeLadder({
    symbol: "SOL",
    durationSecs: 3600,
    depositUsdc,
    offsets: [-1, 0, 1],
    autoRoll: false,
  });

  const clusterSuffix = NETWORK === "devnet" ? "?cluster=devnet" : "";
  console.log(`Epoch live: ${epochId}`);
  for (const m of markets) {
    console.log(
      `  - ${m.name} (seed ${(m.initialPriceBps / 100).toFixed(1)}% YES, vol ${(m.annualVol * 100).toFixed(0)}% ${m.volSource}) -> https://solscan.io/account/${m.marketPda}${clusterSuffix}`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
