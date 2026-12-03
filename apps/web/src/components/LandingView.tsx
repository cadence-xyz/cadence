import {
  SOLANA_NETWORK,
  USDC_SYMBOL,
  solscanAccountUrl,
} from "../lib/network";
import {
  HeroPayoffInstrument,
  PmAmmDecayChart,
  Sparkline,
} from "./ChronographVisuals";
import type { LadderMarket } from "./HedgeCalculator";

export type WorkspaceScreen =
  | "builder"
  | "strikes"
  | "positions"
  | "liquidity"
  | "proofs";

interface LandingViewProps {
  solPrice: number | null;
  solChange24h: number | null;
  solSparkline: number[];
  trackedVol: number | null;
  cadenceMarkets: LadderMarket[];
  ecosystemCount: number;
  onOpenWorkspace: (screen?: WorkspaceScreen, strikeAddress?: string) => void;
}

function formatCountdown(secs: number): string {
  if (secs <= 0) return "Expired";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function LandingView({
  solPrice,
  solChange24h,
  solSparkline,
  trackedVol,
  cadenceMarkets,
  ecosystemCount,
  onOpenWorkspace,
}: LandingViewProps) {
  const activeCadence = cadenceMarkets.filter(
    (m) => !m.resolved && m.secondsLeft > 0,
  );
  const soonest = activeCadence[0] ?? null;
  const spot = solPrice ?? 73.5;
  const volPct = trackedVol ? (trackedVol * 100).toFixed(1) : "64.5";

  const workflowCards: Array<{
    tag: string;
    screenLabel: string;
    title: string;
    desc: string;
    rows: Array<{ label: string; value: string; tone?: "green" | "rose" }>;
    cta: string;
    target: WorkspaceScreen;
  }> = [
    {
      tag: "Match",
      screenLabel: "Hedge Builder",
      title: "Match your perp position",
      desc: "Input your SOL perp side, entry, and leverage to locate the protective expiry strike.",
      rows: [
        { label: "Perp leg", value: `Long 10x @ $${spot.toFixed(2)}` },
        {
          label: "Danger mark",
          value: `$${(spot * 0.91).toFixed(2)} (-9.0%)`,
          tone: "rose",
        },
        {
          label: "Matched Floor",
          value: `SOL <= $${(spot * 0.99).toFixed(2)}`,
          tone: "green",
        },
      ],
      cta: "Open Hedge Builder →",
      target: "builder",
    },
    {
      tag: "Size",
      screenLabel: "Strike Desk",
      title: "Lock capped upfront cost",
      desc: "Preview exact shares, 2% pm-AMM fee, and payout multiplier before signing.",
      rows: [
        { label: "Max loss", value: `10.00 ${USDC_SYMBOL}` },
        { label: "Swap fee (2%)", value: `0.20 ${USDC_SYMBOL}` },
        {
          label: "ITM payout",
          value: `~68.40 ${USDC_SYMBOL} (6.8x)`,
          tone: "green",
        },
      ],
      cta: "Open Strike Desk →",
      target: "strikes",
    },
    {
      tag: "Exit",
      screenLabel: "Positions",
      title: "Sell early or settle at expiry",
      desc: "Close your hedge back into the pool mid-hour, or redeem winning shares 1:1.",
      rows: [
        { label: "Held shares", value: "68.40 YES" },
        {
          label: "Early exit",
          value: `19.44 ${USDC_SYMBOL} (+94%)`,
          tone: "green",
        },
        { label: "Expiry claim", value: `1.00 ${USDC_SYMBOL} / share` },
      ],
      cta: "Inspect Positions →",
      target: "positions",
    },
    {
      tag: "Supply",
      screenLabel: "Liquidity",
      title: "Earn fees with decay safety",
      desc: "Active pool depth scales down via sqrt(1 - t/T) to shield LPs near expiry.",
      rows: [
        { label: "Depth curve", value: "L0 * sqrt(1 - t/T)" },
        { label: "Seed vol input", value: `${volPct}% realized` },
        { label: "Custody", value: "Direct SPL deposit", tone: "green" },
      ],
      cta: "Open Liquidity Desk →",
      target: "liquidity",
    },
  ];

  return (
    <div className="broadsheet">
      {/* 1. Hero Section */}
      <section className="hero-grid">
        <div className="hero-left">
          <div className="chrono-kicker">
            <span className="pulse-dot" />
            <span>Solana perp protection · 1-hour rolling strikes</span>
            {soonest && (
              <span className="mono signal-vermilion">
                Next expiry {formatCountdown(soonest.secondsLeft)}
              </span>
            )}
          </div>

          <h1 className="broadsheet-title">
            Fixed-cost floors and ceilings for Solana perps.
          </h1>

          <p className="broadsheet-lead">
            Protect leveraged Drift or Jupiter positions over 1-hour windows
            with fully paid outcome contracts on the{" "}
            <a
              href="https://predict-pm-amm.dev/"
              target="_blank"
              rel="noreferrer"
              className="editorial-link mono"
            >
              $PREDICT
            </a>{" "}
            pm-AMM. Know your exact premium, break-even, and payout before
            signing. Sell early if you close your perp mid-hour.
          </p>

          <div className="hero-telemetry">
            <div className="telemetry-item">
              <span className="telemetry-label">SOL mark</span>
              <div className="telemetry-val mono">
                ${spot.toFixed(2)}
                {typeof solChange24h === "number" && (
                  <span
                    className={
                      solChange24h >= 0 ? "signal-green" : "signal-vermilion"
                    }
                  >
                    {" "}
                    {solChange24h >= 0 ? "+" : ""}
                    {solChange24h.toFixed(2)}%
                  </span>
                )}
              </div>
            </div>

            {solSparkline.length >= 2 && (
              <div className="telemetry-item">
                <span className="telemetry-label">24h path</span>
                <Sparkline values={solSparkline} />
              </div>
            )}

            <div className="telemetry-item">
              <span className="telemetry-label">24h realized vol</span>
              <div className="telemetry-val mono">{volPct}%</div>
            </div>
          </div>

          <div className="hero-cta-row">
            <button
              type="button"
              className="btn-solid"
              onClick={() => onOpenWorkspace("builder")}
            >
              Open Hedge Workspace
            </button>
            <a href="#strikes" className="btn-outline">
              Inspect live strikes
            </a>
          </div>
        </div>

        <div className="hero-right">
          <HeroPayoffInstrument
            solSpot={solPrice}
            annualVol={trackedVol}
            onLaunchBuilder={() => onOpenWorkspace("builder")}
          />
        </div>
      </section>

      {/* 2. Expanded 4-Stage Workflow Grid */}
      <section className="sheet-section">
        <div className="section-meta">
          <span className="eyebrow">Workflow</span>
          <h2 className="sheet-heading">
            Match, size, exit or settle. Every screen has one job.
          </h2>
        </div>

        <div className="workflow-cards-grid">
          {workflowCards.map((card) => (
            <article key={card.tag} className="workflow-card">
              <div className="workflow-card-head">
                <span className="workflow-tag">{card.tag}</span>
                <span className="workflow-screen">{card.screenLabel}</span>
              </div>

              <div className="workflow-copy">
                <h3>{card.title}</h3>
                <p>{card.desc}</p>
              </div>

              <div className="workflow-mini-spec">
                {card.rows.map((r) => (
                  <div key={r.label} className="workflow-spec-row">
                    <span>{r.label}</span>
                    <strong
                      className={
                        r.tone === "green"
                          ? "mono signal-green"
                          : r.tone === "rose"
                            ? "mono signal-vermilion"
                            : "mono"
                      }
                    >
                      {r.value}
                    </strong>
                  </div>
                ))}
              </div>

              <button
                type="button"
                className="workflow-cta"
                onClick={() => onOpenWorkspace(card.target)}
              >
                {card.cta}
              </button>
            </article>
          ))}
        </div>
      </section>

      {/* 3. Live Listed Strikes Board */}
      <section id="strikes" className="sheet-section">
        <div className="preview-header">
          <div>
            <span className="eyebrow">Live strike board</span>
            <h2 className="sheet-heading compact">
              Active SOL Floors &amp; Ceilings
            </h2>
          </div>
          <button
            type="button"
            className="btn-outline small"
            onClick={() => onOpenWorkspace("strikes")}
          >
            Full Strike Desk (
            <span className="mono">{activeCadence.length}</span> Cadence /{" "}
            <span className="mono">{ecosystemCount}</span> ecosystem) →
          </button>
        </div>

        {activeCadence.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Contract</th>
                  <th>Vs. mark</th>
                  <th>Implied odds</th>
                  <th>Multiplier</th>
                  <th>L(t)/L0</th>
                  <th>Expires</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {activeCadence.map((m) => {
                  const isFloor = m.oracle?.direction === "below";
                  const mult = m.yesPrice > 0 ? 1 / m.yesPrice : 0;
                  const distPct =
                    m.oracle && spot > 0
                      ? ((m.oracle.strikeUsd - spot) / spot) * 100
                      : 0;
                  return (
                    <tr key={m.address}>
                      <td>
                        <span
                          className={
                            isFloor ? "type-tag floor" : "type-tag ceiling"
                          }
                        >
                          {isFloor ? "Floor" : "Ceiling"}
                        </span>
                      </td>
                      <td>
                        <a
                          href={solscanAccountUrl(m.address)}
                          target="_blank"
                          rel="noreferrer"
                          className="table-link mono"
                        >
                          {m.name}
                        </a>
                      </td>
                      <td className="mono muted-cell">
                        {distPct >= 0 ? "+" : ""}
                        {distPct.toFixed(2)}%
                      </td>
                      <td className="mono signal-green">
                        {(m.yesPrice * 100).toFixed(1)}%
                      </td>
                      <td className="mono">
                        {mult > 0 ? `${mult.toFixed(1)}x` : "--"}
                      </td>
                      <td className="mono muted-cell">
                        {m.lpDecay
                          ? `${(m.lpDecay.liquidityDecayFactor * 100).toFixed(0)}%`
                          : "--"}
                      </td>
                      <td className="mono">{formatCountdown(m.secondsLeft)}</td>
                      <td className="right">
                        <button
                          type="button"
                          className="btn-outline tiny"
                          onClick={() => onOpenWorkspace("strikes", m.address)}
                        >
                          Ticket →
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-banner">
            <span>
              No active Cadence SOL epoch seeded right now
              {ecosystemCount > 0
                ? ` (${ecosystemCount} other pm-AMM markets are live on ${SOLANA_NETWORK}).`
                : "."}
            </span>
            <button
              type="button"
              className="btn-outline small"
              onClick={() => onOpenWorkspace("strikes")}
            >
              Browse live pools →
            </button>
          </div>
        )}
      </section>

      {/* 4. Why Dynamic pm-AMM Beats Alternatives */}
      <section id="curve" className="sheet-section">
        <div className="section-meta">
          <span className="eyebrow">Mechanism design</span>
          <h2 className="sheet-heading">
            Why short-duration strikes require Paradigm's dynamic pm-AMM.
          </h2>
        </div>

        <div className="curve-comparison-grid">
          <PmAmmDecayChart
            activeDecayRatio={soonest?.lpDecay?.timeRemainingRatio ?? null}
          />

          <div className="matrix-wrap">
            <table className="matrix-table">
              <thead>
                <tr>
                  <th>Mechanism</th>
                  <th className="cadence-col-head">
                    <span className="cadence-head-label">
                      <span className="cadence-head-dot" />
                      Cadence · pm-AMM
                    </span>
                  </th>
                  <th>Order book</th>
                  <th>Uniswap / LMSR</th>
                  <th>Parimutuel</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="prop-col">1h OTM strike liquidity</td>
                  <td className="cadence-col">
                    <span className="check-mark">✓</span> Instant from seed
                  </td>
                  <td className="muted-cell">MMs skip short OTM</td>
                  <td className="muted-cell">Mispriced tails</td>
                  <td className="muted-cell">No live odds</td>
                </tr>
                <tr>
                  <td className="prop-col">Sell / exit mid-epoch</td>
                  <td className="cadence-col">
                    <span className="check-mark">✓</span> Anytime (
                    <code className="mono">yesToUsdc</code>)
                  </td>
                  <td className="muted-cell">Wide / empty book</td>
                  <td className="muted-cell">Heavy slippage</td>
                  <td className="fail-cell">Locked until end</td>
                </tr>
                <tr>
                  <td className="prop-col">End-of-epoch LP safety</td>
                  <td className="cadence-col">
                    <span className="check-mark">✓</span>{" "}
                    <code className="mono">sqrt(T - t)</code> decay
                  </td>
                  <td className="muted-cell">Adverse pickoff</td>
                  <td className="fail-cell">
                    <span className="mono">100%</span> LP wipeout
                  </td>
                  <td className="muted-cell">No AMM quotes</td>
                </tr>
                <tr>
                  <td className="prop-col">OTM initial pricing</td>
                  <td className="cadence-col">
                    <span className="check-mark">✓</span>{" "}
                    <span className="mono">24h</span> realized-vol CDF
                  </td>
                  <td className="muted-cell">Manual market makers</td>
                  <td className="fail-cell">
                    <span className="mono">50/50</span> drained
                  </td>
                  <td className="muted-cell">Unknown until end</td>
                </tr>
                <tr>
                  <td className="prop-col">Expiry claim &amp; fee</td>
                  <td className="cadence-col">
                    <span className="check-mark">✓</span>{" "}
                    <span className="mono">0%</span> fee (
                    <span className="mono">1:1 {USDC_SYMBOL}</span>)
                  </td>
                  <td className="muted-cell">Close taker fee</td>
                  <td className="muted-cell">Pool exit fee</td>
                  <td className="fail-cell">
                    <span className="mono">2-5%</span> pool rake
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 5. Asymmetrical Contract Rules (Lead "Capped risk" Card + 2 Quiet Cards) */}
      <section id="rules" className="sheet-section">
        <div className="section-meta">
          <span className="eyebrow">Contract rules</span>
          <h2 className="sheet-heading">
            Three settlement rules every trader should know up front.
          </h2>
        </div>

        <div className="rules-grid">
          <article className="rule-cell lead">
            <div className="card-kicker">Capped risk</div>
            <div className="lead-stat">
              <span className="lead-figure mono">1.00 {USDC_SYMBOL}</span>
              <span className="lead-sub">
                redeemed per winning share · zero settlement fee
              </span>
            </div>
            <h3>Fixed premium in, known payout out</h3>
            <p>
              You cannot be liquidated on a Cadence hedge and you never pay
              hourly funding. Your maximum loss is strictly the upfront{" "}
              {USDC_SYMBOL} premium paid into the swap, and every winning share
              redeems 1:1 on-chain.
            </p>
          </article>

          <article className="rule-cell quiet">
            <div className="card-kicker rose">Expiry mark</div>
            <h3>Settles at expiry, not intraday wicks</h3>
            <p>
              Perp liquidations trigger when price touches a level mid-hour.
              Cadence Floors and Ceilings settle strictly on the dual-exchange
              (Binance + Coinbase) spot midpoint <strong>at expiry</strong>. If
              SOL wicks past your strike and recovers before expiry, holding to
              settlement pays <span className="mono">0</span> (though you can
              sell mid-hour while ITM).
            </p>
          </article>

          <article className="rule-cell quiet">
            <div className="card-kicker">On-chain custody</div>
            <h3>Direct SPL execution &amp; public proofs</h3>
            <p>
              Cadence never custodies user funds. Every trade signs directly
              against the open-source <code className="mono">$PREDICT</code>{" "}
              pm-AMM program on Solana, and every resolved epoch logs its exact
              settlement price, cross-exchange spread, and Solscan transaction.
            </p>
          </article>
        </div>
      </section>
    </div>
  );
}
