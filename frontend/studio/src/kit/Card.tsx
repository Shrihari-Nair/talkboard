import type { ComponentProps } from "react";
import type { Color, Radius, Space } from "./tokens";

export type CardProps = ComponentProps<"div"> & {
  gap?: Space;
  padding?: Space;
  radius?: Radius;
  elevation?: "none" | "low" | "high";
  background?: Color;
};

export function Card({ gap = "sm", padding = "md", radius = "md", elevation = "low", background = "surface", ...rest }: CardProps) {
  return (
    <div
      {...rest}
      className={`card shadow-${elevation}`}
      style={{ gap: `var(--space-${gap})`, padding: `var(--space-${padding})`, borderRadius: `var(--radius-${radius})`, background: `var(--color-${background})` }}
    />
  );
}
