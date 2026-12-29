import type { ComponentProps } from "react";

export type ProgressProps = ComponentProps<"div"> & {
  label?: string;
  value?: number;
  kind?: "bar" | "ring";
};

export function Progress({ label = "Progress", value = 60, kind = "bar", ...rest }: ProgressProps) {
  return (
    <div {...rest} role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className={`progress-${kind}`}>
      {kind === "ring" && (
        <span>
          <svg viewBox="0 0 72 72" aria-hidden="true">
            <circle cx="36" cy="36" r="31" />
            <circle className="done" cx="36" cy="36" r="31" pathLength="100" strokeDasharray={`${value} 100`} transform="rotate(-90 36 36)" />
          </svg>
          <b>{value}%</b>
        </span>
      )}
      <span className="progress-label">
        {label}
        {kind === "bar" && <b>{value}%</b>}
      </span>
      {kind === "bar" && (
        <i>
          <i style={{ width: `${value}%` }} />
        </i>
      )}
    </div>
  );
}
