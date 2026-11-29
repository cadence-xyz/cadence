import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useBurnerWallet } from "./lib/useBurnerWallet";
import { marketState, minOutput, quoteSwap } from "./lib/pm-amm-helpers";

interface OraclePrice {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  publishTime: number;
}

interface ResolutionProof {
  marketPda: string;
  name: string;
  symbol: string;
  strikeUsd: number;
  settledPriceUsd: number;
  confidenceUsd: number;
  winner: "yes" | "no";
  signature: string;
  resolvedAt: number;
}

interface ApiMarket {
  address: string;
  name: string;
  yesPrice: number;
  noPrice: number;
  lEff: number;
  resolved: boolean;
  winner: "yes" | "no" | null;
  endTs: number;
  secondsLeft: number;
  oracle: {
    symbol: string;
    strikeUsd: number;
    autoRoll: boolean;
    resolutionProof: ResolutionProof | null;
  } | null;
}

interface ApiVault {
  address: string;
  vaultId: number;
  name: string;
  yesUsdc: number;
  noUsdc: number;
  totalUsdc: number;
  minTotalUsdc: number;
  progressPct: number;
  commitCount: number;
  launched: boolean;
  commitSecondsLeft: number;
  marketAddress: string | null;
}

type Tab = "markets" | "vaults" | "oracle";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:4001";
const RPC_URL = import.meta.env.VITE_SOLANA_RPC_URL ?? "https://api.devnet.solana.com";
const TRADE_SIZES = [1, 5, 10, 25];

