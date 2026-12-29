import type { ComponentProps } from "react";
import { Icon } from "./Icon";

export type RatingProps = ComponentProps<"div"> & {
  value?: number;
  note?: string;
};

export function Rating({ value = 4, note = "", ...rest }: RatingProps) {
  return (
    <div {...rest} role="img" aria-label={`${value} of 5 stars${note ? `, ${note}` : ""}`} className="rating">
      {[1, 2, 3, 4, 5].map((i) => (
        <span key={i} className={i <= value ? "full-star" : "empty-star"}>
          <Icon name="star" size="sm" />
        </span>
      ))}
      {note && <small>{note}</small>}
    </div>
  );
}
