import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { StrikeDirection, VolSource } from "./pricing.js";

export type OracleSymbol = "SOL" | "BTC" | "ETH";

export interface ResolutionProof {
  marketPda: string;
  name: string;
  symbol: OracleSymbol;
  direction: StrikeDirection;
  strikeUsd: number;
  settledPriceUsd: number;
  confidenceUsd: number;
  publishTime: number;
  winner: "yes" | "no";
  signature: string;
  resolvedAt: number;
}

export interface TrackedMarket {
  marketPda: string;
  marketId: number;
  epochId: string;
  name: string;
  symbol: OracleSymbol;
  direction: StrikeDirection;
  offsetPct: number;
  strikeUsd: number;
  initialPriceBps: number;
  annualVol: number;
  volSource?: VolSource;
  durationSecs: number;
  endTs: number;
  autoRoll: boolean;
  depositUsdc: number;
  status: "active" | "resolved";
  createSignature: string;
  createdAt: number;
  resolutionProof?: ResolutionProof;
}

interface CadenceState {
  markets: TrackedMarket[];
  resolutions: ResolutionProof[];
}

const STATE_PATH = resolve(process.cwd(), "data/cadence-state.json");

function ensureStateFile(): CadenceState {
  if (!existsSync(STATE_PATH)) {
    mkdirSync(dirname(STATE_PATH), { recursive: true });
    const empty: CadenceState = { markets: [], resolutions: [] };
    writeFileSync(STATE_PATH, JSON.stringify(empty, null, 2));
    return empty;
  }
  try {
    return JSON.parse(readFileSync(STATE_PATH, "utf8")) as CadenceState;
  } catch {
    return { markets: [], resolutions: [] };
  }
}

function saveState(state: CadenceState) {
  mkdirSync(dirname(STATE_PATH), { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2));
}

export function getTrackedMarkets(): TrackedMarket[] {
  return ensureStateFile().markets;
}

export function getResolutionProofs(): ResolutionProof[] {
  return ensureStateFile().resolutions;
}

export function recordTrackedMarket(market: TrackedMarket) {
  const state = ensureStateFile();
  state.markets = [
    market,
    ...state.markets.filter((m) => m.marketPda !== market.marketPda),
  ];
  saveState(state);
}

export function recordResolution(proof: ResolutionProof) {
  const state = ensureStateFile();
  state.resolutions = [
    proof,
    ...state.resolutions.filter((r) => r.marketPda !== proof.marketPda),
  ];
  state.markets = state.markets.map((m) =>
    m.marketPda === proof.marketPda
      ? { ...m, status: "resolved", resolutionProof: proof }
      : m,
  );
  saveState(state);
}
