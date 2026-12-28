import type { ComponentProps } from "react";
import type { Color, Space } from "./tokens";

export type DividerProps = Omit<ComponentProps<"hr">, "color"> & {
  spacing?: Space;
  color?: Color;
};

export function Divider({ spacing = "none", color = "border", ...rest }: DividerProps) {
  return <hr {...rest} className="divider" style={{ margin: `var(--space-${spacing}) 0`, background: `var(--color-${color})` }} />;
}
