"use client";

import * as React from "react";
import { motion } from "framer-motion";
import { LanguageRadialCard } from "@/components/language-radial-card";
import {
  RaceBarChart,
  type RaceBarFrame,
  type RaceBarGroup,
  type RaceBarItem,
} from "@/components/race-bar-chart";

type Point = { label: string; value: number };

export type AnalyticsBentoProps = React.JSX.IntrinsicElements["div"] & {
  currency?: string;
  revenue: {
    label: string;
    value: number;
    delta: string;
    note?: React.ReactNode;
    caption?: string;
    series: Point[];
  };
  outreach: {
    label: string;
    value: number;
    delta: string;
    note?: React.ReactNode;
    whatsappCount: number;
    voiceCount: number;
  };
  categories: {
    title: string;
    groups: { id: string; name: string; color: string; ink?: "dark" | "light" }[];
    periods: { label: string; total: number; delta: string; compare: string }[];
    items: { name: string; group: string; values: number[] }[];
  };
  brandsRace: {
    title: string;
    items: RaceBarItem[];
    frames: RaceBarFrame[];
    groups?: RaceBarGroup[];
    highlight?: string;
    formatValue?: (v: number) => string;
  };
  languages: {
    title: string;
    items: { label: string; count: number; pct: number }[];
  };
  seasonality: {
    title: string;
    axis?: string[];
    years: {
      label: string;
      values: number[];
      stats: { label: string; value: number; delta: string; note: string }[];
    }[];
  };
  colors?: { revenue?: [string, string]; radar?: string };
  fontFamily?: string;
  monoFamily?: string;
};

const fmt = (n: number) => Math.round(n).toLocaleString("en-IN");
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

