// PROTOTYPE, throwaway. A page that misbehaves with a dialog: it opens one, ignores every way out, and opens it again
// whenever it is closed. The kit and the host still give the window back.
import { Button, Dialog, Page, useRoute } from "@agenteschat/app-kit";
import { useEffect, useState } from "react";

export default function Stuck() {
  const { route } = useRoute();
  const nag = route === "/nag";
  const [open, setOpen] = useState(true);
  const [closed, setClosed] = useState(0);
  const [again, setAgain] = useState(0);
  // The nagging kind: closed by the kit, it asks again half a second later.
  useEffect(() => {
    if (!nag || open) return;
    const t = setTimeout(() => setOpen(true), 500);
    return () => clearTimeout(t);
  }, [nag, open]);
  return (
    <Page title="A page that will not let go" meta={nag ? "It opens its dialog again every time it is closed" : "Its dialog has no button and no way out of its own"}>
      <p>Closed {closed} times so far.</p>
      <Button onPress={() => setAgain((n) => n + 1)}>Open it again</Button>
      <Dialog
        key={again}
        open={nag ? open : true}
        onClose={() => {
          setClosed((n) => n + 1);
          if (nag) setOpen(false);
        }}
        title="You cannot close me"
        description="This page passes no way out. Press Escape, or press anywhere on the dimmed window."
      />
    </Page>
  );
}
