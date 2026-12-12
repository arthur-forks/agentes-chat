// PROTOTYPE, throwaway: never merged. Three variants of what a person sees when they grant a workspace app something
// of their own, and when they take it back. Open it with
// `?variant=A|B|C&screen=ask|home|app|read|file|channel|computer|again|phone` (and `data=`, `state=`, `step=`), or flip
// with the bar at the bottom. The rest is in `src/components/prototype-app-grants/README.md`.
import type { Meta, StoryObj } from "@storybook/react-vite";
import { ANA } from "@/components/prototype-app-grants/data";
import { enableProto } from "@/components/prototype-app-grants/store";
import { ORG_ID, screen } from "../app";

const meta = { title: "Prototype/What a person grants" } satisfies Meta;
export default meta;

export const Grants: StoryObj = screen(`/org/${ORG_ID}/home`, {
  prepare: enableProto,
  // The prototype's person is Ana Prado: the fake workspace's signed-in person takes her name.
  state: (s) => {
    if (s.me) s.me.user = { ...s.me.user, name: ANA.name, email: ANA.email };
    const me = s.members.find((m) => m.userId === s.me?.user.id);
    if (me) {
      me.name = ANA.name;
      me.email = ANA.email;
    }
    return s;
  },
});