function useReducedMotion() {
  const [r, setR] = React.useState(false);
  React.useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(m.matches);
    const on = () => setR(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return r;
}

function useSize() {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [size, setSize] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      const h = Math.round(e.contentRect.height);
      setSize((p) => (p.w === w && p.h === h ? p : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

function smooth(P: [number, number][]) {
  const n = P.length;
  if (n < 2) return "";
  const g = (i: number) => P[Math.max(0, Math.min(n - 1, i))];
  let d = `M${P[0][0]},${P[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = g(i - 1);
    const p1 = g(i);
    const p2 = g(i + 1);
    const p3 = g(i + 2);
    const k = 0.24; // richer organic curve tension
    d += `C${p1[0] + (p2[0] - p0[0]) * k},${p1[1] + (p2[1] - p0[1]) * k} ${p2[0] - (p3[0] - p1[0]) * k},${p2[1] - (p3[1] - p1[1]) * k} ${p2[0]},${p2[1]}`;
  }
  return d;
}

function CountUp({ value, prefix = "", duration = 1100 }: { value: number; prefix?: string; duration?: number }) {
  const ref = React.useRef<HTMLSpanElement | null>(null);
  const from = React.useRef(0);
  const reduce = useReducedMotion();
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (reduce) {
      el.textContent = prefix + fmt(value);
      from.current = value;
      return;
    }
    const a = from.current;
    const t0 = performance.now();
    let raf = 0;
    const f = (now: number) => {
      const t = Math.min(1, (now - t0) / duration);
      const v = a + (value - a) * ease(t);
      el.textContent = prefix + fmt(v);
      from.current = v;
      if (t < 1) raf = requestAnimationFrame(f);
    };
    raf = requestAnimationFrame(f);
    return () => cancelAnimationFrame(raf);
  }, [value, prefix, duration, reduce]);
  return <span ref={ref}>{prefix}0</span>;
}

type Tip = { title: string; rows: { label: string; value: string; color?: string }[] };
type TipApi = { show: (x: number, y: number, t: Tip) => void; hide: () => void };
type TipRef = { current: TipApi | null };

function Tooltip({ mono, api }: { mono: string; api: TipRef }) {
  const [tip, setTip] = React.useState<(Tip & { x: number; y: number }) | null>(null);
  const [pos, setPos] = React.useState({ l: 0, t: 0 });
  const box = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    api.current = { show: (x, y, t) => setTip({ ...t, x, y }), hide: () => setTip(null) };
    return () => { api.current = null; };
  }, [api]);
  React.useLayoutEffect(() => {
    if (!tip || !box.current) return;
    const r = box.current.getBoundingClientRect();
    let l = tip.x + 14;
    let t = tip.y - r.height - 12;
    if (l + r.width > window.innerWidth - 8) l = tip.x - r.width - 14;
    if (t < 8) t = tip.y + 16;
    setPos({ l, t });
  }, [tip]);
  return (
    <div
      ref={box}
      role="tooltip"
      className={`pointer-events-none fixed z-50 whitespace-nowrap rounded-xl border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-md transition-opacity duration-150 ${tip ? "opacity-100" : "opacity-0"}`}
      style={{ left: pos.l, top: pos.t }}
    >
      {tip && (
        <>
          <div className="mb-1 text-muted-foreground">{tip.title}</div>
          {tip.rows.map((r) => (
            <div key={r.label} className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                {r.color && <i className="inline-block size-2 rounded-[2px]" style={{ background: r.color }} />}
                {r.label}
              </span>
              <b className="font-medium" style={{ fontFamily: mono, fontVariantNumeric: "tabular-nums" }}>{r.value}</b>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 12 12" className="size-[11px]" aria-hidden="true">
    <path d="M6 10.5V1.5M2 5.5l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const Delta = ({ children, className = "" }: { children: React.ReactNode; className?: string }) => (
  <span className={`inline-flex items-center gap-[3px] font-semibold tracking-[-0.02em] text-emerald-600 dark:text-emerald-400 ${className}`}>
    <Arrow />
    {children}
  </span>
);

function BentoCard({
  index,
  className = "",
  children,
  label,
}: {
  index: number;
  className?: string;
  children: React.ReactNode;
  label?: string;
}) {
  return (
    <motion.section
      aria-label={label}
      initial={{ opacity: 0, y: 16, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{
        duration: 0.52,
        delay: index * 0.06,
        ease: [0.22, 1, 0.36, 1],
      }}
      className={`cursor-target glass-card relative min-w-0 overflow-hidden rounded-[24px] p-5 text-card-foreground ${className}`}
    >
      {children}
    </motion.section>
  );
}

function Segmented({ items, value, onChange, label }: { items: string[]; value: number; onChange: (i: number) => void; label: string }) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const [thumb, setThumb] = React.useState({ x: 0, w: 0 });
  React.useLayoutEffect(() => {
    const b = refs.current[value];
    if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth });
  }, [value, items]);
  return (
    <div role="tablist" aria-label={label} className="relative inline-grid h-[30px] auto-cols-fr grid-flow-col rounded-[10px] bg-muted p-[2px]">
      <div
        className="absolute bottom-[2px] top-[2px] rounded-[8px] bg-background shadow-sm ring-1 ring-border transition-[transform,width] duration-300 [transition-timing-function:cubic-bezier(.2,.9,.25,1)]"
        style={{ width: thumb.w, transform: `translateX(${thumb.x - 2}px)`, left: 2 }}
      />
      {items.map((it, i) => (
        <button
          key={it}
          ref={(el) => { refs.current[i] = el; }}
          role="tab"
          type="button"
          aria-selected={i === value}
          onClick={() => onChange(i)}
          className={`relative z-10 cursor-pointer rounded-[8px] px-3 text-xs font-medium tracking-[-0.01em] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring ${i === value ? "text-foreground" : "text-muted-foreground"}`}
        >
          {it}
        </button>
      ))}
    </div>
  );
}

function RevenueChart({ series, caption, prefix, colors, mono, tip }: { series: Point[]; caption?: string; prefix: string; colors: [string, string]; mono: string; tip: TipRef }) {
  const [ref, { w: W, h: H }] = useSize();
  const reduce = useReducedMotion();
  const [drawn, setDrawn] = React.useState(false);
  const [hover, setHover] = React.useState<number | null>(null);
  const id = React.useId().replace(/:/g, "");
  React.useEffect(() => {
    if (!W) return;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return () => cancelAnimationFrame(r);
  }, [W]);

  const vals = series.map((s) => s.value);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const raw = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  const mn = lo - span * 0.25;
  const mx = hi + span * 0.14;
  const top = 28;
  const bot = 16;
  const Y = (v: number) => top + (1 - (v - mn) / (mx - mn)) * (H - top - bot);
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(v);
  const P = vals.map((v, i) => [14 + (i / Math.max(1, vals.length - 1)) * (W - 64), Y(v)] as [number, number]);
  const d = W ? smooth(P) : "";
  const last = P[P.length - 1] ?? [0, 0];
  const compact = (v: number) => (v >= 1000 ? (v / 1000).toFixed(step < 1000 ? 1 : 0) + "K" : String(Math.round(v)));

  const move = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGRectElement).ownerSVGElement!.getBoundingClientRect();
    const i = Math.max(0, Math.min(vals.length - 1, Math.round(((e.clientX - r.left - 14) / Math.max(1, W - 64)) * (vals.length - 1))));
    setHover(i);
    tip.current?.show(r.left + P[i][0], r.top + P[i][1], { title: series[i].label, rows: [{ label: "Saved", value: prefix + fmt(vals[i]), color: colors[1] }] });
  };

  return (
    <div ref={ref} className="relative min-h-[126px] flex-1 overflow-hidden rounded-[16px] border border-border/60 bg-background/35">
      {caption && <div className="pointer-events-none absolute left-3 top-2 text-[11px] tracking-[-0.01em] text-muted-foreground">{caption}</div>}
      {W > 0 && P.length > 1 && (
        <svg width={W} height={H} className="block" role="img" aria-label={caption ?? "Freight saved"}>
          <defs>
            <linearGradient id={`${id}l`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" style={{ stopColor: colors[0] }} />
              <stop offset="1" style={{ stopColor: colors[1] }} />
            </linearGradient>
            <linearGradient id={`${id}a`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" style={{ stopColor: colors[1], stopOpacity: 0.25 }} />
              <stop offset="1" style={{ stopColor: colors[1], stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={0} x2={W} y1={Y(v)} y2={Y(v)} className="stroke-border/60" strokeWidth={1} />
              <text x={W - 10} y={Y(v) - 4} textAnchor="end" fontSize={10} className="fill-muted-foreground" style={{ fontFamily: mono }}>{compact(v)}</text>
            </g>
          ))}
          <path d={`${d}L${last[0]},${H}L${P[0][0]},${H}Z`} fill={`url(#${id}a)`} />
          <path
            d={d}
            pathLength={1}
            fill="none"
            stroke={`url(#${id}l)`}
            strokeWidth={2.75}
            strokeLinecap="round"
            style={{ strokeDasharray: 1, strokeDashoffset: drawn || reduce ? 0 : 1, transition: reduce ? "none" : "stroke-dashoffset 1.35s cubic-bezier(.22,1,.36,1) .15s" }}
          />
          <circle cx={last[0]} cy={last[1]} r={5} style={{ fill: colors[1] }} className="stroke-card" strokeWidth={2} />
          {hover !== null && (
            <>
              <line x1={P[hover][0]} x2={P[hover][0]} y1={0} y2={H} className="stroke-muted-foreground/50" strokeWidth={1} />
              <circle cx={P[hover][0]} cy={P[hover][1]} r={5} style={{ fill: colors[1] }} className="stroke-card" strokeWidth={2} />
            </>
          )}
          <rect width={W} height={H} fill="transparent" onPointerMove={move} onPointerLeave={() => { setHover(null); tip.current?.hide(); }} />
        </svg>
      )}
    </div>
  );
}

type Rect = { name: string; group: string; v: number; x: number; y: number; w: number; h: number };
function squarify(items: { name: string; group: string; v: number }[], x: number, y: number, w: number, h: number): Rect[] {
  const total = items.reduce((a, b) => a + b.v, 0) || 1;
  const scale = (w * h) / total;
  const out: Rect[] = [];
  let rest = items.map((i) => ({ ...i, a: i.v * scale }));
  const worst = (row: typeof rest, len: number) => {
    const s = row.reduce((a, b) => a + b.a, 0);
    const mx = Math.max(...row.map((r) => r.a));
    const mn = Math.min(...row.map((r) => r.a));
    return Math.max((len * len * mx) / (s * s), (s * s) / (len * len * mn));
  };
  while (rest.length) {
    const len = Math.min(w, h);
    const row = [rest[0]];
    let i = 1;
    while (i < rest.length && worst([...row, rest[i]], len) <= worst(row, len)) row.push(rest[i++]);
    rest = rest.slice(i);
    const s = row.reduce((a, b) => a + b.a, 0);
    if (w >= h) {
      const cw = s / h;
      let cy = y;
      for (const r of row) { const rh = r.a / cw; out.push({ ...r, x, y: cy, w: cw, h: rh }); cy += rh; }
      x += cw;
      w -= cw;
    } else {
      const rh = s / w;
      let cx = x;
      for (const r of row) { const rw = r.a / rh; out.push({ ...r, x: cx, y, w: rw, h: rh }); cx += rw; }
      y += rh;
      h -= rh;
    }
  }
  return out;
}

const TileIcon = () => (
  <svg viewBox="0 0 14 14" className="size-3.5 shrink-0" aria-hidden="true">
    <rect x="1" y="1" width="12" height="12" rx="4" fill="currentColor" opacity=".9" />
    <path d="M7 3.6l1 2.4 2.4 1-2.4 1L7 10.4 6 8 3.6 7 6 6z" fill="var(--tile-bg)" />
  </svg>
);

function Treemap({ data, period, mono, tip }: { data: AnalyticsBentoProps["categories"]; period: number; mono: string; tip: TipRef }) {
  const [ref, { w: W, h: H }] = useSize();
  const [placed, setPlaced] = React.useState(false);
  React.useEffect(() => {
    if (W) {
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setPlaced(true)));
      return () => cancelAnimationFrame(r);
    }
  }, [W]);
  const G = 6;
  const items = data.items.map((i) => ({ name: i.name, group: i.group, v: i.values[period] ?? 0 })).sort((a, b) => b.v - a.v);
  const total = items.reduce((a, b) => a + b.v, 0) || 1;
  const rects = W ? squarify(items, 0, 0, W + G, H + G) : [];
  return (
    <div ref={ref} className="relative mt-2 h-[265px] sm:h-[290px]" role="img" aria-label={`${data.title}, ${data.periods[period]?.label}`}>
      {rects.map((r) => {
        const g = data.groups.find((x) => x.id === r.group) ?? data.groups[0];
        const w = r.w - G;
        const h = r.h - G;
        const share = ((r.v / total) * 100).toFixed(1).replace(/\.?0+$/, "") + "%";
        const chars = fmt(r.v).length;
        let fs = Math.min(28, (w - 24 - 52) / (chars * 0.62));
        let showPct = true;
        if (fs < 16) { showPct = false; fs = Math.min(28, (w - 24) / (chars * 0.62)); }
        const tiny = fs < 11 || h < 48 || w < 54;
        const showName = h >= 68 && w >= 88;
        const ink = g.ink === "light" ? "text-white" : g.ink === "dark" ? "text-neutral-950" : "text-foreground";
        return (
          <div
            key={r.name}
            className={`absolute flex flex-col justify-between overflow-hidden rounded-[14px] p-3 transition-[left,top,width,height,filter,transform] duration-700 [transition-timing-function:cubic-bezier(.2,.9,.25,1)] hover:brightness-[1.08] motion-reduce:transition-none ${ink}`}
            style={{
              left: placed ? r.x : W / 2,
              top: placed ? r.y : H / 2,
              width: placed ? w : 0,
              height: placed ? h : 0,
              background: g.color,
              ["--tile-bg" as string]: g.color,
            }}
            onPointerMove={(e) =>
              tip.current?.show(e.clientX, e.clientY, {
                title: `${data.periods[period]?.label} · ${g.name}`,
                rows: [{ label: r.name, value: fmt(r.v), color: g.color }, { label: "Share", value: share }],
              })
            }
            onPointerLeave={() => tip.current?.hide()}
          >
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.04em]">
              <TileIcon />
              {showName && <span className="truncate">{r.name}</span>}
            </div>
            {!tiny && (
              <div className="flex items-end justify-between gap-1.5">
                <span className="font-medium leading-[.9] tracking-[-0.04em]" style={{ fontFamily: mono, fontSize: fs, fontVariantNumeric: "tabular-nums" }}>
                  <CountUp value={r.v} duration={900} />
                </span>
                {showPct && (
                  <span className="rounded-md bg-black/75 px-[5px] py-[3px] text-[10px] font-medium tracking-[-0.02em] text-white" style={{ fontFamily: mono }}>{share}</span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Radar({ values, axis, year, color, prefix, mono, tip }: { values: number[]; axis: string[]; year: string; color: string; prefix: string; mono: string; tip: TipRef }) {
  const [ref, { w }] = useSize();
  const reduce = useReducedMotion();
  const line = React.useRef<SVGPathElement | null>(null);
  const cur = React.useRef<number[] | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  const N = values.length;
  const S = Math.min(w, 285);
  const R = S / 2 - 28;
  const C = S / 2;
  const ang = (i: number) => -Math.PI / 2 + (i / N) * Math.PI * 2;

  const norm = (v: number[]) => {
    const lo = Math.min(...v);
    const hi = Math.max(...v);
    return v.map((x) => 0.4 + ((x - lo) / (hi - lo || 1)) * 0.6);
  };
  const fit = (v: number[]) => {
    const K = Math.min(5, Math.floor(N / 2));
    const co: [number, number][] = [];
    for (let k = 0; k <= K; k++) {
      let a = 0;
      let b = 0;
      v.forEach((x, i) => {
        const th = (i / N) * Math.PI * 2;
        a += x * Math.cos(k * th);
        b += x * Math.sin(k * th);
      });
      co.push([(a * (k ? 2 : 1)) / N, (b * (k ? 2 : 1)) / N]);
    }
    return (th: number) => co.reduce((r, [a, b], k) => r + a * Math.cos(k * th) + b * Math.sin(k * th), 0);
  };
  const at = (f: (t: number) => number, th: number): [number, number] => {
    const v = Math.max(0.05, f(th));
    const a = -Math.PI / 2 + th;
    return [C + Math.cos(a) * (R * 0.2 + v * R * 0.8), C + Math.sin(a) * (R * 0.2 + v * R * 0.8)];
  };
  const shape = (v: number[]) => {
    const f = fit(norm(v));
    let d = "";
    for (let j = 0; j <= 180; j++) {
      const p = at(f, (j / 180) * Math.PI * 2);
      d += (j ? "L" : "M") + p[0].toFixed(2) + "," + p[1].toFixed(2);
    }
    return d + "Z";
  };
  const point = (v: number[], i: number) => at(fit(norm(v)), (i / N) * Math.PI * 2);

  React.useEffect(() => {
    if (!S) return;
    const from = cur.current ?? values.map(() => 1);
    const to = values;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const t = reduce ? 1 : ease(Math.min(1, (now - t0) / 850));
      cur.current = from.map((v, i) => v + (to[i] - v) * t);
      line.current?.setAttribute("d", shape(cur.current));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, S, reduce]);

  const move = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGRectElement).ownerSVGElement!.getBoundingClientRect();
    const x = e.clientX - r.left - C;
    const y = e.clientY - r.top - C;
    if (Math.hypot(x, y) < R * 0.2) { setHover(null); tip.current?.hide(); return; }
    let a = Math.atan2(y, x) + Math.PI / 2;
    if (a < 0) a += Math.PI * 2;
    const i = Math.round((a / (Math.PI * 2)) * N) % N;
    const p = point(values, i);
    setHover(i);
    tip.current?.show(r.left + p[0], r.top + p[1], { title: `${axis[i]} ${year}`, rows: [{ label: "Saved", value: prefix + fmt(values[i]), color }] });
  };
  const hp = hover !== null ? point(values, hover) : null;

  return (
    <div ref={ref} className="mx-auto my-2 w-full max-w-[285px]" style={{ height: S || 250 }}>
      {S > 0 && (
        <svg width={S} height={S} className="mx-auto block" role="img" aria-label={`Seasonality, ${year}`}>
          {[0.33, 0.66, 1].map((k) => <circle key={k} cx={C} cy={C} r={R * k} fill="none" className="stroke-border/70" strokeWidth={1} />)}
          {axis.map((m, i) => (
            <g key={m}>
              <line x1={C + Math.cos(ang(i)) * R * 0.2} y1={C + Math.sin(ang(i)) * R * 0.2} x2={C + Math.cos(ang(i)) * R} y2={C + Math.sin(ang(i)) * R} className="stroke-border/70" strokeWidth={1} />
              <text x={C + Math.cos(ang(i)) * (R + 16)} y={C + Math.sin(ang(i)) * (R + 16)} textAnchor="middle" dominantBaseline="central" fontSize={10} className="fill-muted-foreground" style={{ fontFamily: mono }}>{m}</text>
            </g>
          ))}
          <path ref={line} fill="none" strokeWidth={2.5} strokeLinejoin="round" style={{ stroke: color }} />
          <circle cx={C} cy={C} r={R * 0.2} className="fill-background/60 stroke-border" strokeWidth={1} />
          {hp && <circle cx={hp[0]} cy={hp[1]} r={4.5} className="stroke-card" strokeWidth={2} style={{ fill: color }} />}
          <rect width={S} height={S} fill="transparent" onPointerMove={move} onPointerLeave={() => { setHover(null); tip.current?.hide(); }} />
        </svg>
      )}
    </div>
  );
}

export function AnalyticsBento({
  currency = "₹",
  revenue,
  outreach,
  categories,
  brandsRace,
  languages,
  seasonality,
  colors = {},
  fontFamily = "var(--font-sans-stack)",
  monoFamily = "var(--font-mono-stack)",
  className = "",
  style,
  ...rest
}: AnalyticsBentoProps) {
  const tip = React.useRef<TipApi | null>(null) as TipRef;
  const [period, setPeriod] = React.useState(0);
  const [year, setYear] = React.useState(0);

  const c = {
    revenue: colors.revenue ?? ["var(--ab-rev-a)", "var(--ab-rev-b)"],
    radar: colors.radar ?? "var(--ab-radar)",
  } as const;
  const mono: React.CSSProperties = { fontFamily: monoFamily, fontVariantNumeric: "tabular-nums", letterSpacing: "-0.04em" };
  const Y = seasonality.years[year];

  return (
    <div className={`ab-root w-full text-foreground ${className}`} style={{ fontFamily, ...style }} {...rest}>
      <div className="grid grid-cols-12 gap-4">
        {/* ROW 1: Freight Saved (curved line) + NDR Outreach (number only, no graph) */}
        <BentoCard index={0} className="col-span-12 flex flex-col lg:col-span-8" label={revenue.label}>
          <div className="flex flex-1 flex-col gap-5 sm:flex-row">
            <div className="shrink-0 sm:min-w-[230px]">
              <div className="text-[13px] tracking-[-0.01em] text-muted-foreground">{revenue.label}</div>
              <div className="mt-2.5 text-[36px] font-medium leading-none sm:text-[42px]" style={mono}>
                <CountUp value={revenue.value} prefix={currency} />
              </div>
              <div className="mt-2">
                <Delta className="text-xs">{revenue.delta}</Delta>
              </div>
              {revenue.note && <div className="mt-2 text-xs tracking-[-0.01em] text-muted-foreground/85">{revenue.note}</div>}
            </div>
            <RevenueChart series={revenue.series} caption={revenue.caption} prefix={currency} colors={c.revenue as [string, string]} mono={monoFamily} tip={tip} />
          </div>
        </BentoCard>

        <BentoCard index={1} className="col-span-12 flex flex-col justify-between lg:col-span-4" label={outreach.label}>
          <div>
            <div className="text-[13px] tracking-[-0.01em] text-muted-foreground">{outreach.label}</div>
            <div className="mt-2.5 flex items-baseline gap-2.5">
              <span className="text-[44px] font-semibold leading-none sm:text-[50px]" style={mono}>
                <CountUp value={outreach.value} />
              </span>
              <Delta className="text-xs">{outreach.delta}</Delta>
            </div>
            {outreach.note && <div className="mt-2 text-xs text-muted-foreground/85">{outreach.note}</div>}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <div className="glass-subtle rounded-xl px-3 py-2">
              <div className="text-[10px] text-muted-foreground">WhatsApp AI</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-foreground">
                <CountUp value={outreach.whatsappCount} />
              </div>
            </div>
            <div className="glass-subtle rounded-xl px-3 py-2">
              <div className="text-[10px] text-muted-foreground">Voice Rescue</div>
              <div className="mt-0.5 font-mono text-base font-semibold text-foreground">
                <CountUp value={outreach.voiceCount} />
              </div>
            </div>
          </div>
        </BentoCard>

        {/* ROW 2: Outcomes Treemap + Compact Rescue Seasonality Radar */}
        <BentoCard index={2} className="col-span-12 flex flex-col justify-between lg:col-span-7" label={categories.title}>
          <div className="flex flex-col items-start justify-between gap-2.5 sm:flex-row sm:items-center">
            <h2 className="m-0 font-display text-[17px] font-semibold tracking-[-0.02em]">{categories.title}</h2>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
              {categories.groups.map((g) => (
                <span key={g.id} className="inline-flex items-center gap-1.5"><i className="size-2 rounded-[2px]" style={{ background: g.color }} />{g.name}</span>
              ))}
            </div>
          </div>
          <div className="my-3.5 grid grid-cols-3 gap-2">
            {categories.periods.map((p, i) => (
              <button
                key={p.label}
                type="button"
                aria-pressed={i === period}
                onClick={() => setPeriod(i)}
                className="-m-1.5 cursor-pointer rounded-[12px] p-1.5 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <i className={`size-1.5 rounded-full transition-colors ${i === period ? "bg-emerald-500 dark:bg-emerald-400" : "bg-muted-foreground/60"}`} />
                  {p.label}
                </div>
                <div className="mt-1 text-lg font-medium leading-none sm:text-[24px]" style={mono}>
                  <CountUp value={p.total} prefix={currency} />
                  <Delta className="ml-1.5 hidden align-[3px] text-[11px] sm:inline-flex">{p.delta}</Delta>
                </div>
                <div className="mt-1 hidden text-[11px] text-muted-foreground/80 sm:block">{p.compare}</div>
              </button>
            ))}
          </div>
          <Treemap data={categories} period={period} mono={monoFamily} tip={tip} />
        </BentoCard>

        <BentoCard index={3} className="col-span-12 flex flex-col justify-between lg:col-span-5" label={seasonality.title}>
          <div className="flex flex-col items-start justify-between gap-2 sm:flex-row sm:items-center">
            <h2 className="m-0 font-display text-[17px] font-semibold tracking-[-0.02em]">{seasonality.title}</h2>
            <Segmented label="Year" items={seasonality.years.map((y) => y.label)} value={year} onChange={setYear} />
          </div>
          <Radar
            values={Y.values}
            axis={seasonality.axis ?? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]}
            year={Y.label}
            color={c.radar}
            prefix={currency}
            mono={monoFamily}
            tip={tip}
          />
          <div className="grid grid-cols-2 gap-3 border-t border-border/60 pt-3">
            {Y.stats.map((s) => (
              <div key={s.label}>
                <div className="text-[11px] text-muted-foreground">{s.label}</div>
                <div className="mt-1 text-[22px] font-medium leading-none sm:text-[26px]" style={mono}>
                  <CountUp value={s.value} prefix={currency} />
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground/80">
                  <Delta className="mr-1">{s.delta}</Delta>
                  <span style={mono}>{s.note}</span>
                </div>
              </div>
            ))}
          </div>
        </BentoCard>

        {/* ROW 3: Race Bar Chart for Top D2C Brands + Luminous Concentric Radial Card for Languages */}
        <BentoCard index={4} className="cursor-target col-span-12 lg:col-span-7" label={brandsRace.title}>
          <RaceBarChart
            label={brandsRace.title}
            items={brandsRace.items}
            frames={brandsRace.frames}
            groups={brandsRace.groups}
            highlight={brandsRace.highlight}
            formatValue={brandsRace.formatValue}
            formatTick={(v) =>
              v >= 1000 ? `${currency}${Math.round(v / 1000)}K` : `${currency}${Math.round(v)}`
            }
            bars={Math.min(6, brandsRace.items.length)}
            autoPlay
            loop
            frameDuration={3200}
          />
        </BentoCard>

        <section
          aria-label={languages.title}
          className="cursor-target glow-card-cobalt col-span-12 rounded-[26px] p-5 sm:p-6 lg:col-span-5"
        >
          <LanguageRadialCard title={languages.title} items={languages.items} />
        </section>
      </div>

      <Tooltip api={tip} mono={monoFamily} />
      <style>{`
.ab-root{--ab-radar:#12b863;--ab-rev-a:#12b863;--ab-rev-b:#12b863}
.dark .ab-root{--ab-radar:#3BF08C;--ab-rev-a:#22D3EE;--ab-rev-b:#3BF08C}
`}</style>
    </div>
  );
}

export default AnalyticsBento;
