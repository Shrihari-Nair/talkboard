import type { ComponentProps } from "react";

export type MessageProps = ComponentProps<"div"> & {
  text?: string;
  side?: "them" | "me";
  time?: string;
};

export function Message({ text = "See you at eight!", side = "them", time = "", ...rest }: MessageProps) {
  return (
    <div {...rest} className={`message-${side}`}>
      <p>{text}</p>
      {time && <small>{time}</small>}
    </div>
  );
}
