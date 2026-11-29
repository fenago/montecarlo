import { useEffect, useRef, useState } from "react";

interface Props {
  edges: number[];
  counts: number[];
  target?: { value: number; direction: "above" | "below"; label: string };
  fmt: (v: number) => string;
  alt: string;
}

const H = 280;
const M = { l: 8, r: 8, t: 22, b: 30 };

function barPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(6, w / 2, h);
  const b = Math.min(2, h / 2);
  const x2 = x + w;
  const y2 = y + h;
  return `M${x},${y2 - b} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x2 - r},${y} Q${x2},${y} ${x2},${y + r} L${x2},${y2 - b} Q${x2},${y2} ${x2 - b},${y2} L${x + b},${y2} Q${x},${y2} ${x},${y2 - b} Z`;
}

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => setW(Math.max(280, Math.floor(el.getBoundingClientRect().width)));
    set();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function Histogram({ edges, counts, target, fmt, alt }: Props) {
  const [ref, W] = useWidth<HTMLDivElement>();
  const lo = Math.min(edges[0], target ? target.value : Infinity);
  const hi = Math.max(edges[edges.length - 1], target ? target.value : -Infinity);
  const span = hi - lo || 1;
  const innerW = W - M.l - M.r;
  const innerH = H - M.t - M.b;
  const x = (v: number) => M.l + ((v - lo) / span) * innerW;
  const maxC = Math.max(...counts, 1);
  const baseY = M.t + innerH;
  const ticks = [0, 1, 2, 3, 4].map((i) => lo + (span * i) / 4);
  return (
    <div ref={ref} className="chart__body">
      <svg className="histogram" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={alt}>
        {counts.map((c, i) => {
          if (c <= 0) return null;
          const x0 = x(edges[i]) + 1;
          const x1 = x(edges[i + 1]) - 1;
          const h = Math.max(2, (c / maxC) * innerH);
          const mid = (edges[i] + edges[i + 1]) / 2;
          const hit = target ? (target.direction === "above" ? mid > target.value : mid <= target.value) : false;
          return <path key={i} className={`hist-bar${hit ? " hist-bar--hit" : ""}`} d={barPath(x0, baseY - h, Math.max(1, x1 - x0), h)} />;
        })}
        {target && (
          <>
            <line className="target-line" x1={x(target.value)} x2={x(target.value)} y1={M.t - 6} y2={baseY} />
            <text className="target-label" x={x(target.value) + (x(target.value) > W * 0.7 ? -6 : 6)} y={M.t - 8} textAnchor={x(target.value) > W * 0.7 ? "end" : "start"}>
              {target.label}
            </text>
          </>
        )}
        <g className="axis">
          <line x1={M.l} x2={W - M.r} y1={baseY} y2={baseY} />
          {ticks.map((t, i) => (
            <text key={i} className="axis__tick" x={x(t)} y={baseY + 18} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"}>
              {fmt(t)}
            </text>
          ))}
        </g>
      </svg>
    </div>
  );
}
