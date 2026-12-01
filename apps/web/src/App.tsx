import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import {
  WalletModalProvider,
  WalletMultiButton,
} from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";
import { PublicKey } from "@solana/web3.js";
import {
  HedgeCalculator,
  type LadderMarket,
} from "./components/HedgeCalculator";
import {
  API_URL,
  IS_MAINNET,
  RPC_URL,
  SOLANA_NETWORK,
  USDC_SYMBOL,
  solscanAccountUrl,
  solscanTxUrl,
} from "./lib/network";
import { marketState, minOutput, quoteSwap } from "./lib/pm-amm-helpers";
import { useCadenceWallet } from "./lib/useCadenceWallet";

interface OraclePrice {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  publishTime: number;
  source: string;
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

interface TreasurySummary {
  authorityPubkey: string;
  network: string;
  activeMarkets: number;
  resolvedMarkets: number;
  totalSeededUsdc: number;
  activeSeededUsdc: number;
  avgLiquidityDecayFactor: number;
}

type Tab = "hedge" | "treasury" | "proofs";

function formatCountdown(secs: number): string {
  if (secs <= 0) return "Expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function CadenceShell() {
  const [useDevnetBurner, setUseDevnetBurner] = useState<boolean>(!IS_MAINNET);
  const wallet = useCadenceWallet(useDevnetBurner);

  const [tab, setTab] = useState<Tab>("hedge");
  const [showAll, setShowAll] = useState<boolean>(false);
  const [matchedAddress, setMatchedAddress] = useState<string | null>(null);
  const [prices, setPrices] = useState<OraclePrice[]>([]);
  const [markets, setMarkets] = useState<LadderMarket[]>([]);
  const [treasury, setTreasury] = useState<TreasurySummary | null>(null);
  const [resolutions, setResolutions] = useState<ResolutionProof[]>([]);
  const [busyAddress, setBusyAddress] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tx?: string } | null>(
    null,
  );

  const loadData = useCallback(async () => {
    try {
      const [mRes, pRes, tRes, rRes] = await Promise.all([
        fetch(`${API_URL}/api/markets${showAll ? "?all=true" : ""}`),
        fetch(`${API_URL}/api/oracle/prices`),
        fetch(`${API_URL}/api/treasury`),
        fetch(`${API_URL}/api/resolutions`),
      ]);
      if (mRes.ok) setMarkets((await mRes.json()).markets ?? []);
      if (pRes.ok) setPrices((await pRes.json()).prices ?? []);
      if (tRes.ok) setTreasury(await tRes.json());
      if (rRes.ok) setResolutions((await rRes.json()).resolutions ?? []);
    } catch {
      // API may not be running locally yet
    }
  }, [showAll]);

