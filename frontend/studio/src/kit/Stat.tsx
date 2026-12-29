import type { ComponentProps } from "react";
import { Icon } from "./Icon";

export type StatProps = ComponentProps<"div"> & {
  label?: string;
  value?: string;
  change?: string;
  trend?: "up" | "down" | "flat";
};

const ICON = { up: "trending-up", down: "trending-down", flat: "minus" } as const;

export function Stat({ label = "Revenue", value = "€12,480", change = "", trend = "up", ...rest }: StatProps) {
  return (
    <div {...rest} className="stat">
      <span>{label}</span>
      <b>{value}</b>
      {change && (
        <small className={`trend-${trend}`}>
          <Icon name={ICON[trend]} />
          {change}
        </small>
      )}
    </div>
  );
}
