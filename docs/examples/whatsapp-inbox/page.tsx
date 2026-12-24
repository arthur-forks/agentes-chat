import { useRoute } from "@agenteschat/app-kit";
import { InboxPlace } from "./page/inbox";
import { SetupPlace } from "./page/setup";

export default function WhatsAppInbox() {
  const { route } = useRoute();
  return route.startsWith("/setup") ? <SetupPlace /> : <InboxPlace />;
}
