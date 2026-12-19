// PROTOTYPE, throwaway. A page that fails before it draws anything: it reads a setting it expects to be there, and in
// the sealed frame the storage stand-in starts empty. The bridge reports the error to the host. Nothing is mounted.
import { Page } from "@agenteschat/app-kit";

const saved = JSON.parse(localStorage.getItem("inbox.columns") as string) as { columns: string[] };
const first = saved.columns[0];

export default function CrashPage() {
  return <Page title="WhatsApp inbox">{first}</Page>;
}
