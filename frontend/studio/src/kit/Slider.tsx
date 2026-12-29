import type { ComponentProps } from "react";
import type { ControlSize } from "./tokens";

export type SliderProps = ComponentProps<"label"> & {
  label?: string;
  value?: number;
  note?: string;
  size?: ControlSize;
};

export function Slider({ label = "Volume", value = 50, note = "", size = "md", ...rest }: SliderProps) {
  return (
    <label {...rest} className="slider">
      <span>
        {label}
        {note && <b>{note}</b>}
      </span>
      <input key={value} type="range" min={0} max={100} defaultValue={value} style={{ height: `var(--control-${size})` }} />
    </label>
  );
}
