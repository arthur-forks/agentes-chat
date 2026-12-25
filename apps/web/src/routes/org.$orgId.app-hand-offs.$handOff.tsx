import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { HandOffPage } from "@/components/workspace-app/hand-offs/HandOffPage";

/** A page of an app's browser that waits for a person (ADR 0411 §10). */
export const Route = createFileRoute("/org/$orgId/app-hand-offs/$handOff")({
  component: function Page() {
    const { handOff } = Route.useParams();
    return (
      <Main>
        <HandOffPage key={handOff} id={handOff} />
      </Main>
    );
  },
});
