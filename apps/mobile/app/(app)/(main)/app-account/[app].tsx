import { useLocalSearchParams } from "expo-router";
import { ConnectAccountScreen } from "@/features/workspace-apps/ConnectAccount";

/**
 * An account a Workspace app uses, to connect or to read how it stands (`/app-account/<app id>?account=<name>`, ADR 0408
 * §7). `?of=`: which one of many of a kind. `?then=`: the ones that come after it, a comma between them. `?away=`: of the person's own, which they lend also when they are away, once they said. `?signedIn=`: a sign-in at its service that came back
 * to the app after it was closed.
 */
export default function AppAccountRoute() {
  const {
    app = "",
    account = "",
    of,
    then,
    away,
    signedIn,
  } = useLocalSearchParams<{
    app: string;
    account?: string;
    of?: string;
    then?: string;
    away?: string;
    signedIn?: string;
  }>();
  const names = (list: string) => list.split(",").filter(Boolean);
  // Another account of the same route starts empty: what was typed is the first one's.
  return (
    <ConnectAccountScreen
      key={`${account} ${of ?? ""}`}
      app={app}
      account={account}
      of={of}
      {...(signedIn ? { signedIn } : {})}
      then={names(then ?? "")}
      away={away === undefined ? undefined : names(away)}
    />
  );
}
