import { expect, test } from "vitest";
import { indexProductWork, matchCommands } from "./product-commands";

const item = {
  id: "01812233-0000-7000-8000-1111111ab123",
  feature_id: "feature",
  release_id: null,
  name: "Attach verification logs",
};
const features = [{ id: "feature", name: "Release evidence" }];

test("blank queries list destinations only, including for a new product", () => {
  const commands = matchCommands([], "  ");
  expect(commands.map(({ title }) => title)).toEqual([
    "Overview",
    "Backlog",
    "Releases",
    "Sprints",
    "Inbox",
    "Product settings",
  ]);
  expect(matchCommands(indexProductWork({ features, pbis: [item] }), "")).toEqual(commands);
});

test("rebuilding the index on a snapshot change drops stale titles and references", () => {
  const work = indexProductWork({ features, pbis: [item] });
  expect(matchCommands(work, "p-ab123  LOGS")).toEqual(work);
  const updated = indexProductWork({
    features,
    pbis: [{ ...item, name: "Retain verification results" }],
  });
  expect(matchCommands(updated, "logs")).toEqual([]);
  expect(matchCommands(updated, "p-ab123 results")).toEqual(updated);
  expect(matchCommands(indexProductWork({ features, pbis: [] }), "p-ab123")).toEqual([]);
});
