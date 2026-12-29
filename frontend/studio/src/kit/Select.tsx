import { useId, type ComponentProps } from "react";
import { Icon } from "./Icon";
import type { ControlSize } from "./tokens";

export type SelectProps = ComponentProps<"div"> & {
  label?: string;
  value?: string;
  size?: ControlSize;
};

export function Select({ label = "Country", value = "Portugal", size = "md", ...rest }: SelectProps) {
  const id = useId();
  return (
    <div {...rest} className="text-field">
      {label && <label htmlFor={id}>{label}</label>}
      <span className="select">
        <select id={id} style={{ minHeight: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}>
          <option>{value}</option>
        </select>
        <Icon name="chevron-down" size="sm" />
      </span>
    </div>
  );
}
