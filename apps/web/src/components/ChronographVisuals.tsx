import { useEffect, useMemo, useRef, useState } from "react";
import { AxisBottom, AxisLeft } from "@visx/axis";
import { curveLinear, curveMonotoneX } from "@visx/curve";
import { LinearGradient } from "@visx/gradient";
import { Group } from "@visx/group";
import { scaleLinear } from "@visx/scale";
import { Area, AreaClosed, Line, LinePath } from "@visx/shape";
import { USDC_SYMBOL } from "../lib/network";

const MONO_STACK = '"Geist Mono Variable", ui-monospace, monospace';

function useContainerWidth(fallback = 520) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(fallback);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 120) {
        setWidth((prev) => (Math.abs(prev - next) > 1 ? next : prev));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { ref, width };
}

export function Sparkline({
  values,
  width = 112,
  height = 28,
}: {
  values: number[];
  width?: number;
  height?: number;
}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.12 || 0.5;

  const xScale = scaleLinear<number>({
    domain: [0, values.length - 1],
    range: [2, width - 2],
  });
  const yScale = scaleLinear<number>({
    domain: [min - pad, max + pad],
    range: [height - 3, 3],
  });

  const isUp = values[values.length - 1] >= values[0];
  const strokeColor = isUp ? "#5eead4" : "#ff7aa2";
  const gradId = isUp ? "sparkUp" : "sparkDown";

  return (
    <svg width={width} height={height} aria-label="24h SOL price trend">
      <LinearGradient
        id={gradId}
        from={strokeColor}
        to={strokeColor}
        fromOpacity={0.26}
        toOpacity={0}
      />
      <AreaClosed<number>
        data={values}
        x={(_, i) => xScale(i)}
        y={(d) => yScale(d)}
        yScale={yScale}
        curve={curveMonotoneX}
        fill={`url(#${gradId})`}
      />
      <LinePath<number>
        data={values}
        x={(_, i) => xScale(i)}
        y={(d) => yScale(d)}
        curve={curveMonotoneX}
        stroke={strokeColor}
        strokeWidth={1.5}
      />
    </svg>
  );
}

interface PayoffDatum {
  movePct: number;
  unhedgedPnl: number;
  hedgedPnl: number;
  itm: boolean;
}

/**
 * Level 1 & Level 2 Progressive Disclosure (Hero):
 * Minimal surface at rest (two 1.5px/1.75px curves, soft color washes, floor marker,
 * current spot marker, 3 axis labels, 400ms ease-out mount reveal).
 * Hovering or touch-dragging reveals exact Hedged vs Unhedged PnL in one floating tooltip.
 */
