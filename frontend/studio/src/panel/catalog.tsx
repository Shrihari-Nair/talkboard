import { createComponentImplementation } from "@a2ui/react";
import { Catalog } from "@a2ui/web_core";
import { CommonSchemas } from "@a2ui/web_core/v1_0";
import { useEffect, useId, useRef, useState, type FC } from "react";
import { z } from "zod";
import { api } from "../api";
import { Icon } from "../kit/Icon";
import { icons } from "../kit/icons";

// The controls that the server composes edit panels from. Which ones it sends is decided by the design catalog.

const { DynamicString, DynamicBoolean, DynamicNumber, Action, ChildList } = CommonSchemas;
const option = z.object({ value: z.string(), label: z.string() });
const label = z.string();
const parts: any[] = [];
const control = (name: string, fields: Record<string, z.ZodTypeAny>, view: FC<any>) =>
  parts.push(createComponentImplementation({ name, schema: z.object(fields) }, ({ props, buildChild }: any) => view({ ...props, kids: (props.children ?? []).map((c: any) => buildChild(typeof c === "string" ? c : c.id)) })));
const component = (name: string, fields: Record<string, z.ZodTypeAny>, View: FC<any>) => control(name, fields, (props) => <View {...props} />);

/** Puts the value in the data model, then sends the action, which reads it from there. */
const commit = (props: any, value: string | number | boolean) => {
  props.setValue?.(value);
  queueMicrotask(() => props.action?.());
};

/** What is being typed stays, whatever the server sends in the meantime. */
function useTyped(props: any, ready: (text: string) => string | number | undefined) {
  const [text, setText] = useState<string>();
  const timer = useRef(0);
  const latest = useRef(props);
  latest.current = props;
  const save = (typed: string) => {
    clearTimeout(timer.current);
    const value = ready(typed);
    if (value !== undefined) commit(latest.current, value);
  };
  const pending = useRef<string>(undefined);
  useEffect(() => () => void (pending.current !== undefined && save(pending.current)), []);
  return {
    value: text ?? String(props.value ?? ""),
    onChange: (e: { target: { value: string } }) => {
      const typed = (pending.current = e.target.value);
      setText(typed);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => ((pending.current = undefined), save(typed)), 450);
    },
    onBlur: () => {
      if (pending.current !== undefined) save(pending.current);
      pending.current = undefined;
      setText(undefined);
    },
  };
}

control("Stack", { children: ChildList }, ({ kids }) => <div className="stack">{kids}</div>);

control("Group", { title: z.string(), columns: z.number().optional(), children: ChildList }, ({ title, columns, kids }) => (
  <section className={columns ? "group two" : "group"}>
    {title && <h3>{title}</h3>}
    <div>{kids}</div>
  </section>
));

control("Heading", { title: z.string(), note: z.string(), icon: z.string() }, ({ title, note, icon }) => (
  <header className="heading">
    <Icon name={icon} size="sm" />
    <div>
      <h2>{title}</h2>
      <p>{note}</p>
    </div>
  </header>
));

component("TextInput", { label, value: DynamicString, multiline: z.boolean(), max: z.number(), action: Action }, (props) => {
  const typed = useTyped(props, (text) => text.trimEnd() === text || props.multiline ? text : text.trimEnd());
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.multiline ? <textarea rows={3} maxLength={props.max} {...typed} /> : <input maxLength={props.max} {...typed} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />}
    </label>
  );
});

component("Stepper", { label, value: DynamicNumber, min: z.number(), max: z.number(), action: Action }, (props) => {
  const { min, max, value } = props;
  const typed = useTyped(props, (text) => (/^-?\d+$/.test(text) && +text >= min && +text <= max ? +text : undefined));
  return (
    <label className="field">
      <span>{props.label}</span>
      <div className="stepper">
        <button type="button" aria-label={`${props.label} less`} disabled={value <= min} onClick={() => commit(props, value - 1)}>−</button>
        <input type="number" min={min} max={max} {...typed} />
        <button type="button" aria-label={`${props.label} more`} disabled={value >= max} onClick={() => commit(props, value + 1)}>+</button>
      </div>
    </label>
  );
});

control("Toggle", { label, value: DynamicBoolean, action: Action }, (props) => (
  <label className="toggle">
    <span>{props.label}</span>
    <input type="checkbox" role="switch" checked={!!props.value} onChange={(e) => commit(props, e.target.checked)} />
  </label>
));

control("Choice", { label, value: DynamicString, font: z.boolean(), options: z.array(option), action: Action }, (props) => {
  const letters = props.options.reduce((n: number, o: any) => n + o.label.length + 2, 0);
  if (letters <= 34 && !props.font)
    return (
      <fieldset className="field">
        <legend>{props.label}</legend>
        <div className="segments">
          {props.options.map((o: any) => (
            <button type="button" key={o.value} aria-pressed={o.value === props.value} onClick={() => commit(props, o.value)}>{o.label}</button>
          ))}
        </div>
      </fieldset>
    );
  return (
    <label className="field">
      <span>{props.label}</span>
      <select value={props.value} style={props.font ? { fontFamily: `"${props.value}"` } : undefined} onChange={(e) => commit(props, e.target.value)}>
        {props.options.map((o: any) => <option key={o.value} value={o.value} style={props.font ? { fontFamily: `"${o.value}"` } : undefined}>{o.label}</option>)}
      </select>
    </label>
  );
});

