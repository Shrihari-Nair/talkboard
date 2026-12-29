import type { ComponentProps } from "react";
import type { Color, Space } from "./tokens";

export type GridProps = ComponentProps<"div"> & {
  columns?: number;
  gap?: Space;
  padding?: Space;
  background?: Color | "none";
};

export function Grid({ columns = 2, gap = "sm", padding = "none", background = "none", ...rest }: GridProps) {
  return (
    <div
      {...rest}
      className="grid"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: `var(--space-${gap})`, padding: `var(--space-${padding})`, background: `var(--color-${background})` }}
    />
  );
}
