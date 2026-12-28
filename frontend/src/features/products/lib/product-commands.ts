import type { Draft, Item } from "@/api/generated/types.gen";
import {
  Columns3,
  Compass,
  Inbox,
  ListOrdered,
  Package,
  SlidersHorizontal,
  Ticket,
} from "@/core/icons";
import { workReferences } from "./work-reference";

export const productViews = [
  { title: "Overview", view: undefined, Icon: Compass },
  { title: "Backlog", view: "backlog", Icon: ListOrdered },
  { title: "Releases", view: "releases", Icon: Package },
  { title: "Sprints", view: "sprint", Icon: Columns3 },
] as const;

const destinations = [
  ...productViews,
  { title: "Inbox", view: "inbox", Icon: Inbox },
  { title: "Product settings", view: "settings", Icon: SlidersHorizontal },
] as const;

export type CommandSource = {
  features: Pick<Item, "id" | "name">[];
  pbis: Pick<Draft, "id" | "name" | "feature_id" | "release_id">[];
};

export function indexProductWork({ pbis, features }: CommandSource) {
  const reference = workReferences(pbis, "P");
  const names = new Map(features.map(({ id, name }) => [id, name]));
  return pbis.map((item) => {
    const code = reference(item.id);
    const feature = names.get(item.feature_id);
    return {
      item,
      title: item.name,
      Icon: Ticket,
      code,
      feature,
      keywords: [code, item.name, feature].join(" ").toLowerCase(),
    };
  });
}

type WorkIndex = ReturnType<typeof indexProductWork>;
export type ProductCommand = WorkIndex[number] | (typeof destinations)[number];

export function matchCommands(work: WorkIndex, query: string): ProductCommand[] {
  const text = query.trim().toLowerCase();
  if (!text) return [...destinations];
  const words = text.split(/\s+/);
  const matches = (value: string) => words.every((word) => value.includes(word));
  return [
    ...destinations.filter(({ title }) => matches(title.toLowerCase())),
    ...work.filter(({ keywords }) => matches(keywords)),
  ];
}
