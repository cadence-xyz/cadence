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
  PmAmmDecayChart,
  Sparkline,
} from "./components/ChronographVisuals";
import {
  HedgeCalculator,
  type LadderMarket,
} from "./components/HedgeCalculator";
import { LandingView, type WorkspaceScreen } from "./components/LandingView";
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
import { useUserPositions } from "./lib/useUserPositions";

interface OraclePrice {
  symbol: "SOL" | "BTC" | "ETH";
  priceUsd: number;
  confidenceUsd: number;
  change24hPct?: number | null;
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

type ViewMode = "landing" | "app";
type DeskFilter = "cadence" | "floors" | "ceilings" | "ecosystem";

function formatCountdown(secs: number): string {
  if (secs <= 0) return "Expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function CadenceShell() {
  const [view, setView] = useState<ViewMode>(() =>
    window.location.hash.startsWith("#app") ? "app" : "landing",
  );
  const [screen, setScreen] = useState<WorkspaceScreen>("builder");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [useDevnetBurner, setUseDevnetBurner] = useState<boolean>(!IS_MAINNET);

  const wallet = useCadenceWallet(useDevnetBurner);

  const [deskFilter, setDeskFilter] = useState<DeskFilter>("cadence");
  const [showAll, setShowAll] = useState<boolean>(false);
  const [selectedStrikeAddr, setSelectedStrikeAddr] = useState<string | null>(
    null,
  );
  const [ticketSizeUsdc, setTicketSizeUsdc] = useState<number>(10);
  const [matchedAddress, setMatchedAddress] = useState<string | null>(null);

  const [prices, setPrices] = useState<OraclePrice[]>([]);
  const [solSparkline, setSolSparkline] = useState<number[]>([]);
  const [realizedVolApi, setRealizedVolApi] = useState<number | null>(null);
  const [markets, setMarkets] = useState<LadderMarket[]>([]);
  const [treasury, setTreasury] = useState<TreasurySummary | null>(null);
  const [resolutions, setResolutions] = useState<ResolutionProof[]>([]);
  const [busyAddress, setBusyAddress] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tx?: string } | null>(
    null,
  );

  const { positions, loading: positionsLoading, refreshPositions } =
    useUserPositions(wallet.client, wallet.publicKey, markets);

