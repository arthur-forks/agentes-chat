// PROTOTYPE, throwaway: never merged. Three variants of workspace apps in the sidebar, on the sidebar's real story.
// Open it with `?variant=A|B|C` (and `data=none|one|few|forty|worst`), or flip with the bar at the bottom.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { enableProto } from "@/components/prototype-apps/store";
import { ORG_ID, screen } from "../app";
import { openNav } from "../shell/shell";

const meta = { title: "Prototype/Apps in the sidebar" } satisfies Meta;
export default meta;

export const Apps: StoryObj = screen(`/org/${ORG_ID}/home`, { prepare: enableProto, play: openNav });
