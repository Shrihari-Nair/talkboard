import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { ControlSize } from "./tokens";

export type ChipProps = ComponentProps<"button"> & {
  label?: string;
  selected?: boolean;
  icon?: IconName | "none";
  size?: ControlSize;
};

export function Chip({ label = "Vegan", selected = false, icon = "none", size = "md", ...rest }: ChipProps) {
  return (
    <button type="button" {...rest} aria-pressed={selected} className="chip" style={{ minHeight: `var(--control-${size})` }}>
      {icon !== "none" && <Icon name={icon} size="sm" />}
      {label}
    </button>
  );
}