export function HeroPayoffInstrument({
  solSpot,
  annualVol,
  onLaunchBuilder,
}: {
  solSpot: number | null;
  annualVol: number | null;
  onLaunchBuilder: () => void;
}) {
  const [side, setSide] = useState<"floor" | "ceiling">("floor");
  const [leverage, setLeverage] = useState<number>(10);
  const [hoverMovePct, setHoverMovePct] = useState<number | null>(null);

  const { ref, width } = useContainerWidth(520);
  const height = 204;
  const margin = { top: 20, right: 20, bottom: 28, left: 46 };
  const innerW = Math.max(80, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const spot = solSpot ?? 72.55;
  const vol = annualVol ?? 0.45;
  const marginUsdc = 100;
  const hedgePremium = 10;

  const activeMovePct =
    hoverMovePct ?? (side === "floor" ? -4.2 : 4.2);

  const model = useMemo(() => {
    const strikePct = side === "floor" ? -2.5 : 2.5;
    const strikePrice = spot * (1 + strikePct / 100);

    const sigma1h = Math.max(0.32, vol) * Math.sqrt(1 / 8760);
    const z = Math.min(
      1.9,
      Math.abs(strikePct / 100) / Math.max(sigma1h, 0.012),
    );
    const prob = Math.max(0.12, Math.min(0.22, 0.48 * Math.exp(-0.5 * z * z)));
    const grossPayout = (hedgePremium * 0.98) / prob;

    const evalAt = (movePct: number): PayoffDatum => {
      const rawPerp =
        side === "floor"
          ? marginUsdc * leverage * (movePct / 100)
          : marginUsdc * leverage * (-movePct / 100);
      const unhedgedPnl = Math.max(-marginUsdc, rawPerp);
      const itm =
        side === "floor" ? movePct <= strikePct : movePct >= strikePct;
      const hedgeNet = itm ? grossPayout - hedgePremium : -hedgePremium;
      return {
        movePct,
        unhedgedPnl,
        hedgedPnl: unhedgedPnl + hedgeNet,
        itm,
      };
    };

    const series: PayoffDatum[] = [];
    for (let m = -6; m <= 6.0001; m += 0.125) {
      series.push(evalAt(Math.round(m * 1000) / 1000));
    }

    return { strikePct, strikePrice, grossPayout, evalAt, series };
  }, [side, leverage, spot, vol]);

  const currentSim = model.evalAt(activeMovePct);

  const xScale = useMemo(
    () => scaleLinear<number>({ domain: [-6, 6], range: [0, innerW] }),
    [innerW],
  );

  const yScale = useMemo(
    () =>
      scaleLinear<number>({
        domain: [-110, 115],
        range: [innerH, 0],
        clamp: true,
      }),
    [innerH],
  );

  function scrubAtClientX(clientX: number, rect: DOMRect) {
    const localX = Math.max(0, Math.min(innerW, clientX - rect.left));
    const pct = xScale.invert(localX);
    const snapped = Math.max(-6, Math.min(6, Math.round(pct * 4) / 4));
    setHoverMovePct(snapped);
  }

  const cursorX = xScale(currentSim.movePct);
  const strikeX = xScale(model.strikePct);
  const spotX = xScale(0);
  const zeroY = yScale(0);
  const protectX = side === "floor" ? 0 : strikeX;
  const protectW = side === "floor" ? strikeX : innerW - strikeX;

  const simPrice = spot * (1 + activeMovePct / 100);
  const tooltipLeftPct = ((margin.left + cursorX) / width) * 100;
  const alignRight = tooltipLeftPct > 62;

  return (
    <div className="instrument-box">
      <div className="instrument-head">
        <span className="card-kicker">
          $100 perp + ${hedgePremium} {USDC_SYMBOL}{" "}
          {side === "floor" ? "Floor" : "Ceiling"}
        </span>
        <div className="inline-legend">
          <span className="legend-item">
            <i className="swatch-dot periwinkle" /> Hedged
          </span>
          <span className="legend-item muted-cell">
            <i className="swatch-dash rose" /> Unhedged
          </span>
        </div>
      </div>

      <div className="instrument-controls">
        <div className="segmented">
          <button
            type="button"
            className={side === "floor" ? "seg long active" : "seg"}
            onClick={() => {
              setSide("floor");
              setHoverMovePct(null);
            }}
          >
            Long + Floor
          </button>
          <button
            type="button"
            className={side === "ceiling" ? "seg short active" : "seg"}
            onClick={() => {
              setSide("ceiling");
              setHoverMovePct(null);
            }}
          >
            Short + Ceiling
          </button>
        </div>

        <div className="pill-row mono">
          {[5, 10, 20].map((lev) => (
            <button
              key={lev}
              type="button"
              className={leverage === lev ? "mini-btn active" : "mini-btn"}
              onClick={() => setLeverage(lev)}
            >
              {lev}x
            </button>
          ))}
        </div>
      </div>

      <div ref={ref} className="visx-chart-frame chart-mount">
        {/* Single Floating Crosshair Tooltip */}
        <div
          className={
            alignRight ? "chart-tooltip align-right mono" : "chart-tooltip mono"
          }
          style={{ left: `${Math.max(8, Math.min(92, tooltipLeftPct))}%` }}
        >
          <span className="tt-price">
            SOL ${simPrice.toFixed(2)} ({activeMovePct >= 0 ? "+" : ""}
            {activeMovePct.toFixed(1)}%)
          </span>
          <div className="tt-vals">
            <span className="signal-periwinkle">
              Hedged {currentSim.hedgedPnl >= 0 ? "+" : ""}$
              {currentSim.hedgedPnl.toFixed(0)}
            </span>
            <span className="muted-cell">·</span>
            <span className="signal-vermilion">
              Unhedged {currentSim.unhedgedPnl >= 0 ? "+" : ""}$
              {currentSim.unhedgedPnl.toFixed(0)}
            </span>
          </div>
        </div>

        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ display: "block", maxWidth: "100%", touchAction: "none" }}
        >
          <defs>
            <LinearGradient
              id="heroCurveFade"
              from="#b7c3f3"
              to="#b7c3f3"
              fromOpacity={0.28}
              toOpacity={0}
            />
            <LinearGradient
              id="heroProtectWash"
              from="#5eead4"
              to="#5eead4"
              fromOpacity={0.11}
              toOpacity={0.02}
            />
            <LinearGradient
              id="heroLossWash"
              from="#cf1259"
              to="#cf1259"
              fromOpacity={0.02}
              toOpacity={0.12}
            />
            <filter id="dotGlow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <Group left={margin.left} top={margin.top}>
            {/* Soft Color Washes instead of heavy gridlines */}
            <rect
              x={0}
              y={zeroY}
              width={innerW}
              height={Math.max(0, innerH - zeroY)}
              fill="url(#heroLossWash)"
            />
            <rect
              x={protectX}
              y={0}
              width={Math.max(0, protectW)}
              height={innerH}
              fill="url(#heroProtectWash)"
            />

            {/* Subtle $0 Baseline */}
            <Line
              from={{ x: 0, y: zeroY }}
              to={{ x: innerW, y: zeroY }}
              stroke="rgba(255, 255, 255, 0.12)"
              strokeWidth={1}
            />

            {/* Spot Reference */}
            <Line
              from={{ x: spotX, y: 0 }}
              to={{ x: spotX, y: innerH }}
              stroke="rgba(255, 255, 255, 0.08)"
              strokeWidth={1}
            />

            {/* Floor / Ceiling Marker */}
            <Line
              from={{ x: strikeX, y: 0 }}
              to={{ x: strikeX, y: innerH }}
              stroke="rgba(94, 234, 212, 0.42)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <text
              x={
                side === "floor"
                  ? Math.max(6, strikeX - 6)
                  : Math.min(innerW - 6, strikeX + 6)
              }
              y={innerH - 7}
              textAnchor={side === "floor" ? "end" : "start"}
              className="svg-label mint"
            >
              {side === "floor" ? "Floor" : "Ceiling"} $
              {model.strikePrice.toFixed(2)}
            </text>

            {/* Gradient Area Fill under Hedged Curve */}
            <AreaClosed<PayoffDatum>
              data={model.series}
              x={(d) => xScale(d.movePct)}
              y={(d) => yScale(d.hedgedPnl)}
              yScale={yScale}
              curve={curveLinear}
              fill="url(#heroCurveFade)"
            />

            {/* Unhedged Perp (1.5px dashed) */}
            <LinePath<PayoffDatum>
              data={model.series}
              x={(d) => xScale(d.movePct)}
              y={(d) => yScale(d.unhedgedPnl)}
              curve={curveLinear}
              stroke="rgba(255, 122, 162, 0.8)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />

            {/* Hedged Portfolio (1.75px crisp stroke) */}
            <LinePath<PayoffDatum>
              data={model.series}
              x={(d) => xScale(d.movePct)}
              y={(d) => yScale(d.hedgedPnl)}
              curve={curveLinear}
              stroke="#b7c3f3"
              strokeWidth={1.75}
            />

            {/* Crosshair + Glowing Active Dot */}
            <Line
              from={{ x: cursorX, y: 0 }}
              to={{ x: cursorX, y: innerH }}
              stroke="rgba(248, 250, 253, 0.28)"
              strokeWidth={1}
            />
            <circle
              cx={cursorX}
              cy={yScale(currentSim.unhedgedPnl)}
              r={3}
              fill="#ff7aa2"
            />
            <circle
              cx={cursorX}
              cy={yScale(currentSim.hedgedPnl)}
              r={4.5}
              fill="#b7c3f3"
              filter="url(#dotGlow)"
            />

            <AxisLeft
              scale={yScale}
              tickValues={[-100, 0, 100]}
              hideAxisLine
              hideTicks
              tickFormat={(v) => {
                const n = Number(v);
                return n > 0 ? `+$${n}` : n < 0 ? `-$${Math.abs(n)}` : "$0";
              }}
              tickLabelProps={() => ({
                fill: "rgba(248, 250, 253, 0.52)",
                fontSize: 10,
                fontFamily: MONO_STACK,
                textAnchor: "end",
                dx: -6,
                dy: 3,
              })}
            />

            <AxisBottom
              top={innerH}
              scale={xScale}
              tickValues={[-6, 0, 6]}
              hideAxisLine
              hideTicks
              tickFormat={(v) => {
                const n = Number(v);
                if (n === 0) return `Spot $${spot.toFixed(0)}`;
                return n > 0 ? `+${n}%` : `${n}%`;
              }}
              tickLabelProps={() => ({
                fill: "rgba(248, 250, 253, 0.52)",
                fontSize: 10,
                fontFamily: MONO_STACK,
                textAnchor: "middle",
                dy: 2,
              })}
            />

            <rect
              x={0}
              y={0}
              width={innerW}
              height={innerH}
              fill="transparent"
              style={{ cursor: "crosshair" }}
              onMouseMove={(e) =>
                scrubAtClientX(
                  e.clientX,
                  e.currentTarget.getBoundingClientRect(),
                )
              }
              onMouseLeave={() => setHoverMovePct(null)}
              onTouchMove={(e) => {
                const t = e.touches[0];
                if (t) {
                  scrubAtClientX(
                    t.clientX,
                    e.currentTarget.getBoundingClientRect(),
                  );
                }
              }}
            />
          </Group>
        </svg>
      </div>

      <button
        type="button"
        className="btn-solid full-width"
        onClick={onLaunchBuilder}
      >
        Size this {side === "floor" ? "Floor" : "Ceiling"} in Hedge Builder →
      </button>
    </div>
  );
}

