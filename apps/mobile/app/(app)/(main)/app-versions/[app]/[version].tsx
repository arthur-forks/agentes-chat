import { useLocalSearchParams } from "expo-router";
import { AppVersionRoute } from "@/features/workspace-apps/AppVersion";

/** One Version of a Workspace app (`/app-versions/<handle>/<number>`, ADR 0403 §13). `?part=`: one of its parts. */
export default function VersionRoute() {
  const {
    app = "",
    version,
    part,
    file,
    against,
  } = useLocalSearchParams<{
    app: string;
    version: string;
    part?: string;
    file?: string;
    against?: string;
  }>();
  return (
    <AppVersionRoute
      at={{ app, number: Number(version), ...(Number(against) > 0 ? { against: Number(against) } : {}) }}
      part={file ? "file" : part}
      file={file}
    />
  );
}
