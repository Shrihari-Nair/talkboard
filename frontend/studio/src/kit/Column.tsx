import type { ComponentProps } from "react";
import type { Color, Space } from "./tokens";

export type ColumnProps = ComponentProps<"div"> & {
  gap?: Space;
  padding?: Space;
  align?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end" | "between";
  background?: Color | "none";
};

export function Column({ gap = "md", padding = "none", align = "stretch", justify = "start", background = "none", ...rest }: ColumnProps) {
  return (
    <div
      {...rest}
      className={`column align-${align} justify-${justify}`}
      style={{ gap: `var(--space-${gap})`, padding: `var(--space-${padding})`, background: `var(--color-${background})` }}
    />
  );
}
