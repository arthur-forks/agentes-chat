import { createFileRoute, notFound } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppVersionPage } from "@/components/workspace-app/versions/AppVersionPage";
import { VersionFilePage } from "@/components/workspace-app/versions/VersionFilePage";

const whole = (value: unknown) => (/^[1-9]\d{0,8}$/.test(String(value)) ? Number(value) : undefined);

/** One Version of a Workspace app (ADR 0403 §13). `against`: the Version it is compared with. `file`: one of its files. */
export const Route = createFileRoute("/org/$orgId/app-versions/$app/$version")({
  params: {
    parse: ({ app, version }) => {
      const number = whole(version);
      if (number === undefined) throw notFound();
      return { app, version: number };
    },
    stringify: ({ app, version }) => ({ app, version: String(version) }),
  },
  validateSearch: ({ file, against }: Record<string, unknown>): { file?: string; against?: number } => ({
    ...(typeof file === "string" && file ? { file } : {}),
    ...(whole(against) === undefined ? {} : { against: whole(against) }),
  }),
  component: function Page() {
    const { app, version } = Route.useParams();
    const { file, against } = Route.useSearch();
    return (
      <Main>
        {file ? (
          <VersionFilePage key={file} app={app} version={version} path={file} against={against} />
        ) : (
          <AppVersionPage key={version} app={app} number={version} against={against} />
        )}
      </Main>
    );
  },
});
