import { useRoute } from "@agenteschat/app-kit";
import { CasePlace } from "./page/case";
import { ClientsPlace } from "./page/clients";
import { MonthPlace } from "./page/month";

export default function MonthlyDocuments() {
  const { route } = useRoute();
  if (route.startsWith("/clients")) return <ClientsPlace />;
  const [, month, client] = /^\/months\/(\d{4}-\d{2})(?:\/([a-z0-9-]+))?/.exec(route) ?? [];
  return month && client ? (
    <CasePlace key={`${client} ${month}`} client={client} month={month} />
  ) : (
    <MonthPlace month={month} />
  );
}
