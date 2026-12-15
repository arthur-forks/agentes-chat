// PROTOTYPE, throwaway: never merged. Three variants of an app's activity up close: an execution opened to its steps,
// a webhook's calls, a schedule's firings, a Listener's key and a Visit. Open it with
// `?variant=A|B|C&screen=activity|all|mine|chat|phone&open=…`, or flip with the bar at the bottom. The rest is in
// `src/components/prototype-app-activity/README.md`.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { enableProto } from "@/components/prototype-app-activity/store";
import { ORG_ID, screen } from "../app";

const meta = { title: "Prototype/App activity" } satisfies Meta;
export default meta;

export const Activity: StoryObj = screen(`/org/${ORG_ID}/home`, { prepare: enableProto });
