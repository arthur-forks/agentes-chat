import { useLocalSearchParams } from "expo-router";
import { ConnectAccountScreen } from "@/features/workspace-apps/ConnectAccount";

/**
 * An account a Workspace app uses, to connect or to read how it stands (`/app-account/<app id>?account=<name>`, ADR 0408
 * §7). `?then=`: the ones that come after it, a comma between them.
 */
export default function AppAccountRoute() {
  const { app = "", account = "", then } = useLocalSearchParams<{ app: string; account?: string; then?: string }>();
  // Another account of the same route starts empty: what was typed is the first one's.
  return (
    <ConnectAccountScreen
      key={account}
      app={app}
      account={account}
      then={then ? then.split(",").filter(Boolean) : []}
    />
  );
}
