import type { ComponentProps } from "react";
import { numbers, words } from "./lists";

export type ChartProps = Omit<ComponentProps<"figure">, "title" | "children"> & {
  title?: string;
  kind?: "bars" | "line" | "area" | "donut";
  values?: string;
  labels?: string;
  height?: "sm" | "md" | "lg" | "xl";
};

const W = 320;
const H = 120;

export function Chart({ title = "Last 7 days", kind = "bars", values = "4, 7, 5, 9, 6, 11, 8", labels = "", height = "md", ...rest }: ChartProps) {
  const data = numbers(values).map((v) => Math.max(0, v));
  const names = words(labels).slice(0, 24);
  const top = Math.max(...data, 1);
  const total = data.reduce((sum, v) => sum + v, 0) || 1;
  const step = W / Math.max(data.length, 1);
  const line = data.map((v, i) => `${i ? "L" : "M"}${data.length > 1 ? (i * W) / (data.length - 1) : W / 2} ${H - 4 - (v / top) * (H - 12)}`).join("");
  const shade = (i: number) => 1 - (i % 6) * 0.15;
  let start = 0;
  return (
    <figure {...rest} className="chart">
      {title && <figcaption>{title}</figcaption>}
      <svg role="img" aria-label={`${title}: ${data.join(", ")}`} viewBox={kind === "donut" ? "0 0 120 120" : `0 0 ${W} ${H}`} preserveAspectRatio={kind === "donut" ? "xMidYMid meet" : "none"} style={{ height: `var(--chart-${height})` }}>
        {kind === "bars" && data.map((v, i) => <rect key={i} x={i * step + step * 0.16} width={step * 0.68} y={H - (v / top) * H} height={(v / top) * H} rx="4" />)}
        {kind === "area" && line && <path className="chart-area" d={`${line}L${data.length > 1 ? W : W / 2} ${H}L${data.length > 1 ? 0 : W / 2} ${H}Z`} />}
        {(kind === "line" || kind === "area") && <path className="chart-line" d={line} vectorEffect="non-scaling-stroke" />}
        {kind === "donut" &&
          data.map((v, i) => {
            const from = start;
            start += (v / total) * 100;
            return <circle key={i} className="chart-slice" cx="60" cy="60" r="46" pathLength="100" strokeDasharray={`${Math.max(0, (v / total) * 100 - 1)} 100`} strokeDashoffset={-from} opacity={shade(i)} transform="rotate(-90 60 60)" />;
          })}
      </svg>
      {names.length > 0 && (
        <div className={kind === "donut" ? "chart-key" : "chart-labels"}>
          {names.map((name, i) => (
            <span key={i}>
              {kind === "donut" && <i style={{ opacity: shade(i) }} />}
              {name}
            </span>
          ))}
        </div>
      )}
    </figure>
  );
}
