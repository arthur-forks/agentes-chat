// PROTOTYPE, throwaway: never merged. Three variants of approving a workspace app's reach and of managing apps.
// Open it with `?variant=A|B|C&screen=chat|inbox|apps|app|golive|phone` (and `ask=`, `as=`, `apps=`, `state=`), or
// flip with the bar at the bottom. The rest is in `src/components/prototype-app-manage/README.md`.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { enableProto } from "@/components/prototype-app-manage/store";
import { ORG_ID, screen } from "../app";

const meta = { title: "Prototype/Managing apps" } satisfies Meta;
export default meta;

export const Apps: StoryObj = screen(`/org/${ORG_ID}/home`, { prepare: enableProto });
