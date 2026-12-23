import { Button, CloseButton, EmptyFrame, Notice } from "@agenteschat/ui";
import { useEffect, useSyncExternalStore } from "react";
import { usePage, useSay } from "./page";

/** How long a refusal stays at the page's foot. */
const STAYS_MS = 8000;

/** What a call was refused for that the page never has to say (ADR 0410 §4), at the page's foot. */
export function Notices() {
  const page = usePage();
  const refusal = useSyncExternalStore(page.subscribe, () => page.refusal);
  useEffect(() => {
    if (!refusal) return;
    const timer = setTimeout(() => page.tellRefusal(null), STAYS_MS);
    return () => clearTimeout(timer);
  }, [page, refusal]);
  return (
    <div className="app-foot" aria-live="polite">
      {refusal && (
        <Notice
          className="app-foot__notice"
          icon={refusal.code === "not_lent" ? "eyeOff" : refusal.code === "paused" ? "lock" : "alert"}
          action={
            <span className="ac-acts">
              {refusal.code === "not_lent" && (
                <Button
                  size="sm"
                  onClick={() => {
                    page.host.review(refusal.what);
                    page.tellRefusal(null);
                  }}
                >
                  {page.say("review")}
                </Button>
              )}
              <CloseButton onClick={() => page.tellRefusal(null)} />
            </span>
          }
        >
          {refusal.message}
        </Notice>
      )}
    </div>
  );
}

/** What is left of a page whose own code threw. */
export function Crashed({ again }: { again: () => void }) {
  const say = useSay();
  return (
    <main className="app-page">
      <EmptyFrame
        size="page"
        icon="alert"
        title={say("crashed")}
        actions={<Button onClick={again}>{say("retry")}</Button>}
      />
    </main>
  );
}
