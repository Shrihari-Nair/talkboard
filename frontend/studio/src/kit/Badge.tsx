import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { Tone } from "./tokens";

export type BadgeProps = ComponentProps<"span"> & {
  text?: string;
  tone?: Tone;
  icon?: IconName | "none";
};

export function Badge({ text = "New", tone = "primary", icon = "none", ...rest }: BadgeProps) {
  return (
    <span {...rest} className={`badge tone-${tone}`}>
      {icon !== "none" && <Icon name={icon} />}
      {text}
    </span>
  );
}
