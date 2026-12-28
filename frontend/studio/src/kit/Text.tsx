import type { ComponentProps } from "react";
import type { Color } from "./tokens";

export type TextProps = Omit<ComponentProps<"p">, "color"> & {
  text?: string;
  variant?: "display" | "title" | "heading" | "body" | "caption";
  color?: Color;
  align?: "start" | "center" | "end";
};

const TAG = { display: "h1", title: "h1", heading: "h2", body: "p", caption: "p" } as const;

export function Text({ text = "Text", variant = "body", color = "text", align = "start", ...rest }: TextProps) {
  const Tag = TAG[variant];
  return (
    <Tag {...rest} className={`text text-${variant}`} style={{ color: `var(--color-${color})`, textAlign: align }}>
      {text}
    </Tag>
  );
}
