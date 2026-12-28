import type { ComponentProps } from "react";
import type { Color, Space } from "./tokens";

export type RowProps = ComponentProps<"div"> & {
  gap?: Space;
  padding?: Space;
  align?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end" | "between";
  wrap?: boolean;
  background?: Color | "none";
};

export function Row({ gap = "sm", padding = "none", align = "center", justify = "start", wrap = false, background = "none", ...rest }: RowProps) {
  return (
    <div
      {...rest}
      className={`row align-${align} justify-${justify}${wrap ? " wrap" : ""}`}
      style={{ gap: `var(--space-${gap})`, padding: `var(--space-${padding})`, background: `var(--color-${background})` }}
    />
  );
}