  const openWorkspace = useCallback(
    (target: WorkspaceScreen = "builder", strikeAddr?: string) => {
      setScreen(target);
      if (strikeAddr) setSelectedStrikeAddr(strikeAddr);
      setView("app");
      window.history.replaceState(null, "", "#app");
      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [],
  );

  const openLanding = useCallback(() => {
    setView("landing");
    window.history.replaceState(null, "", window.location.pathname);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const loadData = useCallback(async () => {
    try {
      const [mRes, pRes, tRes, rRes] = await Promise.all([
        fetch(`${API_URL}/api/markets${showAll ? "?all=true" : ""}`),
        fetch(`${API_URL}/api/oracle/prices`),
        fetch(`${API_URL}/api/treasury`),
        fetch(`${API_URL}/api/resolutions`),
      ]);
      if (mRes.ok) setMarkets((await mRes.json()).markets ?? []);
      if (pRes.ok) {
        const pData = await pRes.json();
        setPrices(pData.prices ?? []);
        if (Array.isArray(pData.solSparkline24h)) {
          setSolSparkline(pData.solSparkline24h);
        }
        if (typeof pData.realizedVol24h === "number") {
          setRealizedVolApi(pData.realizedVol24h);
        }
      }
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
    return first?.oracle?.annualVol ?? realizedVolApi;
  }, [markets, realizedVolApi]);

  const cadenceMarkets = useMemo(
    () => markets.filter((m) => m.oracle !== null),
    [markets],
  );

  const ecosystemMarkets = useMemo(
    () => markets.filter((m) => m.oracle === null),
    [markets],
  );

  const filteredDeskMarkets = useMemo(() => {
    if (deskFilter === "cadence") {
      return cadenceMarkets;
    }
    if (deskFilter === "floors") {
      return cadenceMarkets.filter((m) => m.oracle?.direction === "below");
    }
    if (deskFilter === "ceilings") {
      return cadenceMarkets.filter((m) => m.oracle?.direction === "above");
    }
    return ecosystemMarkets;
  }, [deskFilter, cadenceMarkets, ecosystemMarkets]);

  const selectedStrike = useMemo(
    () =>
      selectedStrikeAddr
        ? (filteredDeskMarkets.find((m) => m.address === selectedStrikeAddr) ??
          null)
        : (filteredDeskMarkets[0] ?? null),
    [selectedStrikeAddr, filteredDeskMarkets],
  );

  const tickerItems = useMemo(
    () =>
      prices.map((p) => {
        const chg = p.change24hPct;
        const isUp = typeof chg === "number" && chg >= 0;
        const isDown = typeof chg === "number" && chg < 0;
        return {
          key: p.symbol,
          symbol: p.symbol,
          price: `$${p.priceUsd.toLocaleString(undefined, {
            minimumFractionDigits: p.symbol === "SOL" ? 2 : 0,
            maximumFractionDigits: 2,
          })}`,
          change:
            typeof chg === "number"
              ? isUp
                ? `+${chg.toFixed(2)}%`
                : `${chg.toFixed(2)}%`
              : null,
          dir: isUp ? "up" : isDown ? "down" : "flat",
        };
      }),
    [prices],
  );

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
        refreshPositions();
        loadData();
      } catch (e) {
        setNotice({
          text: `Swap failed: ${e instanceof Error ? e.message : String(e)}`,
        });
      } finally {
        setBusyAddress(null);
      }
    },
    [wallet, refreshPositions, loadData],
  );

  async function exitPositionEarly(
    marketAddress: string,
    direction: "yesToUsdc" | "noToUsdc",
    rawShares: number,
  ) {
    if (!wallet.canSign || rawShares <= 0) return;
    setBusyAddress(marketAddress);
    setNotice({ text: "Quoting early exit back to USDC..." });
    try {
      const pda = new PublicKey(marketAddress);
      const market = await wallet.client.fetchMarket(pda);
      if (!market) throw new Error("Market account not found");
      const quote = quoteSwap(market, direction, rawShares);
      const sig = await wallet.client.send.swap(
        pda,
        direction,
        rawShares,
        minOutput(quote),
      );
      const received = (quote.out / 1_000_000).toFixed(2);
      setNotice({
        text: `Exited position early for ~${received} ${USDC_SYMBOL}.`,
        tx: sig,
      });
      wallet.refresh();
      refreshPositions();
      loadData();
    } catch (e) {
      setNotice({
        text: `Early exit failed: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setBusyAddress(null);
    }
  }

  async function claimMarket(marketAddress: string) {
    if (!wallet.canSign) return;
    setBusyAddress(marketAddress);
    setNotice({ text: "Claiming winning outcome tokens..." });
    try {
      const sig = await wallet.client.send.claimWinnings(
        new PublicKey(marketAddress),
      );
      setNotice({ text: "Payout claimed to your wallet.", tx: sig });
      wallet.refresh();
      refreshPositions();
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
      setNotice({ text: "Connect a wallet to supply liquidity." });
      return;
    }
    setBusyAddress(marketAddress);
    setNotice({
      text: `Supplying $${amountUsdc} ${USDC_SYMBOL} liquidity...`,
    });
    try {
      const sig = await wallet.client.send.depositLiquidity(
        new PublicKey(marketAddress),
        amountUsdc,
      );
      setNotice({
        text: `Supplied $${amountUsdc} ${USDC_SYMBOL} directly into pm-AMM pool.`,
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

  const screenLabels: Record<WorkspaceScreen, string> = {
    builder: "Hedge Builder",
    strikes: "Strike Desk",
    positions: "Positions & Early Exit",
    liquidity: "Liquidity & Decay",
    proofs: "Settlement Proofs",
  };

  return (
    <>
      {/* Top Rolling Market Ticker */}
      <div className="price-bar" aria-label="Live market ticker">
        <div className="marquee-viewport">
          {tickerItems.length === 0 ? (
            <div className="price-bar-loading mono">
              SYNCHRONIZING SPOT FEEDS...
            </div>
          ) : (
            <div className="marquee-track">
              {[0, 1, 2, 3].map((copy) => (
                <div
                  key={copy}
                  className="marquee-group"
                  aria-hidden={copy > 0}
                >
                  {tickerItems.map((item) => (
                    <span
                      key={`${copy}-${item.key}`}
                      className="price-tick mono"
                    >
                      <span className="tick-sym">{item.symbol}</span>
                      <span className="tick-val">{item.price}</span>
                      {item.change && (
                        <span
                          className={
                            item.dir === "up"
                              ? "tick-chg signal-green"
                              : item.dir === "down"
                                ? "tick-chg signal-vermilion"
                                : "tick-chg"
                          }
                        >
                          {item.change}
                        </span>
                      )}
                      <span className="tick-sep">/</span>
                    </span>
                  ))}
                  {trackedVol && (
                    <span className="price-tick mono">
                      <span className="tick-sym">SOL 24H VOL</span>
                      <span className="tick-val">
                        {(trackedVol * 100).toFixed(1)}%
                      </span>
                      <span className="tick-sep">/</span>
                    </span>
                  )}
                  <span className="price-tick mono">
                    <span className="tick-sym">CLUSTER</span>
                    <span
                      className={
                        IS_MAINNET ? "tick-val signal-green" : "tick-val"
                      }
                    >
                      {SOLANA_NETWORK.toUpperCase()}
                    </span>
                    <span className="tick-sep">/</span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {view === "landing" ? (
        <>
          <header className="site-header">
            <div className="site-header-inner">
              <button type="button" className="brand-btn" onClick={openLanding}>
                <span className="wordmark">Cadence</span>
                <span className={IS_MAINNET ? "net-pill mainnet" : "net-pill"}>
                  {SOLANA_NETWORK}
                </span>
              </button>

              <nav className="nav-links">
                <a href="#strikes" className="nav-link">
                  Strikes
                </a>
                <a href="#curve" className="nav-link">
                  pm-AMM Curve
                </a>
                <a href="#rules" className="nav-link">
                  Contract Rules
                </a>
              </nav>

              <div className="header-right">
                <button
                  type="button"
                  className="btn-solid small"
                  onClick={() => openWorkspace("builder")}
                >
                  Open Workspace
                </button>
              </div>
            </div>
          </header>

          <main className="page">
            <LandingView
              solPrice={solPrice?.priceUsd ?? null}
              solChange24h={solPrice?.change24hPct ?? null}
              solSparkline={solSparkline}
              trackedVol={trackedVol}
              cadenceMarkets={cadenceMarkets}
              ecosystemCount={ecosystemMarkets.length}
              onOpenWorkspace={openWorkspace}
            />

            <footer className="footer">
              <p>
                Expiry-settled outcome contracts on Solana{" "}
                <code>$PREDICT</code> pm-AMM (not intraday touch liquidation
                insurance). Trading real USDC on Mainnet carries risk of full
                loss of premium paid.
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
          </main>
        </>
      ) : (
        /* Multi-Screen Collapsible Sidebar Workspace */
        <div
          className={
            sidebarCollapsed ? "workspace collapsed" : "workspace"
          }
        >
          <aside className="sidebar">
            <div className="sidebar-brand">
              <button type="button" className="brand-btn" onClick={openLanding}>
                <span className="wordmark brand-full">Cadence</span>
                <span className="wordmark brand-short">C</span>
              </button>
            </div>

            <div className="sidebar-groups">
              <div className="nav-group">
                <div className="group-title">Trade</div>
                <button
                  type="button"
                  className={
                    screen === "builder" ? "side-item active" : "side-item"
                  }
                  onClick={() => setScreen("builder")}
                >
                  <span className="side-dot">◈</span>
                  <span className="side-label">Builder</span>
                </button>
                <button
                  type="button"
                  className={
                    screen === "strikes" ? "side-item active" : "side-item"
                  }
                  onClick={() => setScreen("strikes")}
                >
                  <span className="side-dot">▤</span>
                  <span className="side-label">Strikes</span>
                </button>
                <button
                  type="button"
                  className={
                    screen === "positions" ? "side-item active" : "side-item"
                  }
                  onClick={() => setScreen("positions")}
                >
                  <span className="side-dot">◧</span>
                  <span className="side-label">
                    Positions{" "}
                    {positions.length > 0 ? (
                      <span className="mono">({positions.length})</span>
                    ) : (
                      ""
                    )}
                  </span>
                </button>
              </div>

              <div className="nav-group">
                <div className="group-title">Supply</div>
                <button
                  type="button"
                  className={
                    screen === "liquidity" ? "side-item active" : "side-item"
                  }
                  onClick={() => setScreen("liquidity")}
                >
                  <span className="side-dot">◫</span>
                  <span className="side-label">Liquidity</span>
                </button>
              </div>

              <div className="nav-group">
                <div className="group-title">Verify</div>
                <button
                  type="button"
                  className={
                    screen === "proofs" ? "side-item active" : "side-item"
                  }
                  onClick={() => setScreen("proofs")}
                >
                  <span className="side-dot">✓</span>
                  <span className="side-label">Proofs</span>
                </button>
              </div>
            </div>

            <div className="sidebar-foot">
              <button
                type="button"
                className="collapse-btn"
                onClick={() => setSidebarCollapsed((c) => !c)}
              >
                {sidebarCollapsed ? "»" : "« Collapse"}
              </button>
            </div>
          </aside>

          <div className="workspace-main">
            <header className="workspace-topbar">
              <div className="crumbs">
                <button
                  type="button"
                  className="crumb-btn"
                  onClick={openLanding}
                >
                  Cadence
                </button>
                <span>/</span>
                <strong>{screenLabels[screen]}</strong>
              </div>

              <div className="header-right">
                {wallet.publicKey && wallet.balances && (
                  <span className="mono wallet-meta">
                    {wallet.balances.usdc.toFixed(2)} {USDC_SYMBOL} ·{" "}
                    {wallet.balances.sol.toFixed(3)} SOL
                  </span>
                )}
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

            <div className="workspace-body">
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

              {/* SCREEN 1: HEDGE BUILDER */}
              {screen === "builder" && (
                <>
                  <div className="screen-intro">
                    <h1>Hedge Builder</h1>
                    <p>
                      Enter your SOL perp exposure to match the protective
                      expiry Floor or Ceiling and preview exact on-chain terms.
                    </p>
                  </div>

                  <HedgeCalculator
                    spotSol={solPrice?.priceUsd ?? null}
                    markets={markets}
                    client={wallet.client}
                    canSign={wallet.canSign}
                    busyAddress={busyAddress}
                    onSelectMatch={setMatchedAddress}
                    onExecuteHedge={executeSwap}
                  />

                  <div className="sub-section">
                    <div className="section-header">
                      <span className="eyebrow">
                        Active Cadence 3-strike epoch
                      </span>
                      <button
                        type="button"
                        className="ghost-link"
                        onClick={() => setScreen("strikes")}
                      >
                        Open full Strike Desk →
                      </button>
                    </div>

                    {cadenceMarkets.length === 0 ? (
                      <div className="empty-banner">
                        <span>
                          No active Cadence SOL strikes seeded right now.
                          {ecosystemMarkets.length > 0
                            ? ` ${ecosystemMarkets.length} ecosystem pm-AMM pools are available in Strike Desk.`
                            : ""}
                        </span>
                        <button
                          type="button"
                          className="btn-outline small"
                          onClick={() => {
                            setDeskFilter("ecosystem");
                            setScreen("strikes");
                          }}
                        >
                          View ecosystem pools →
                        </button>
                      </div>
                    ) : (
                      <div className="three-col">
                        {cadenceMarkets.map((m) => {
                          const isMatch = matchedAddress === m.address;
                          const isFloor = m.oracle?.direction === "below";
                          const mult = m.yesPrice > 0 ? 1 / m.yesPrice : 0;
                          return (
                            <article
                              key={m.address}
                              className={
                                isMatch ? "strike-col matched" : "strike-col"
                              }
                            >
                              <div className="col-kicker">
                                <span
                                  className={
                                    isFloor ? "signal-vermilion" : "signal-green"
                                  }
                                >
                                  {isFloor ? "FLOOR" : "CEILING"}{" "}
                                  {m.oracle?.offsetPct !== undefined
                                    ? `(${m.oracle.offsetPct > 0 ? "+" : ""}${m.oracle.offsetPct}%)`
                                    : ""}
                                </span>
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
                                  style={{
                                    width: `${(m.yesPrice * 100).toFixed(1)}%`,
                                  }}
                                />
                              </div>
                              <div className="odds-row mono">
                                <span className="signal-green">
                                  YES {(m.yesPrice * 100).toFixed(1)}%
                                </span>
                                <span>
                                  {mult > 0 ? `${mult.toFixed(1)}x` : "--"}
                                </span>
                              </div>
                              <div className="strike-actions">
                                <button
                                  type="button"
                                  className="mini-action buy-yes"
                                  disabled={
                                    !wallet.canSign || busyAddress === m.address
                                  }
                                  onClick={() =>
                                    executeSwap(m.address, "usdcToYes", 5)
                                  }
                                >
                                  Buy {isFloor ? "Floor" : "Ceiling"} ($5)
                                </button>
                                <button
                                  type="button"
                                  className="mini-action buy-no"
                                  disabled={
                                    !wallet.canSign || busyAddress === m.address
                                  }
                                  onClick={() =>
                                    executeSwap(m.address, "usdcToNo", 5)
                                  }
                                >
                                  Buy NO ($5)
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* SCREEN 2: STRIKE DESK */}
              {screen === "strikes" && (
                <>
                  <div className="screen-intro">
                    <h1>Strike Desk</h1>
                    <p>
                      Every listed strike by implied odds, multiplier, and
                      remaining dynamic liquidity. Select any row to size a
                      ticket.
                    </p>
                  </div>

                  <div className="kpi-grid">
                    <div className="kpi-card">
                      <span className="card-kicker">SOL mark</span>
                      <div className="kpi-val mono">
                        {solPrice ? `$${solPrice.priceUsd.toFixed(2)}` : "--"}
                      </div>
                      {solSparkline.length >= 2 && (
                        <Sparkline values={solSparkline} width={96} height={22} />
                      )}
                    </div>
                    <div className="kpi-card">
                      <span className="card-kicker">24h realized vol</span>
                      <div className="kpi-val mono">
                        {trackedVol
                          ? `${(trackedVol * 100).toFixed(1)}%`
                          : "--"}
                      </div>
                      <span className="kpi-sub">Hourly close sample</span>
                    </div>
                    <div className="kpi-card">
                      <span className="card-kicker">Cadence strikes</span>
                      <div className="kpi-val mono">{cadenceMarkets.length}</div>
                      <span className="kpi-sub">
                        <span className="mono">{ecosystemMarkets.length}</span>{" "}
                        other pools on {SOLANA_NETWORK}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="card-kicker">Fee schedule</span>
                      <div className="kpi-val mono">2.00%</div>
                      <span className="kpi-sub">Zero settlement fee</span>
                    </div>
                  </div>

                  <div className="filter-bar">
                    <div className="segmented">
                      <button
                        type="button"
                        className={
                          deskFilter === "cadence" ? "mini-btn active" : "mini-btn"
                        }
                        onClick={() => setDeskFilter("cadence")}
                      >
                        Cadence ({cadenceMarkets.length})
                      </button>
                      <button
                        type="button"
                        className={
                          deskFilter === "floors" ? "mini-btn active" : "mini-btn"
                        }
                        onClick={() => setDeskFilter("floors")}
                      >
                        Floors
                      </button>
                      <button
                        type="button"
                        className={
                          deskFilter === "ceilings"
                            ? "mini-btn active"
                            : "mini-btn"
                        }
                        onClick={() => setDeskFilter("ceilings")}
                      >
                        Ceilings
                      </button>
                      <button
                        type="button"
                        className={
                          deskFilter === "ecosystem"
                            ? "mini-btn active"
                            : "mini-btn"
                        }
                        onClick={() => setDeskFilter("ecosystem")}
                      >
                        Ecosystem ({ecosystemMarkets.length})
                      </button>
                    </div>

                    <label className="subtle-toggle">
                      <input
                        type="checkbox"
                        checked={showAll}
                        onChange={(e) => setShowAll(e.target.checked)}
                      />
                      Include expired
                    </label>
                  </div>

                  {filteredDeskMarkets.length === 0 ? (
                    <div className="empty-banner">
                      <span>
                        {deskFilter === "ecosystem"
                          ? `No other ecosystem pm-AMM pools active on ${SOLANA_NETWORK}.`
                          : `No active Cadence ${deskFilter === "floors" ? "Floor" : deskFilter === "ceilings" ? "Ceiling" : "SOL"} strikes right now (seed a new epoch with pnpm --filter @cadence/api seed).`}
                      </span>
                      {deskFilter !== "ecosystem" &&
                        ecosystemMarkets.length > 0 && (
                          <button
                            type="button"
                            className="btn-outline small"
                            onClick={() => setDeskFilter("ecosystem")}
                          >
                            Browse Ecosystem ({ecosystemMarkets.length}) →
                          </button>
                        )}
                    </div>
                  ) : (
                    <div className="desk-stack">
                      {selectedStrike && (
                        <section className="ticket-bar">
                          <div className="ticket-bar-left">
                            <div className="instrument-head">
                              <span className="card-kicker">
                                Selected order ticket
                              </span>
                              <a
                                href={solscanAccountUrl(selectedStrike.address)}
                                target="_blank"
                                rel="noreferrer"
                                className="editorial-link mono"
                              >
                                Solscan Pool ↗
                              </a>
                            </div>
                            <h3 className="ticket-name mono">
                              {selectedStrike.name}
                            </h3>
                            <div className="ticket-inline-stats mono">
                              <span>
                                YES{" "}
                                <strong className="signal-green">
                                  {(selectedStrike.yesPrice * 100).toFixed(1)}%
                                </strong>
                              </span>
                              <span>
                                NO{" "}
                                <strong>
                                  {(selectedStrike.noPrice * 100).toFixed(1)}%
                                </strong>
                              </span>
                              <span>
                                Est. YES payout{" "}
                                <strong className="signal-green">
                                  $
                                  {selectedStrike.yesPrice > 0
                                    ? (
                                        (ticketSizeUsdc * 0.98) /
                                        selectedStrike.yesPrice
                                      ).toFixed(2)
                                    : "--"}
                                </strong>
                              </span>
                              <span>
                                Expires{" "}
                                <strong>
                                  {selectedStrike.resolved
                                    ? `Won ${selectedStrike.winner?.toUpperCase()}`
                                    : formatCountdown(
                                        selectedStrike.secondsLeft,
                                      )}
                                </strong>
                              </span>
                            </div>
                          </div>

                          <div className="ticket-bar-right">
                            <div className="control-row">
                              <span className="muted-label">
                                Size ({USDC_SYMBOL})
                              </span>
                              <div className="pill-row">
                                {[5, 10, 25, 50].map((sz) => (
                                  <button
                                    key={sz}
                                    type="button"
                                    className={
                                      ticketSizeUsdc === sz
                                        ? "mini-btn active"
                                        : "mini-btn"
                                    }
                                    onClick={() => setTicketSizeUsdc(sz)}
                                  >
                                    ${sz}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {selectedStrike.resolved ? (
                              <button
                                type="button"
                                className="btn-solid small"
                                disabled={
                                  !wallet.canSign ||
                                  busyAddress === selectedStrike.address
                                }
                                onClick={() =>
                                  claimMarket(selectedStrike.address)
                                }
                              >
                                Claim payout
                              </button>
                            ) : (
                              <div className="strike-actions">
                                <button
                                  type="button"
                                  className="mini-action buy-yes"
                                  disabled={
                                    !wallet.canSign ||
                                    busyAddress === selectedStrike.address
                                  }
                                  onClick={() =>
                                    executeSwap(
                                      selectedStrike.address,
                                      "usdcToYes",
                                      ticketSizeUsdc,
                                    )
                                  }
                                >
                                  Buy YES (${ticketSizeUsdc})
                                </button>
                                <button
                                  type="button"
                                  className="mini-action buy-no"
                                  disabled={
                                    !wallet.canSign ||
                                    busyAddress === selectedStrike.address
                                  }
                                  onClick={() =>
                                    executeSwap(
                                      selectedStrike.address,
                                      "usdcToNo",
                                      ticketSizeUsdc,
                                    )
                                  }
                                >
                                  Buy NO (${ticketSizeUsdc})
                                </button>
                              </div>
                            )}
                          </div>
                        </section>
                      )}

                      <div className="table-wrap full-desk-table">
                        <table>
                          <thead>
                            <tr>
                              <th>Contract</th>
                              <th className="num-col">YES</th>
                              <th className="num-col">Payout</th>
                              <th className="num-col">L(t)/L0</th>
                              <th className="num-col">Expires</th>
                              <th className="num-col">Ticket</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filteredDeskMarkets.map((m) => {
                              const activeRow =
                                selectedStrike?.address === m.address;
                              return (
                                <tr
                                  key={m.address}
                                  className={
                                    activeRow
                                      ? "selectable active"
                                      : "selectable"
                                  }
                                  onClick={() =>
                                    setSelectedStrikeAddr(m.address)
                                  }
                                >
                                  <td className="contract-col mono">
                                    {m.name}
                                  </td>
                                  <td className="num-col mono signal-green">
                                    {(m.yesPrice * 100).toFixed(1)}%
                                  </td>
                                  <td className="num-col mono">
                                    {m.yesPrice > 0
                                      ? `${(1 / m.yesPrice).toFixed(1)}x`
                                      : "--"}
                                  </td>
                                  <td className="num-col mono muted-cell">
                                    {m.lpDecay
                                      ? `${(m.lpDecay.liquidityDecayFactor * 100).toFixed(0)}%`
                                      : "--"}
                                  </td>
                                  <td className="num-col mono">
                                    {m.resolved
                                      ? `Won ${m.winner?.toUpperCase()}`
                                      : formatCountdown(m.secondsLeft)}
                                  </td>
                                  <td className="num-col">
                                    <span
                                      className={
                                        activeRow
                                          ? "row-pill active mono"
                                          : "row-pill mono"
                                      }
                                    >
                                      {activeRow ? "Selected" : "Select"}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* SCREEN 3: POSITIONS & EARLY EXIT */}
              {screen === "positions" && (
                <>
                  <div className="screen-intro">
                    <h1>Positions &amp; Early Exit</h1>
                    <p>
                      Held outcome tokens read directly from your wallet. Sell
                      back into the pm-AMM mid-epoch if you close your perp
                      early, or claim 1.00 {USDC_SYMBOL} per winning token after
                      expiry.
                    </p>
                  </div>

                  {!wallet.publicKey ? (
                    <div className="empty-banner">
                      <span>
                        Connect Phantom, Solflare, or Backpack to inspect held
                        contracts.
                      </span>
                    </div>
                  ) : positionsLoading ? (
                    <p className="body-muted mono">
                      Scanning associated token accounts...
                    </p>
                  ) : positions.length === 0 ? (
                    <div className="empty-banner">
                      <span>
                        No YES or NO outcome tokens held across active markets.
                      </span>
                      <button
                        type="button"
                        className="btn-outline small"
                        onClick={() => setScreen("builder")}
                      >
                        Open Hedge Builder →
                      </button>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Contract</th>
                            <th>Held Shares</th>
                            <th>Early Exit Quote</th>
                            <th>Status</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {positions.map((pos) => (
                            <tr key={pos.market.address}>
                              <td className="mono">{pos.market.name}</td>
                              <td className="mono">
                                {pos.yesTokens > 0 && (
                                  <span className="signal-green">
                                    {pos.yesTokens.toFixed(2)} YES{" "}
                                  </span>
                                )}
                                {pos.noTokens > 0 && (
                                  <span className="signal-vermilion">
                                    {pos.noTokens.toFixed(2)} NO
                                  </span>
                                )}
                              </td>
                              <td className="mono">
                                {pos.market.resolved
                                  ? pos.claimableUsdc && pos.claimableUsdc > 0
                                    ? `$${pos.claimableUsdc.toFixed(2)} claimable`
                                    : "Settled OTM"
                                  : pos.yesExitUsdc !== null
                                    ? `$${pos.yesExitUsdc.toFixed(2)} ${USDC_SYMBOL}`
                                    : pos.noExitUsdc !== null
                                      ? `$${pos.noExitUsdc.toFixed(2)} ${USDC_SYMBOL}`
                                      : "--"}
                              </td>
                              <td className="mono">
                                {pos.market.resolved
                                  ? `Resolved ${pos.market.winner?.toUpperCase()}`
                                  : formatCountdown(pos.market.secondsLeft)}
                              </td>
                              <td className="right">
                                {pos.market.resolved ? (
                                  pos.claimableUsdc && pos.claimableUsdc > 0 ? (
                                    <button
                                      type="button"
                                      className="mini-action buy-yes"
                                      disabled={
                                        busyAddress === pos.market.address
                                      }
                                      onClick={() =>
                                        claimMarket(pos.market.address)
                                      }
                                    >
                                      Claim ${pos.claimableUsdc.toFixed(2)}
                                    </button>
                                  ) : null
                                ) : (
                                  <div className="inline-actions">
                                    {pos.yesRaw > 0 && (
                                      <button
                                        type="button"
                                        className="mini-action"
                                        disabled={
                                          busyAddress === pos.market.address
                                        }
                                        onClick={() =>
                                          exitPositionEarly(
                                            pos.market.address,
                                            "yesToUsdc",
                                            pos.yesRaw,
                                          )
                                        }
                                      >
                                        Exit YES
                                      </button>
                                    )}
                                    {pos.noRaw > 0 && (
                                      <button
                                        type="button"
                                        className="mini-action"
                                        disabled={
                                          busyAddress === pos.market.address
                                        }
                                        onClick={() =>
                                          exitPositionEarly(
                                            pos.market.address,
                                            "noToUsdc",
                                            pos.noRaw,
                                          )
                                        }
                                      >
                                        Exit NO
                                      </button>
                                    )}
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {/* SCREEN 4: LIQUIDITY & DECAY */}
              {screen === "liquidity" && (
                <>
                  <div className="screen-intro">
                    <h1>Liquidity &amp; Decay</h1>
                    <p>
                      Non-custodial pool telemetry. Dynamic{" "}
                      <code>sqrt(1 - t/T)</code> scaling reduces adverse
                      selection as expiry nears. Supply directly into any live
                      strike pool on-chain.
                    </p>
                  </div>

                  {treasury && (
                    <div className="kpi-grid">
                      <div className="kpi-card">
                        <span className="card-kicker">Active strikes</span>
                        <div className="kpi-val mono">
                          {treasury.activeMarkets}
                        </div>
                      </div>
                      <div className="kpi-card">
                        <span className="card-kicker">
                          House seeded ({USDC_SYMBOL})
                        </span>
                        <div className="kpi-val mono">
                          ${treasury.totalSeededUsdc}
                        </div>
                      </div>
                      <div className="kpi-card">
                        <span className="card-kicker">Avg L(t)/L0</span>
                        <div className="kpi-val mono">
                          {(treasury.avgLiquidityDecayFactor * 100).toFixed(1)}%
                        </div>
                      </div>
                      <div className="kpi-card">
                        <span className="card-kicker">Resolved epochs</span>
                        <div className="kpi-val mono">
                          {treasury.resolvedMarkets}
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="lp-split">
                    <PmAmmDecayChart
                      activeDecayRatio={
                        treasury && treasury.activeMarkets > 0
                          ? treasury.avgLiquidityDecayFactor ** 2
                          : null
                      }
                    />

                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Strike Pool</th>
                            <th>YES</th>
                            <th>L(t)/L0</th>
                            <th>E[V(t)]</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {markets
                            .filter((m) => !m.resolved)
                            .slice(0, 12)
                            .map((m) => (
                              <tr key={m.address}>
                                <td className="mono">{m.name}</td>
                                <td className="mono">
                                  {(m.yesPrice * 100).toFixed(1)}%
                                </td>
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
                                    disabled={
                                      !wallet.canSign ||
                                      busyAddress === m.address
                                    }
                                    onClick={() => depositLp(m.address, 10)}
                                  >
                                    Supply $10
                                  </button>
                                </td>
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {/* SCREEN 5: SETTLEMENT PROOFS */}
              {screen === "proofs" && (
                <>
                  <div className="screen-intro">
                    <h1>Settlement Proofs</h1>
                    <p>
                      Every expired Cadence strike settles against the Binance +
                      Coinbase spot midpoint, with cross-exchange spread and
                      Solscan transaction recorded permanently.
                    </p>
                  </div>

                  {resolutions.length === 0 ? (
                    <div className="empty-banner">
                      <span>
                        No settled epochs recorded yet. Proofs appear
                        automatically when an active strike expires and
                        resolves.
                      </span>
                    </div>
                  ) : (
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th>Contract</th>
                            <th>Strike</th>
                            <th>Settled Mark</th>
                            <th>Winner</th>
                            <th>On-Chain Tx</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resolutions.map((r) => (
                            <tr key={r.marketPda}>
                              <td className="mono">{r.name}</td>
                              <td className="mono">${r.strikeUsd}</td>
                              <td className="mono">
                                ${r.settledPriceUsd.toFixed(2)} (±$
                                {r.confidenceUsd.toFixed(2)})
                              </td>
                              <td className="mono signal-green">
                                {r.winner.toUpperCase()}
                              </td>
                              <td>
                                <a
                                  href={solscanTxUrl(r.signature)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="editorial-link mono"
                                >
                                  Solscan ↗
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function App() {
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
