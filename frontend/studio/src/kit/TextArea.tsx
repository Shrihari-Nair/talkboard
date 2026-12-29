import { useId, type ComponentProps } from "react";

export type TextAreaProps = ComponentProps<"div"> & {
  label?: string;
  placeholder?: string;
  rows?: number;
};

export function TextArea({ label = "Message", placeholder = "", rows = 4, ...rest }: TextAreaProps) {
  const id = useId();
  return (
    <div {...rest} className="text-field">
      {label && <label htmlFor={id}>{label}</label>}
      <textarea id={id} placeholder={placeholder} rows={rows} />
    </div>
  );
}
