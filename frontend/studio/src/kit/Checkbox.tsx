import type { ComponentProps } from "react";
import type { ControlSize } from "./tokens";

export type CheckboxProps = ComponentProps<"label"> & {
  label?: string;
  checked?: boolean;
  size?: ControlSize;
};

export function Checkbox({ label = "Option", checked = false, size = "md", ...rest }: CheckboxProps) {
  return (
    <label {...rest} className="checkbox" style={{ minHeight: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}>
      <input key={String(checked)} type="checkbox" defaultChecked={checked} />
      {label}
    </label>
  );
}
