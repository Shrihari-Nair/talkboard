import type { ComponentProps } from "react";

export type AvatarProps = Omit<ComponentProps<"span">, "children"> & {
  name?: string;
  src?: string;
  size?: "sm" | "md" | "lg" | "xl";
};

export function Avatar({ name = "Ada Moss", src = "", size = "md", ...rest }: AvatarProps) {
  const side = `var(--avatar-${size})`;
  const initials = name.split(/\s+/).filter(Boolean).map((w) => Array.from(w)[0]);
  return (
    <span {...rest} role="img" aria-label={name} className="avatar" style={{ width: side, height: side, fontSize: `calc(${side} * 0.38)` }}>
      {src ? <img src={src} alt="" /> : [initials[0], initials.length > 1 ? initials[initials.length - 1] : ""].join("").toUpperCase()}
    </span>
  );
}
