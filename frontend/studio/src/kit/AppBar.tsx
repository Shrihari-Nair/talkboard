import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import type { Color } from "./tokens";

export type AppBarProps = Omit<ComponentProps<"header">, "title"> & {
  title?: string;
  leading?: IconName | "none";
  trailing?: IconName | "none";
  background?: Color | "none";
};

const spoken = (name: string) => (name === "arrow-left" ? "Back" : name === "x" ? "Close" : name.replace(/-\d+$/, "").replaceAll("-", " "));

export function AppBar({ title = "Title", leading = "none", trailing = "none", background = "none", ...rest }: AppBarProps) {
  const side = (name: IconName | "none") =>
    name === "none" ? (
      <span />
    ) : (
      <button type="button" aria-label={spoken(name)}>
        <Icon name={name} />
      </button>
    );
  return (
    <header {...rest} className="app-bar" style={{ background: `var(--color-${background})` }}>
      {side(leading)}
      <h1>{title}</h1>
      {side(trailing)}
    </header>
  );
}