  useEffect(() => {
    loadData();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadData();
    }, 15_000);
    return () => clearInterval(timer);
  }, [loadData]);

  const solPrice = useMemo(
    () => prices.find((p) => p.symbol === "SOL") ?? null,
    [prices],
  );

  const trackedVol = useMemo(() => {
    const first = markets.find((m) => m.oracle?.annualVol);
    return first?.oracle?.annualVol ?? null;
  }, [markets]);

  const executeSwap = useCallback(
    async (
      marketAddress: string,
      side: "usdcToYes" | "usdcToNo",
      amountUsdc = 5,
    ) => {
      if (!wallet.canSign) {
        setNotice({ text: "Connect a Solana wallet to trade." });
        return;
      }
      setBusyAddress(marketAddress);
      setNotice({
        text: `Quoting ${amountUsdc} ${USDC_SYMBOL} ${side === "usdcToYes" ? "YES" : "NO"} swap...`,
      });
      try {
        const pda = new PublicKey(marketAddress);
        const market = await wallet.client.fetchMarket(pda);
        if (!market) throw new Error("Market account not found on-chain");
        const rawIn = Math.round(amountUsdc * 1_000_000);
        const quote = quoteSwap(market, side, rawIn);
        const sig = await wallet.client.send.swap(
          pda,
          side,
          rawIn,
          minOutput(quote),
        );
        const updated = await wallet.client.fetchMarket(pda);
        const yesPct = updated
          ? (marketState(updated).price * 100).toFixed(1)
          : "?";
        setNotice({
          text: `Filled $${amountUsdc} ${USDC_SYMBOL} ${side === "usdcToYes" ? "YES" : "NO"} (YES now ${yesPct}%).`,
          tx: sig,
        });
        wallet.refresh();
        loadData();
      } catch (e) {
        setNotice({
          text: `Swap failed: ${e instanceof Error ? e.message : String(e)}`,
        });
      } finally {
        setBusyAddress(null);
      }
    },
    [wallet, loadData],
  );

  async function claimMarket(marketAddress: string) {
    if (!wallet.canSign) return;
    setBusyAddress(marketAddress);
    setNotice({ text: "Claiming winning outcome tokens..." });
    try {
      const sig = await wallet.client.send.claimWinnings(
        new PublicKey(marketAddress),
      );
      setNotice({ text: "Winnings claimed.", tx: sig });
      wallet.refresh();
    } catch (e) {
      setNotice({
        text: `Claim failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setBusyAddress(null);
    }
  }

  async function depositLp(marketAddress: string, amountUsdc = 10) {
    if (!wallet.canSign) {
      setNotice({ text: "Connect a wallet to add liquidity." });
      return;
    }
    setBusyAddress(marketAddress);
    setNotice({ text: `Depositing $${amountUsdc} ${USDC_SYMBOL} liquidity...` });
    try {
      const sig = await wallet.client.send.depositLiquidity(
        new PublicKey(marketAddress),
        amountUsdc,
      );
      setNotice({
        text: `Deposited $${amountUsdc} ${USDC_SYMBOL} directly into pm-AMM pool.`,
        tx: sig,
      });
      wallet.refresh();
      loadData();
    } catch (e) {
      setNotice({
        text: `Deposit failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setBusyAddress(null);
    }
  }

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <span className="wordmark">Cadence</span>
          <span className={IS_MAINNET ? "net-pill mainnet" : "net-pill"}>
            {SOLANA_NETWORK}
          </span>
        </div>

        <nav className="nav-links">
          <button
            type="button"
            className={tab === "hedge" ? "nav-link active" : "nav-link"}
            onClick={() => setTab("hedge")}
          >
            Hedge
          </button>
          <button
            type="button"
            className={tab === "treasury" ? "nav-link active" : "nav-link"}
            onClick={() => setTab("treasury")}
          >
            Treasury
          </button>
          <button
            type="button"
            className={tab === "proofs" ? "nav-link active" : "nav-link"}
            onClick={() => setTab("proofs")}
          >
            Proofs
          </button>
        </nav>

        <div className="wallet-area">
          {!IS_MAINNET && wallet.mode !== "adapter" && (
            <button
              type="button"
              className="ghost-link"
              onClick={() => setUseDevnetBurner((v) => !v)}
            >
              {useDevnetBurner ? "Burner on" : "Use burner"}
            </button>
          )}
          <WalletMultiButton />
        </div>
      </header>

      <section className="intro">
        <p className="lead">
          <em className="serif-italic">Expiry hedging for Solana perps.</em>{" "}
          Rolling 3-strike SOL markets priced with live realized volatility on
          the{" "}
          <a
            href="https://predict-pm-amm.dev/"
            target="_blank"
            rel="noreferrer"
            className="editorial-link"
          >
            $PREDICT pm-AMM
          </a>
          .
        </p>

        <div className="meta-strip">
          <span>
            SOL{" "}
            <strong className="mono">
              {solPrice ? `$${solPrice.priceUsd.toFixed(2)}` : "--"}
            </strong>
          </span>
          {trackedVol && (
            <span>
              24h vol <strong className="mono">{(trackedVol * 100).toFixed(1)}%</strong>
            </span>
          )}
          {wallet.publicKey && (
            <span className="mono">
              {wallet.publicKey.toBase58().slice(0, 4)}..
              {wallet.publicKey.toBase58().slice(-4)}
              {wallet.balances
                ? ` · ${wallet.balances.usdc.toFixed(2)} ${USDC_SYMBOL} · ${wallet.balances.sol.toFixed(3)} SOL`
                : ""}
            </span>
          )}
          {wallet.error && <span className="error-text">{wallet.error}</span>}
        </div>
      </section>

      {notice && (
        <div className="notice">
          <span>{notice.text}</span>
          {notice.tx && (
            <a
              href={solscanTxUrl(notice.tx)}
              target="_blank"
              rel="noreferrer"
              className="editorial-link"
            >
              Solscan ↗
            </a>
          )}
        </div>
      )}

      {tab === "hedge" && (
        <>
          <HedgeCalculator
            spotSol={solPrice?.priceUsd ?? null}
            markets={markets}
            client={wallet.client}
            canSign={wallet.canSign}
            busyAddress={busyAddress}
            onSelectMatch={setMatchedAddress}
            onExecuteHedge={executeSwap}
          />

          <section className="ladder-section">
            <div className="section-header">
              <span className="section-label">Strike ladder</span>
              <label className="subtle-toggle">
                <input
                  type="checkbox"
                  checked={showAll}
                  onChange={(e) => setShowAll(e.target.checked)}
                />
                Show expired &amp; resolved
              </label>
            </div>

            {markets.length === 0 ? (
              <p className="empty-state">
                No active strikes indexed yet. Start the API or seed an epoch
                with <code>pnpm --filter @cadence/api seed</code>.
              </p>
            ) : (
              <div className="three-col">
                {markets.map((m) => {
                  const isMatch = matchedAddress === m.address;
                  const mult = m.yesPrice > 0 ? 1 / m.yesPrice : 0;
                  const colLabel =
                    m.oracle?.offsetPct !== undefined
                      ? m.oracle.offsetPct < 0
                        ? `Downside (${m.oracle.offsetPct}%)`
                        : m.oracle.offsetPct > 0
                          ? `Upside (+${m.oracle.offsetPct}%)`
                          : "At the money (0%)"
                      : "pm-AMM pool";

                  return (
                    <article
                      key={m.address}
                      className={isMatch ? "strike-col matched" : "strike-col"}
                    >
                      <div className="col-kicker">
                        <span>{colLabel}</span>
                        <span className="mono">
                          {m.resolved
                            ? `Won ${m.winner?.toUpperCase()}`
                            : formatCountdown(m.secondsLeft)}
                        </span>
                      </div>

                      <a
                        href={solscanAccountUrl(m.address)}
                        target="_blank"
                        rel="noreferrer"
                        className="strike-title"
                      >
                        {m.name}
                      </a>

                      <div className="hairline-bar">
                        <div
                          className="hairline-fill"
                          style={{ width: `${(m.yesPrice * 100).toFixed(1)}%` }}
                        />
                      </div>

                      <div className="odds-row mono">
                        <span>YES {(m.yesPrice * 100).toFixed(1)}%</span>
                        <span>{mult > 0 ? `${mult.toFixed(1)}x` : "--"}</span>
                      </div>

                      {m.lpDecay && (
                        <div className="decay-note mono">
                          L(t)/L0 {(m.lpDecay.liquidityDecayFactor * 100).toFixed(0)}%
                        </div>
                      )}

                      {m.resolved ? (
                        <div className="strike-actions">
                          <button
                            type="button"
                            className="mini-action"
                            disabled={!wallet.canSign || busyAddress === m.address}
                            onClick={() => claimMarket(m.address)}
                          >
                            Claim winnings
                          </button>
                        </div>
                      ) : (
                        <div className="strike-actions">
                          <button
                            type="button"
                            className="mini-action primary"
                            disabled={!wallet.canSign || busyAddress === m.address}
                            onClick={() => executeSwap(m.address, "usdcToYes", 5)}
                          >
                            Buy YES ($5)
                          </button>
                          <button
                            type="button"
                            className="mini-action"
                            disabled={!wallet.canSign || busyAddress === m.address}
                            onClick={() => executeSwap(m.address, "usdcToNo", 5)}
                          >
                            Buy NO ($5)
                          </button>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {tab === "treasury" && (
        <section className="treasury-section">
          <div className="section-label">Rolling house treasury &amp; LP decay</div>
          <p className="body-muted">
            Non-custodial liquidity. Cadence seeds each epoch from its own
            authority treasury and reclaims residuals on expiry. External LPs
            deposit directly into live pm-AMM pools on-chain.
          </p>

          {treasury && (
            <div className="stats-row">
              <div>
                <div className="muted-label">Active strikes</div>
                <div className="stat-val mono">{treasury.activeMarkets}</div>
              </div>
              <div>
                <div className="muted-label">Seeded ({USDC_SYMBOL})</div>
                <div className="stat-val mono">${treasury.totalSeededUsdc}</div>
              </div>
              <div>
                <div className="muted-label">Avg L(t)/L0</div>
                <div className="stat-val mono">
                  {(treasury.avgLiquidityDecayFactor * 100).toFixed(1)}%
                </div>
              </div>
              <div>
                <div className="muted-label">Resolved epochs</div>
                <div className="stat-val mono">{treasury.resolvedMarkets}</div>
              </div>
            </div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Strike</th>
                  <th>YES</th>
                  <th>L(t)/L0</th>
                  <th>E[V(t)]</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {markets.filter((m) => !m.resolved).map((m) => (
                  <tr key={m.address}>
                    <td>{m.name}</td>
                    <td className="mono">{(m.yesPrice * 100).toFixed(1)}%</td>
                    <td className="mono">
                      {m.lpDecay
                        ? `${(m.lpDecay.liquidityDecayFactor * 100).toFixed(1)}%`
                        : "--"}
                    </td>
                    <td className="mono">
                      {m.lpDecay
                        ? `${(m.lpDecay.expectedPoolValueFraction * 100).toFixed(1)}%`
                        : "--"}
                    </td>
                    <td className="right">
                      <button
                        type="button"
                        className="mini-action"
                        disabled={!wallet.canSign || busyAddress === m.address}
                        onClick={() => depositLp(m.address, 10)}
                      >
                        Add $10 LP
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "proofs" && (
        <section className="proofs-section">
          <div className="section-label">Verifiable settlement log</div>
          <p className="body-muted">
            Every expired strike settles against the Binance + Coinbase spot
            midpoint at expiry, with the on-chain transaction recorded below.
          </p>

          {resolutions.length === 0 ? (
            <p className="empty-state">
              No settled epochs recorded yet. Proofs appear here automatically
              once an active strike expires and resolves.
            </p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Market</th>
                    <th>Strike</th>
                    <th>Settled</th>
                    <th>Winner</th>
                    <th>Proof</th>
                  </tr>
                </thead>
                <tbody>
                  {resolutions.map((r) => (
                    <tr key={r.marketPda}>
                      <td>{r.name}</td>
                      <td className="mono">${r.strikeUsd}</td>
                      <td className="mono">
                        ${r.settledPriceUsd.toFixed(2)} (±${r.confidenceUsd.toFixed(2)})
                      </td>
                      <td className="mono">{r.winner.toUpperCase()}</td>
                      <td>
                        <a
                          href={solscanTxUrl(r.signature)}
                          target="_blank"
                          rel="noreferrer"
                          className="editorial-link"
                        >
                          Tx ↗
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <footer className="footer">
        <p>
          Binary expiry-settled markets on Solana pm-AMM (not touch-based
          liquidation insurance). Trading real USDC on Mainnet involves risk of
          total loss of premium.
        </p>
        <div className="footer-links">
          <a
            href="https://github.com/cadence-xyz/cadence"
            target="_blank"
            rel="noreferrer"
            className="editorial-link"
          >
            GitHub ↗
          </a>
          <a
            href="https://predict-pm-amm.dev/"
            target="_blank"
            rel="noreferrer"
            className="editorial-link"
          >
            pm-AMM docs ↗
          </a>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  // Wallet Standard automatically discovers Phantom, Solflare, and Backpack.
  const wallets = useMemo(() => [], []);

  return (
    <ConnectionProvider endpoint={RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <CadenceShell />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