interface DecayCurveDatum {
  minute: number;
  activeDepthPct: number;
  shieldedPct: number;
}

/**
 * Paradigm Dynamic pm-AMM Liquidity Scaling & LP Shield Visual:
 * Soft green shielded wash, soft rose final-12m pickoff wash, 1.75px curve,
 * 3 clean axis ticks, glowing dot, and floating hover/touch tooltip.
 */
export function PmAmmDecayChart({
  activeDecayRatio,
}: {
  activeDecayRatio: number | null;
}) {
  const liveMinute =
    activeDecayRatio !== null
      ? Math.round((1 - Math.max(0, Math.min(1, activeDecayRatio))) * 60)
      : null;

  const [minute, setMinute] = useState<number>(liveMinute ?? 44);

  const { ref, width } = useContainerWidth(480);
  const height = 210;
  const margin = { top: 22, right: 20, bottom: 28, left: 44 };
  const innerW = Math.max(80, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const series = useMemo(() => {
    const pts: DecayCurveDatum[] = [];
    for (let m = 0; m <= 60; m += 0.5) {
      const rem = Math.max(0, 1 - m / 60);
      const activeDepthPct = Math.sqrt(rem) * 100;
      pts.push({
        minute: m,
        activeDepthPct,
        shieldedPct: 100 - activeDepthPct,
      });
    }
    return pts;
  }, []);

  const clampedMin = Math.max(0, Math.min(60, minute));
  const activePct = Math.sqrt(Math.max(0, 1 - clampedMin / 60)) * 100;
  const shieldedPct = 100 - activePct;

  const xScale = useMemo(
    () => scaleLinear<number>({ domain: [0, 60], range: [0, innerW] }),
    [innerW],
  );
  const yScale = useMemo(
    () =>
      scaleLinear<number>({
        domain: [0, 105],
        range: [innerH, 0],
        clamp: true,
      }),
    [innerH],
  );

  function scrubAtClientX(clientX: number, rect: DOMRect) {
    const localX = Math.max(0, Math.min(innerW, clientX - rect.left));
    const m = Math.round(xScale.invert(localX));
    setMinute(Math.max(0, Math.min(60, m)));
  }

  const curX = xScale(clampedMin);
  const pickoffStartX = xScale(48);
  const tooltipLeftPct = ((margin.left + curX) / width) * 100;
  const alignRight = tooltipLeftPct > 60;

  return (
    <div className="decay-chart-card">
      <div className="instrument-head">
        <span className="card-kicker">
          Active liquidity scaling <code className="mono">sqrt(1 - t/T)</code>
        </span>
        <div className="inline-legend">
          <span className="legend-item">
            <i className="swatch-dot periwinkle" /> Active L(t)
          </span>
          <span className="legend-item">
            <i className="swatch-dot mint" /> Shielded LP
          </span>
        </div>
      </div>

      <div ref={ref} className="visx-chart-frame chart-mount">
        <div
          className={
            alignRight ? "chart-tooltip align-right mono" : "chart-tooltip mono"
          }
          style={{ left: `${Math.max(8, Math.min(92, tooltipLeftPct))}%` }}
        >
          <span className="tt-price">Min {clampedMin} / 60</span>
          <div className="tt-vals">
            <span className="signal-periwinkle">
              {activePct.toFixed(0)}% active
            </span>
            <span className="muted-cell">·</span>
            <span className="signal-green">
              {shieldedPct.toFixed(0)}% shielded
            </span>
          </div>
        </div>

        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          style={{ display: "block", maxWidth: "100%", touchAction: "none" }}
        >
          <defs>
            <LinearGradient
              id="pmActiveFade"
              from="#b7c3f3"
              to="#b7c3f3"
              fromOpacity={0.28}
              toOpacity={0.02}
            />
            <LinearGradient
              id="pmShieldWash"
              from="#5eead4"
              to="#5eead4"
              fromOpacity={0.14}
              toOpacity={0.03}
            />
            <LinearGradient
              id="pickoffWash"
              from="#cf1259"
              to="#cf1259"
              fromOpacity={0.2}
              toOpacity={0.04}
            />
            <filter
              id="decayDotGlow"
              x="-100%"
              y="-100%"
              width="300%"
              height="300%"
            >
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          <Group left={margin.left} top={margin.top}>
            {/* Late-Epoch Toxic Pickoff Wash for Static AMMs */}
            <rect
              x={pickoffStartX}
              y={yScale(100)}
              width={Math.max(0, innerW - pickoffStartX)}
              height={innerH - yScale(100)}
              fill="url(#pickoffWash)"
            />

            {/* Soft Green Shielded LP Wash */}
            <Area<DecayCurveDatum>
              data={series}
              x={(d) => xScale(d.minute)}
              y0={(d) => yScale(d.activeDepthPct)}
              y1={() => yScale(100)}
              curve={curveMonotoneX}
              fill="url(#pmShieldWash)"
            />

            {/* Gradient Area Fill under Active Depth L(t) */}
            <AreaClosed<DecayCurveDatum>
              data={series}
              x={(d) => xScale(d.minute)}
              y={(d) => yScale(d.activeDepthPct)}
              yScale={yScale}
              curve={curveMonotoneX}
              fill="url(#pmActiveFade)"
            />

            {/* Static AMM 100% Risk Line */}
            <Line
              from={{ x: 0, y: yScale(100) }}
              to={{ x: innerW, y: yScale(100) }}
              stroke="rgba(255, 122, 162, 0.65)"
              strokeWidth={1.4}
              strokeDasharray="4 4"
            />

            {/* Dynamic pm-AMM sqrt(1 - t/T) Curve */}
            <LinePath<DecayCurveDatum>
              data={series}
              x={(d) => xScale(d.minute)}
              y={(d) => yScale(d.activeDepthPct)}
              curve={curveMonotoneX}
              stroke="#b7c3f3"
              strokeWidth={1.75}
            />

            <text
              x={innerW - 6}
              y={innerH - 8}
              textAnchor="end"
              className="svg-label petal"
            >
              Static AMM pickoff zone
            </text>

            {/* Crosshair + Glowing Dot */}
            <Line
              from={{ x: curX, y: yScale(100) }}
              to={{ x: curX, y: innerH }}
              stroke="rgba(248, 250, 253, 0.28)"
              strokeWidth={1}
            />
            <circle cx={curX} cy={yScale(100)} r={3} fill="#ff7aa2" />
            <circle
              cx={curX}
              cy={yScale(activePct)}
              r={4.5}
              fill="#b7c3f3"
              filter="url(#decayDotGlow)"
            />

            <AxisLeft
              scale={yScale}
              tickValues={[0, 50, 100]}
              hideAxisLine
              hideTicks
              tickFormat={(v) => `${v}%`}
              tickLabelProps={() => ({
                fill: "rgba(248, 250, 253, 0.52)",
                fontSize: 10,
                fontFamily: MONO_STACK,
                textAnchor: "end",
                dx: -6,
                dy: 3,
              })}
            />

            <AxisBottom
              top={innerH}
              scale={xScale}
              tickValues={width < 420 ? [0, 30, 60] : [0, 20, 40, 60]}
              hideAxisLine
              hideTicks
              tickFormat={(v) => `${v}m`}
              tickLabelProps={() => ({
                fill: "rgba(248, 250, 253, 0.52)",
                fontSize: 10,
                fontFamily: MONO_STACK,
                textAnchor: "middle",
                dy: 2,
              })}
            />

            <rect
              x={0}
              y={0}
              width={innerW}
              height={innerH}
              fill="transparent"
              style={{ cursor: "crosshair" }}
              onMouseMove={(e) =>
                scrubAtClientX(
                  e.clientX,
                  e.currentTarget.getBoundingClientRect(),
                )
              }
              onTouchMove={(e) => {
                const t = e.touches[0];
                if (t) {
                  scrubAtClientX(
                    t.clientX,
                    e.currentTarget.getBoundingClientRect(),
                  );
                }
              }}
            />
          </Group>
        </svg>
      </div>

      <div className="instrument-readout two-col">
        <div className="readout-pill">
          <span className="pill-label">Active pool depth</span>
          <strong className="mono signal-periwinkle">
            {activePct.toFixed(0)}% quoting
          </strong>
        </div>
        <div className="readout-pill highlight-mint">
          <span className="pill-label">Shielded LP share</span>
          <strong className="mono signal-green">
            {shieldedPct.toFixed(0)}% off-risk (+ fees)
          </strong>
        </div>
      </div>
    </div>
  );
}

interface BuilderCurvePoint {
  price: number;
  unhedged: number;
  hedged: number;
}

/**
 * Level 3 Progressive Disclosure (Hedge Builder Expanded Decision View):
 * Shows exact strike, breakeven price, liquidation threshold, upfront premium,
 * and interactive dollar P&L curve for a $100 reference margin position.
 */
export function BuilderPayoffChart({
  perpSide,
  entryPrice,
  leverage,
  budgetUsdc,
  strikeUsd,
  payoutUsdc,
  liqPrice,
  breakevenPrice,
}: {
  perpSide: "long" | "short";
  entryPrice: number;
  leverage: number;
  budgetUsdc: number;
  strikeUsd: number;
  payoutUsdc: number;
  liqPrice: number;
  breakevenPrice: number;
}) {
  const { ref, width } = useContainerWidth(640);
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);

  const height = 190;
  const margin = { top: 20, right: 20, bottom: 28, left: 48 };
  const innerW = Math.max(80, width - margin.left - margin.right);
  const innerH = height - margin.top - margin.bottom;

  const refMargin = 100;
  const minP = entryPrice * 0.88;
  const maxP = entryPrice * 1.12;

  const evalPoint = useMemo(() => {
    return (price: number): BuilderCurvePoint => {
      const move = (price - entryPrice) / Math.max(1, entryPrice);
      const rawPerp =
        perpSide === "long"
          ? refMargin * leverage * move
          : refMargin * leverage * -move;
      const unhedged = Math.max(-refMargin, rawPerp);
      const itm = perpSide === "long" ? price <= strikeUsd : price >= strikeUsd;
      const hedgeNet = itm ? payoutUsdc - budgetUsdc : -budgetUsdc;
      return { price, unhedged, hedged: unhedged + hedgeNet };
    };
  }, [entryPrice, leverage, perpSide, strikeUsd, payoutUsdc, budgetUsdc]);

  const series = useMemo(() => {
    const pts: BuilderCurvePoint[] = [];
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const p = minP + ((maxP - minP) * i) / steps;
      pts.push(evalPoint(p));
    }
    return pts;
  }, [minP, maxP, evalPoint]);

  const activePrice =
    hoverPrice ??
    (perpSide === "long" ? entryPrice * 0.94 : entryPrice * 1.06);
  const snap = evalPoint(activePrice);

  const xScale = useMemo(
    () => scaleLinear<number>({ domain: [minP, maxP], range: [0, innerW] }),
    [minP, maxP, innerW],
  );
  const yScale = useMemo(
    () =>
      scaleLinear<number>({
        domain: [-115, 130],
        range: [innerH, 0],
        clamp: true,
      }),
    [innerH],
  );

  const curX = xScale(snap.price);
  const strikeX = xScale(Math.max(minP, Math.min(maxP, strikeUsd)));
  const liqX = xScale(Math.max(minP, Math.min(maxP, liqPrice)));
  const beX = xScale(Math.max(minP, Math.min(maxP, breakevenPrice)));
  const zeroY = yScale(0);
  const tooltipLeftPct = ((margin.left + curX) / width) * 100;

  function scrubAtClientX(clientX: number, rect: DOMRect) {
    const localX = Math.max(0, Math.min(innerW, clientX - rect.left));
    setHoverPrice(xScale.invert(localX));
  }

  return (
    <div ref={ref} className="visx-chart-frame chart-mount">
      <div
        className={
          tooltipLeftPct > 62
            ? "chart-tooltip align-right mono"
            : "chart-tooltip mono"
        }
        style={{ left: `${Math.max(8, Math.min(92, tooltipLeftPct))}%` }}
      >
        <span className="tt-price">SOL ${snap.price.toFixed(2)}</span>
        <div className="tt-vals">
          <span className="signal-periwinkle">
            Hedged {snap.hedged >= 0 ? "+" : ""}${snap.hedged.toFixed(0)}
          </span>
          <span className="muted-cell">·</span>
          <span className="signal-vermilion">
            Unhedged {snap.unhedged >= 0 ? "+" : ""}${snap.unhedged.toFixed(0)}
          </span>
        </div>
      </div>

      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ display: "block", maxWidth: "100%", touchAction: "none" }}
      >
        <defs>
          <LinearGradient
            id="builderFade"
            from="#b7c3f3"
            to="#b7c3f3"
            fromOpacity={0.26}
            toOpacity={0}
          />
        </defs>
        <Group left={margin.left} top={margin.top}>
          <Line
            from={{ x: 0, y: zeroY }}
            to={{ x: innerW, y: zeroY }}
            stroke="rgba(255, 255, 255, 0.12)"
            strokeWidth={1}
          />

          {/* Liquidation Level */}
          <Line
            from={{ x: liqX, y: 0 }}
            to={{ x: liqX, y: innerH }}
            stroke="rgba(255, 122, 162, 0.45)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />

          {/* Strike Level */}
          <Line
            from={{ x: strikeX, y: 0 }}
            to={{ x: strikeX, y: innerH }}
            stroke="rgba(94, 234, 212, 0.45)"
            strokeWidth={1}
            strokeDasharray="3 3"
          />

          {/* Breakeven Level */}
          <Line
            from={{ x: beX, y: 0 }}
            to={{ x: beX, y: innerH }}
            stroke="rgba(183, 195, 243, 0.35)"
            strokeWidth={1}
            strokeDasharray="2 3"
          />

          <AreaClosed<BuilderCurvePoint>
            data={series}
            x={(d) => xScale(d.price)}
            y={(d) => yScale(d.hedged)}
            yScale={yScale}
            curve={curveLinear}
            fill="url(#builderFade)"
          />

          <LinePath<BuilderCurvePoint>
            data={series}
            x={(d) => xScale(d.price)}
            y={(d) => yScale(d.unhedged)}
            curve={curveLinear}
            stroke="rgba(255, 122, 162, 0.78)"
            strokeWidth={1.5}
            strokeDasharray="4 4"
          />

          <LinePath<BuilderCurvePoint>
            data={series}
            x={(d) => xScale(d.price)}
            y={(d) => yScale(d.hedged)}
            curve={curveLinear}
            stroke="#b7c3f3"
            strokeWidth={1.75}
          />

          <Line
            from={{ x: curX, y: 0 }}
            to={{ x: curX, y: innerH }}
            stroke="rgba(248, 250, 253, 0.28)"
            strokeWidth={1}
          />
          <circle cx={curX} cy={yScale(snap.hedged)} r={4.5} fill="#b7c3f3" />

          <AxisLeft
            scale={yScale}
            tickValues={[-100, 0, 100]}
            hideAxisLine
            hideTicks
            tickFormat={(v) => {
              const n = Number(v);
              return n > 0 ? `+$${n}` : n < 0 ? `-$${Math.abs(n)}` : "$0";
            }}
            tickLabelProps={() => ({
              fill: "rgba(248, 250, 253, 0.52)",
              fontSize: 10,
              fontFamily: MONO_STACK,
              textAnchor: "end",
              dx: -6,
              dy: 3,
            })}
          />

          <AxisBottom
            top={innerH}
            scale={xScale}
            tickValues={[minP, entryPrice, maxP]}
            hideAxisLine
            hideTicks
            tickFormat={(v) => `$${Number(v).toFixed(1)}`}
            tickLabelProps={() => ({
              fill: "rgba(248, 250, 253, 0.52)",
              fontSize: 10,
              fontFamily: MONO_STACK,
              textAnchor: "middle",
              dy: 2,
            })}
          />

          <rect
            x={0}
            y={0}
            width={innerW}
            height={innerH}
            fill="transparent"
            style={{ cursor: "crosshair" }}
            onMouseMove={(e) =>
              scrubAtClientX(
                e.clientX,
                e.currentTarget.getBoundingClientRect(),
              )
            }
            onMouseLeave={() => setHoverPrice(null)}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (t) {
                scrubAtClientX(
                  t.clientX,
                  e.currentTarget.getBoundingClientRect(),
                );
              }
            }}
          />
        </Group>
      </svg>
    </div>
  );
}