control("Swatches", { label, value: DynamicString, options: z.array(option.extend({ color: z.string() })), action: Action }, (props) => (
  <fieldset className="field">
    <legend>{props.label}<em>{props.value}</em></legend>
    <div className="swatches">
      {props.options.map((o: any) => (
        <button type="button" key={o.value} title={o.label} aria-label={o.label} aria-pressed={o.value === props.value} className={o.color ? "" : "no-color"} style={{ background: o.color || undefined }} onClick={() => commit(props, o.value)} />
      ))}
    </div>
  </fieldset>
));

component("ColorInput", { label, value: DynamicString, shown: z.string(), action: Action }, (props) => {
  const [picked, setPicked] = useState<string>();
  const timer = useRef(0);
  const pick = (color: string) => {
    setPicked(color);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => (commit(props, color), setPicked(undefined)), 250); // the picker reports every step of a drag
  };
  const color = picked ?? (props.value || props.shown);
  return (
    <div className="field">
      <span>{props.label}</span>
      <div className="color-input">
        <input type="color" aria-label={props.label} value={color} onChange={(e) => pick(e.target.value)} />
        <span>{props.value || picked ? color : "From the theme"}</span>
        {props.value && <button type="button" className="link" onClick={() => commit(props, "")}>Reset</button>}
      </div>
    </div>
  );
});

control("Themes", { label, value: DynamicString, options: z.array(option.extend({ colors: z.array(z.string()) })), action: Action }, (props) => (
  <fieldset className="field">
    <legend>{props.label}<em>{props.options.find((o: any) => o.value === props.value)?.label}</em></legend>
    <div className="themes" tabIndex={-1}>
      {props.options.map((o: any) => (
        <button type="button" key={o.value} aria-pressed={o.value === props.value} onClick={() => commit(props, o.value)}>
          <span>{o.colors.slice(0, 6).map((c: string, i: number) => <i key={i} style={{ background: c }} />)}</span>
          {o.label}
        </button>
      ))}
    </div>
  </fieldset>
));

component("IconPicker", { label, value: DynamicString, action: Action }, (props) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const names = ["none", ...Object.keys(icons)].filter((n) => n.includes(query.trim().toLowerCase().replaceAll(" ", "-")));
  return (
    <div className="field">
      <span>{props.label}</span>
      <button type="button" className="picked" aria-expanded={open} onClick={() => setOpen(!open)}>
        {props.value !== "none" && <Icon name={props.value} size="sm" />}
        {String(props.value).replaceAll("-", " ")}
      </button>
      {open && (
        <div className="icon-list">
          <input type="search" autoFocus placeholder="Search symbols" aria-label="Search symbols" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div>
            {names.map((n) => (
              <button type="button" key={n} title={n} aria-label={n} aria-pressed={n === props.value} onClick={() => (commit(props, n), setOpen(false), setQuery(""))}>
                {n === "none" ? "–" : <Icon name={n as any} size="sm" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
});

component("PictureInput", { label, value: DynamicString, action: Action }, (props) => {
  const id = useId();
  const [state, setState] = useState("");
  const upload = async (file?: File) => {
    if (!file) return;
    setState("Uploading…");
    try {
      const { src } = await api<{ src: string }>("/assets", "POST", file);
      commit(props, src);
      setState("");
    } catch (err) {
      setState((err as Error).message);
    }
  };
  return (
    <div className="field">
      <span>{props.label}</span>
      <label htmlFor={id} className="upload" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), void upload(e.dataTransfer.files[0]))}>
        {props.value ? <img src={`/api/studio/assets/${props.value}`} alt="" /> : <Icon name="image" />}
        <b>{state || (props.value ? "Change the picture" : "Choose or drop a picture")}</b>
      </label>
      <input id={id} type="file" accept="image/png,image/jpeg,image/webp" className="hidden-input" onChange={(e) => void upload(e.target.files?.[0])} />
      {props.value && <button type="button" className="link" onClick={() => commit(props, "")}>Remove it</button>}
    </div>
  );
});

control("IssueCard", { severity: z.string(), message: z.string(), fixLabel: z.string().optional(), fix: Action.optional(), show: Action }, (props) => (
  <div className={`issue ${props.severity}`}>
    <button type="button" className="message" onClick={() => props.show?.()}>{props.message}</button>
    {props.fixLabel && <button type="button" className="fix" onClick={() => props.fix?.()}>{props.fixLabel}</button>}
  </div>
));

control("OptionCard", { title: z.string(), note: z.string(), action: Action }, (props) => (
  <button type="button" className="option" onClick={() => props.action?.()}>
    <b>{props.title}</b>
    <span>{props.note}</span>
  </button>
));

export const panelCatalog = new Catalog("talkboard.local/catalogs/panel/v1", "1.0", parts, []);
