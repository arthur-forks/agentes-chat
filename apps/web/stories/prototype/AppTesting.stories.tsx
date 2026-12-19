// PROTOTYPE, throwaway: never merged. Testing a Version and asking for a change: the card in the chat, a Version's page
// opened as a test with its switches, pairing inside a test, "Ask for a change", a mark on an element, the App
// conversation and Test runs in Activity. Open it with
// `?screen=card|test|pair|ask|marks|talk|activity&variant=A|B|C&state=…&as=owner|edit|manager&data=worst`, or use the
// bar at the bottom. The rest is in `src/components/prototype-app-testing/README.md`.
//
// The prototype mounts itself here, beside the app and under the same providers, so no file of the product changes.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { AppProviders, type AppServices } from "@/app/providers";
import { ProtoTestingRoot } from "@/components/prototype-app-testing/ProtoTesting";
import { enableProto } from "@/components/prototype-app-testing/store";
import { ORG_ID, screen } from "../app";

const meta = { title: "Prototype/App testing" } satisfies Meta;
export default meta;

const app = screen(`/org/${ORG_ID}/home`, { prepare: enableProto });

export const Testing: StoryObj = {
  ...app,
  render: (args, context) => (
    <>
      {app.render?.(args, context)}
      <AppProviders services={(context.loaded.app as { services: AppServices }).services}>
        <ProtoTestingRoot />
      </AppProviders>
    </>
  ),
};
