import type { ComponentProps } from "react";
import { Icon } from "./Icon";
import type { IconName } from "./icons";
import { words } from "./lists";

type Symbol = IconName | "none";
export type TabBarProps = ComponentProps<"nav"> & {
  labels?: string;
  active?: number;
  icon1?: Symbol;
  icon2?: Symbol;
  icon3?: Symbol;
  icon4?: Symbol;
  icon5?: Symbol;
  background?: "surface" | "background" | "subtle";
};

export function TabBar({ labels = "Home, Search, Saved, Profile", active = 1, icon1 = "house", icon2 = "search", icon3 = "heart", icon4 = "user", icon5 = "menu", background = "surface", ...rest }: TabBarProps) {
  const icons = [icon1, icon2, icon3, icon4, icon5];
  return (
    <nav {...rest} className="tab-bar" style={{ background: `var(--color-${background})` }}>
      {words(labels).slice(0, 5).map((label, i) => (
        <button type="button" key={i} aria-current={i + 1 === active ? "page" : undefined}>
          {icons[i] !== "none" && <Icon name={icons[i]} />}
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
