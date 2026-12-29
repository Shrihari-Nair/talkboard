import type { ComponentProps } from "react";
import { words } from "./lists";
import type { ControlSize } from "./tokens";

export type TabsProps = ComponentProps<"div"> & {
  labels?: string;
  active?: number;
  variant?: "segments" | "underline";
  size?: ControlSize;
};

export function Tabs({ labels = "Day, Week, Month", active = 1, variant = "segments", size = "md", ...rest }: TabsProps) {
  return (
    <div {...rest} role="tablist" className={`tabs-${variant}`}>
      {words(labels).slice(0, 5).map((label, i) => (
        <button type="button" role="tab" key={i} aria-selected={i + 1 === active} style={{ minHeight: `var(--control-${size})`, fontSize: `var(--control-text-${size})` }}>
          {label}
        </button>
      ))}
    </div>
  );
}
