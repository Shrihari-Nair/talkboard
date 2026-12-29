import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { Tone } from "./tokens";

export type BannerProps = Omit<ComponentProps<"div">, "title"> & {
  title?: string;
  text?: string;
  tone?: Tone;
  icon?: IconName | "none";
};

export function Banner({ title = "Good to know", text = "", tone = "primary", icon = "info", ...rest }: BannerProps) {
  return (
    <div {...rest} role="note" className={`banner tone-${tone}`}>
      {icon !== "none" && <Icon name={icon} />}
      <div>
        <b>{title}</b>
        {text && <p>{text}</p>}
      </div>
    </div>
  );
}
