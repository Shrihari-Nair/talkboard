import type { ComponentProps } from "react";
import type { ControlSize } from "./tokens";

export type SwitchProps = ComponentProps<"label"> & {
  label?: string;
  note?: string;
  on?: boolean;
  size?: ControlSize;
};

export function Switch({ label = "Notifications", note = "", on = true, size = "md", ...rest }: SwitchProps) {
  return (
    <label {...rest} className="switch" style={{ minHeight: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <input key={String(on)} type="checkbox" role="switch" defaultChecked={on} />
    </label>
  );
}
