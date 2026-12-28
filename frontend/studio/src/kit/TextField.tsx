import { useId, type ComponentProps } from "react";
import type { ControlSize } from "./tokens";

export type TextFieldProps = ComponentProps<"div"> & {
  label?: string;
  placeholder?: string;
  kind?: "text" | "email" | "password" | "number" | "search";
  helper?: string;
  size?: ControlSize;
};

export function TextField({ label = "Label", placeholder = "", kind = "text", helper = "", size = "md", ...rest }: TextFieldProps) {
  const id = useId();
  return (
    <div {...rest} className="text-field">
      {label && <label htmlFor={id}>{label}</label>}
      <input
        id={id}
        type={kind}
        placeholder={placeholder}
        aria-describedby={helper ? `${id}-helper` : undefined}
        style={{ minHeight: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}
      />
      {helper && <small id={`${id}-helper`}>{helper}</small>}
    </div>
  );
}
