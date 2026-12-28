import { createComponentImplementation } from "@a2ui/react";
import { Catalog } from "@a2ui/web_core";
import { CommonSchemas } from "@a2ui/web_core/v1_0";
import type { ComponentType, ReactNode } from "react";
import { z } from "zod";
import ui from "../../../../catalog/ui.json";
import type { Doc } from "../api";
import { AppBar } from "../kit/AppBar";
import { Button } from "../kit/Button";
import { Card } from "../kit/Card";
import { Checkbox } from "../kit/Checkbox";
import { Column } from "../kit/Column";
import { Divider } from "../kit/Divider";
import { Icon } from "../kit/Icon";
import { Image } from "../kit/Image";
import { ListItem } from "../kit/ListItem";
import { Row } from "../kit/Row";
import { Text } from "../kit/Text";
import { TextField } from "../kit/TextField";

export const KIT: Record<string, ComponentType<any>> = { AppBar, Button, Card, Checkbox, Column, Divider, Icon, Image, ListItem, Row, Text, TextField };

const VALUE: Record<string, z.ZodTypeAny> = { bool: z.boolean(), int: z.number() };

const implementations = Object.entries(ui.components as Record<string, any>).map(([name, spec]) => {
  const Kit = KIT[name];
  const keys = Object.keys(spec.props);
  const fields = Object.fromEntries(keys.map((k) => [k, (VALUE[spec.props[k].type] ?? z.string()).optional()]));
  const schema = z.object(spec.container ? { ...fields, children: CommonSchemas.ChildList } : fields);
  return createComponentImplementation({ name, schema }, ({ props, buildChild, context }: any) => {
    const own = Object.fromEntries(keys.filter((k) => props[k] !== undefined).map((k) => [k, props[k]]));
    const children = spec.container && (props.children ?? []).map((c: any) => (typeof c === "string" ? buildChild(c) : buildChild(c.id, c.basePath)));
    return <Kit {...own} {...(children ? { children } : {})} data-id={context.componentModel.id} />;
  });
});

export const canvasCatalog = new Catalog(ui.id, "1.0", implementations as any[], []);

/** A still picture of a design, without A2UI, for the start page. */
export function Still({ doc, css }: { doc: Doc; css: Record<string, string> }) {
  const draw = (id: string): ReactNode => {
    const { component, props, children } = doc.nodes[id];
    const Kit = KIT[component];
    return <Kit key={id} {...props} {...(children.length ? { children: children.map(draw) } : {})} />;
  };
  return (
    <div className="screen" style={css as any} inert>
      {draw("root")}
    </div>
  );
}