function formatCountdown(secs: number): string {
  if (secs <= 0) return "Expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function App() {
  const { client, publicKey, balances, status, error, refresh } = useBurnerWallet({
    storageKey: "cadence-devnet-burner",
    rpc: RPC_URL,
  });

  const [tab, setTab] = useState<Tab>("markets");
  const [tradeUsdc, setTradeUsdc] = useState<number>(5);
  const [showAll, setShowAll] = useState<boolean>(false);
  const [prices, setPrices] = useState<OraclePrice[]>([]);
  const [markets, setMarkets] = useState<ApiMarket[]>([]);
  const [vaults, setVaults] = useState<ApiVault[]>([]);
  const [resolutions, setResolutions] = useState<ResolutionProof[]>([]);
  const [busyAddress, setBusyAddress] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; sig?: string } | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [mRes, vRes, pRes, rRes] = await Promise.all([
        fetch(`${API_URL}/api/markets${showAll ? "?all=true" : ""}`),
        fetch(`${API_URL}/api/vaults`),
        fetch(`${API_URL}/api/oracle/prices`),
        fetch(`${API_URL}/api/resolutions`),
      ]);
      if (mRes.ok) setMarkets((await mRes.json()).markets ?? []);
      if (vRes.ok) setVaults((await vRes.json()).vaults ?? []);
      if (pRes.ok) setPrices((await pRes.json()).prices ?? []);
      if (rRes.ok) setResolutions((await rRes.json()).resolutions ?? []);
    } catch {
      // API may not be running yet
    }
  }, [showAll]);

  useEffect(() => {
    loadData();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadData();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadData]);

  async function executeSwap(marketAddress: string, side: "usdcToYes" | "usdcToNo") {
    if (!client) return;
    setBusyAddress(marketAddress);
    setToast({ text: `Quoting ${tradeUsdc} mUSDC ${side === "usdcToYes" ? "YES" : "NO"} swap...` });
    try {
      const pda = new PublicKey(marketAddress);
      const market = await client.fetchMarket(pda);
      if (!market) throw new Error("Market account not found on devnet");

      const amountRaw = Math.round(tradeUsdc * 1_000_000);
      const quote = quoteSwap(market, side, amountRaw);
      const sig = await client.send.swap(pda, side, amountRaw, minOutput(quote));
      const updated = await client.fetchMarket(pda);
      const yesPct = updated ? (marketState(updated).price * 100).toFixed(1) : "?";
      setToast({
        text: `Filled $${tradeUsdc} ${side === "usdcToYes" ? "YES" : "NO"} (YES now ${yesPct}%)`,
        sig,
      });
      refresh();
      loadData();
    } catch (e) {
      setToast({ text: `Swap failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusyAddress(null);
    }
  }

  async function claimMarket(marketAddress: string) {
    if (!client) return;
    setBusyAddress(marketAddress);
    setToast({ text: "Claiming winning outcome tokens..." });
    try {
      const sig = await client.send.claimWinnings(new PublicKey(marketAddress));
      setToast({ text: "Winnings claimed to your burner wallet!", sig });
      refresh();
    } catch (e) {
      setToast({ text: `Claim failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusyAddress(null);
    }
  }

  async function commitVault(vaultAddress: string, side: "yes" | "no", amountUsdc = 10) {
    if (!client) return;
    setBusyAddress(vaultAddress);
    setToast({ text: `Committing $${amountUsdc} mUSDC (${side.toUpperCase()}) to vault...` });
    try {
      const sig = await client.send.vaultCommit(new PublicKey(vaultAddress), side, amountUsdc);
      setToast({ text: `Committed $${amountUsdc} ${side.toUpperCase()} to Commitment Vault!`, sig });
      refresh();
      loadData();
    } catch (e) {
      setToast({ text: `Commit failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusyAddress(null);
    }
  }

  async function triggerResolveDue() {
    setToast({ text: "Checking Pyth Hermes for due markets..." });
    try {
      const res = await fetch(`${API_URL}/api/markets/resolve-due`, { method: "POST" });
      const data = await res.json();
      setToast({
        text: `Resolved ${data.resolved?.length ?? 0} due markets, rolled ${data.rolled?.length ?? 0} new epochs.`,
      });
      loadData();
    } catch (e) {
      setToast({ text: `Oracle check failed: ${e instanceof Error ? e.message : String(e)}` });
    }
  }

  return (
    <main className="container">
      <header className="header">
        <div>
          <div className="brand-row">
            <h1>Cadence</h1>
            <span className="tag">SOLANA pm-AMM</span>
          </div>
          <p className="subtitle">
            Rolling micro-markets, crowd-bootstrapped vaults &amp; Pyth auto-resolution
          </p>
        </div>
        <div className="wallet-card">
          <div className="label">Devnet Burner Wallet ({status})</div>
          <div className="mono">{publicKey ? `${publicKey.toBase58().slice(0, 10)}...` : "..."}</div>
          {balances && (
            <div className="balances">
              <span>{balances.usdc.toFixed(2)} mUSDC</span>
              <span>{balances.sol.toFixed(3)} SOL</span>
            </div>
          )}
          {error && <div className="error">{error}</div>}
        </div>
      </header>

      {prices.length > 0 && (
        <div className="ticker">
          <span className="ticker-label">PYTH LIVE</span>
          {prices.map((p) => (
            <span key={p.symbol} className="ticker-item">
              <strong>{p.symbol}</strong> ${p.priceUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })}
            </span>
          ))}
        </div>
      )}

      <nav className="tabs">
        <button className={tab === "markets" ? "tab active" : "tab"} onClick={() => setTab("markets")}>
          Rolling Markets ({markets.length})
        </button>
        <button className={tab === "vaults" ? "tab active" : "tab"} onClick={() => setTab("vaults")}>
          Crowd Vaults ({vaults.length})
        </button>
        <button className={tab === "oracle" ? "tab active" : "tab"} onClick={() => setTab("oracle")}>
          Oracle Proofs ({resolutions.length})
        </button>
      </nav>

      {toast && (
        <div className="banner">
          <span>{toast.text}</span>
          {toast.sig && (
            <a
              href={`https://solscan.io/tx/${toast.sig}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
            >
              View on Solscan
            </a>
          )}
        </div>
      )}

      {tab === "markets" && (
        <>
          <div className="toolbar">
            <div className="size-group">
              <span className="label">Trade size:</span>
              {TRADE_SIZES.map((sz) => (
                <button
                  key={sz}
                  className={tradeUsdc === sz ? "chip active" : "chip"}
                  onClick={() => setTradeUsdc(sz)}
                >
                  ${sz}
                </button>
              ))}
            </div>
            <label className="toggle">
              <input
                type="checkbox"
                checked={showAll}
                onChange={(e) => setShowAll(e.target.checked)}
              />
              Show expired &amp; resolved
            </label>
          </div>

          <section className="grid">
            {markets.length === 0 ? (
              <div className="card">
                <h2>No active markets indexed yet</h2>
                <p className="muted">
                  Run <code>pnpm --filter @cadence/api seed</code> to fund a Devnet builder wallet
                  and create live Pyth-anchored rolling markets.
                </p>
              </div>
            ) : (
              markets.map((m) => (
                <article key={m.address} className="card">
                  <div className="card-top">
                    <h2>{m.name}</h2>
                    <span className={m.resolved ? "pill resolved" : "pill"}>
                      {m.resolved
                        ? `Resolved: ${m.winner?.toUpperCase()}`
                        : formatCountdown(m.secondsLeft)}
                    </span>
                  </div>

                  {m.oracle && (
                    <div className="meta-row">
                      <span className="oracle-badge">PYTH {m.oracle.symbol}</span>
                      <span className="muted">Strike ${m.oracle.strikeUsd}</span>
                    </div>
                  )}

                  <div className="prob-bar">
                    <div className="prob-yes" style={{ width: `${(m.yesPrice * 100).toFixed(1)}%` }} />
                  </div>

                  <div className="odds">
                    <span className="yes-text">YES {(m.yesPrice * 100).toFixed(1)}%</span>
                    <span className="no-text">NO {(m.noPrice * 100).toFixed(1)}%</span>
                  </div>

                  {m.resolved ? (
                    <div className="actions">
                      <button
                        disabled={status !== "ready" || busyAddress === m.address}
                        onClick={() => claimMarket(m.address)}
                      >
                        Claim Winnings
                      </button>
                    </div>
                  ) : (
                    <div className="actions">
                      <button
                        disabled={status !== "ready" || busyAddress === m.address}
                        onClick={() => executeSwap(m.address, "usdcToYes")}
                      >
                        Buy YES (${tradeUsdc})
                      </button>
                      <button
                        className="secondary"
                        disabled={status !== "ready" || busyAddress === m.address}
                        onClick={() => executeSwap(m.address, "usdcToNo")}
                      >
                        Buy NO (${tradeUsdc})
                      </button>
                    </div>
                  )}
                </article>
              ))
            )}
          </section>
        </>
      )}

      {tab === "vaults" && (
        <section className="grid">
          {vaults.length === 0 ? (
            <div className="card">
              <h2>No Commitment Vaults found</h2>
              <p className="muted">
                Seed a crowd-bootstrapped vault with <code>pnpm --filter @cadence/api seed</code>.
              </p>
            </div>
          ) : (
            vaults.map((v) => (
              <article key={v.address} className="card">
                <div className="card-top">
                  <h2>{v.name}</h2>
                  <span className="pill">
                    {v.launched ? "Launched" : formatCountdown(v.commitSecondsLeft)}
                  </span>
                </div>
                <p className="muted">
                  ${v.totalUsdc.toFixed(1)} / ${v.minTotalUsdc.toFixed(0)} mUSDC committed ({v.commitCount} LPs)
                </p>
                <div className="prob-bar">
                  <div className="prob-yes" style={{ width: `${v.progressPct.toFixed(1)}%` }} />
                </div>
                {!v.launched && (
                  <div className="actions">
                    <button
                      disabled={status !== "ready" || busyAddress === v.address}
                      onClick={() => commitVault(v.address, "yes", 10)}
                    >
                      Commit $10 YES
                    </button>
                    <button
                      className="secondary"
                      disabled={status !== "ready" || busyAddress === v.address}
                      onClick={() => commitVault(v.address, "no", 10)}
                    >
                      Commit $10 NO
                    </button>
                  </div>
                )}
              </article>
            ))
          )}
        </section>
      )}

      {tab === "oracle" && (
        <section>
          <div className="toolbar">
            <span className="muted">
              Verifiable Pyth Hermes settlement log for Cadence auto-resolved markets
            </span>
            <button className="chip active" onClick={triggerResolveDue}>
              Check &amp; Resolve Due Now
            </button>
          </div>
          {resolutions.length === 0 ? (
            <div className="card">
              <h2>No oracle resolutions recorded yet</h2>
              <p className="muted">
                When a Pyth-tracked rolling market expires, Cadence automatically resolves it
                on-chain and logs the settlement proof here.
              </p>
            </div>
          ) : (
            <div className="grid">
              {resolutions.map((r) => (
                <article key={r.marketPda} className="card">
                  <div className="card-top">
                    <h2>{r.name}</h2>
                    <span className="pill resolved">{r.winner.toUpperCase()} WON</span>
                  </div>
                  <p className="muted">
                    Strike: ${r.strikeUsd} | Settled: ${r.settledPriceUsd.toFixed(2)} (+/- $
                    {r.confidenceUsd.toFixed(2)})
                  </p>
                  <a
                    href={`https://solscan.io/tx/${r.signature}?cluster=devnet`}
                    target="_blank"
                    rel="noreferrer"
                    className="link"
                  >
                    Resolution Tx on Solscan
                  </a>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
