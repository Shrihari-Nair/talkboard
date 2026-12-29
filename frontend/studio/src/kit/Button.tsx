import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { ControlSize } from "./tokens";

export type ButtonProps = ComponentProps<"button"> & {
  label?: string;
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger" | "accent" | "success";
  size?: ControlSize;
  icon?: IconName | "none";
  fullWidth?: boolean;
  accessibleLabel?: string;
};

export function Button({ label = "Button", variant = "primary", size = "md", icon = "none", fullWidth = false, accessibleLabel = "", ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      aria-label={accessibleLabel || undefined}
      className={`button button-${variant}${fullWidth ? " full" : ""}${label ? "" : " only-icon"}`}
      style={{ minHeight: `var(--control-${size})`, minWidth: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}
    >
      {icon !== "none" && <Icon name={icon} size="sm" />}
      {label}
    </button>
  );
}
