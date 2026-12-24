import { useAppSignInOutcome } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { setSignInReturn, useSignInReturn } from "@/lib/app-sign-in-return";
import { lazyDialog } from "@/lib/lazy-dialog";
import { useToast } from "@/lib/toast";

const ConnectAccount = lazyDialog(() => import("./ConnectAccount").then((m) => m.ConnectAccount));

/** Back from an app's service: the account's dialog again, over the page it was left from, with how the sign-in went. */
export function SignInReturn() {
  const id = useSignInReturn();
  return id && <Back key={id} id={id} />;
}

function Back({ id }: { id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data, error } = useAppSignInOutcome(org.id, id);
  useEffect(() => {
    if (!error) return;
    toast.show(errorText(t, error), "error");
    setSignInReturn(null);
  }, [error, t, toast]);
  if (!data) return null;
  return <ConnectAccount app={data.app} account={data.account} outcome={data} onClose={() => setSignInReturn(null)} />;
}
