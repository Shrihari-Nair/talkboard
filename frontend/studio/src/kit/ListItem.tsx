import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { ControlSize } from "./tokens";

export type ListItemProps = Omit<ComponentProps<"button">, "title"> & {
  title?: string;
  subtitle?: string;
  icon?: IconName | "none";
  trailing?: IconName | "none";
  size?: ControlSize;
};

export function ListItem({ title = "List item", subtitle = "", icon = "none", trailing = "chevron-right", size = "lg", ...rest }: ListItemProps) {
  return (
    <button type="button" {...rest} className="list-item" style={{ minHeight: `var(--control-${size})` }}>
      {icon !== "none" && (
        <span className="list-icon">
          <Icon name={icon} size="sm" />
        </span>
      )}
      <span className="list-text">
        <b>{title}</b>
        {subtitle && <small>{subtitle}</small>}
      </span>
      {trailing !== "none" && <Icon name={trailing} size="sm" />}
    </button>
  );
}
