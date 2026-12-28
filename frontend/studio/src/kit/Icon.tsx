import type { ComponentProps } from "react";
import { icons, type IconName } from "./icons";
import type { Color, IconSize } from "./tokens";

export type IconProps = Omit<ComponentProps<"svg">, "name" | "color"> & {
  name?: IconName | "none";
  size?: IconSize;
  color?: Color;
};

export function Icon({ name = "star", size = "md", color, ...rest }: IconProps) {
  const side = `var(--icon-${size})`;
  return (
    <svg
      {...rest}
      aria-hidden="true"
      className="icon"
      viewBox="0 0 24 24"
      style={{ width: side, height: side, color: color && `var(--color-${color})` }}
      // Only the fixed drawings in icons.ts end up here.
      dangerouslySetInnerHTML={{ __html: (icons as Record<string, string>)[name] ?? "" }}
    />
  );
}
