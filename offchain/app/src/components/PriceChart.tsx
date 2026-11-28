import {
  ColorType,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef } from "react";

export type PricePoint = { time: number; price: number };
/** A horizontal line. Quiet ones (the user's existing orders) are dotted and unlabelled, so many don't crowd the axis. */
export type PriceMarker = { price: number; label: string; kind: "sell" | "buy"; quiet?: boolean };

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Six significant digits: 2 decimals at 3,000, 9 at 0.0003. */
function precisionFor(price: number): number {
  if (!(price > 0)) return 2;
  return Math.min(12, Math.max(0, 5 - Math.floor(Math.log10(price))));
}

const pad = (n: number) => String(n).padStart(2, "0");
function localTime(time: Time): string {
  const d = new Date((time as number) * 1000);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The price over time, with optional horizontal lines (the user's order levels). */
export function PriceChart({ points, markers = [] }: { points: PricePoint[]; markers?: PriceMarker[] }) {
  const container = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi>(null);
  const series = useRef<ISeriesApi<"Line">>(null);
  const lines = useRef<IPriceLine[]>([]);

  useEffect(() => {
    if (!container.current) return;
    const c = createChart(container.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, attributionLogo: false },
      grid: { vertLines: { visible: false } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: localTime },
      localization: { timeFormatter: (t: Time) => new Date((t as number) * 1000).toLocaleString() },
      crosshair: { horzLine: { labelVisible: true } },
      handleScroll: false,
      handleScale: false,
    });
    chart.current = c;
    series.current = c.addSeries(LineSeries, { lineWidth: 2, lineType: 1, priceLineVisible: false });

    const theme = () => {
      c.applyOptions({
        layout: { textColor: cssVar("--muted") },
        grid: { horzLines: { color: cssVar("--line") } },
      });
      series.current?.applyOptions({ color: cssVar("--accent") });
    };
    theme();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", theme);
    return () => {
      media.removeEventListener("change", theme);
      c.remove();
      chart.current = null;
      series.current = null;
      lines.current = [];
    };
  }, []);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    // One point per second (a block), the last price in it.
    const bySecond = new Map<number, number>();
    for (const p of points) bySecond.set(Math.floor(p.time), p.price);
    const data = [...bySecond.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, value]) => ({ time: time as UTCTimestamp, value }));
    const last = data.at(-1)?.value;
    if (last !== undefined) {
      const precision = precisionFor(last);
      s.applyOptions({ priceFormat: { type: "price", precision, minMove: 10 ** -precision } });
    }
    s.setData(data);
    chart.current?.timeScale().fitContent();
  }, [points]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    for (const line of lines.current) s.removePriceLine(line);
    lines.current = markers.map((m) =>
      s.createPriceLine({
        price: m.price,
        title: m.quiet ? "" : m.label,
        color: cssVar(m.kind === "sell" ? "--sell" : "--buy"),
        lineWidth: m.quiet ? 1 : 2,
        lineStyle: m.quiet ? LineStyle.SparseDotted : LineStyle.Dashed,
        axisLabelVisible: !m.quiet,
      }),
    );
  }, [markers]);

  return <div ref={container} className="h-72 w-full" />;
}
