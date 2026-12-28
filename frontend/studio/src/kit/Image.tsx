import type { ComponentProps } from "react";
import type { ImageHeight, Radius } from "./tokens";

export type ImageProps = Omit<ComponentProps<"div">, "children"> & {
  src?: string;
  alt?: string;
  height?: ImageHeight;
  radius?: Radius;
  fit?: "cover" | "contain";
};

export function Image({ src = "", alt = "", height = "md", radius = "md", fit = "cover", ...rest }: ImageProps) {
  return (
    <div {...rest} className="image" style={{ height: `var(--image-${height})`, borderRadius: `var(--radius-${radius})` }}>
      {src ? (
        <img src={src} alt={alt} style={{ objectFit: fit }} />
      ) : (
        <svg role="img" aria-label={alt || "Picture"} viewBox="0 0 320 160" preserveAspectRatio="xMidYMid slice">
          <circle cx="236" cy="52" r="22" />
          <path d="M0 160V118L70 66l62 52 46-34 142 76z" />
        </svg>
      )}
    </div>
  );
}
