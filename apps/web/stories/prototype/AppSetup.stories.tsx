// PROTOTYPE, throwaway: never merged. Connecting an App account, reading a Version and moving a Package. Open it with
// `?variant=A|B|C&screen=reach|chat|page|versions|version|import|agent|connectors|vault|phone&dialog=…`, or flip with
// the bar at the bottom. The rest is in `src/components/prototype-app-setup/README.md`.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { enableProto } from "@/components/prototype-app-setup/store";
import { ORG_ID, screen } from "../app";

const meta = { title: "Prototype/App setup" } satisfies Meta;
export default meta;

export const Setup: StoryObj = screen(`/org/${ORG_ID}/home`, { prepare: enableProto });
