import { createFileRoute, notFound } from "@tanstack/react-router";
import { AppTestPage } from "@/components/workspace-app/tests/AppTestPage";

/** A Version's page opened as a test (ADR 0412 §9). What follows its number is the app's own route. */
export const Route = createFileRoute("/org/$orgId/app-tests/$app/$version/$")({
  params: {
    parse: ({ app, version, _splat }) => {
      if (!/^[1-9]\d{0,8}$/.test(version)) throw notFound();
      return { app, version: Number(version), _splat };
    },
    stringify: ({ app, version, _splat }) => ({ app, version: String(version), _splat }),
  },
  component: function Page() {
    const { app, version } = Route.useParams();
    return (
      <main className="shell__main shell__main--chat">
        <AppTestPage key={`${app} ${version}`} app={app} version={version} />
      </main>
    );
  },
});
