import { z } from "zod";
import { WaClient, createStore } from "zapo-js";
import { account, defineApp, listener, mutation, query } from "@agenteschat/app";

let client: WaClient | null = null;

export default defineApp({
  name: "Inbox",
  description: "A shared inbox for one phone number.",
  accounts: { whatsapp: account({ scope: "app", many: true, hosts: ["web.whatsapp.com", "web.whatsapp.com:5222", "*.whatsapp.net", "*.cdn.whatsapp.net"], auth: { kind: "held" } }) },
  tools: {
    threads: query({ description: "Lists conversations.", input: z.object({ unread: z.boolean().optional() }), run: (ctx, input) => ctx.db.all("select * from threads where ?1 is null or unread > 0", [input.unread ?? null]) }),
    send: mutation({ description: "Sends a text.", input: z.object({ number: z.string(), to: z.string(), text: z.string().min(1).max(4000) }), run: (ctx, input) => ctx.listeners.whatsapp.send(input.number, { to: input.to, text: input.text }) }),
  },
  listeners: {
    whatsapp: listener(
      async (ctx, run) => {
        const store = createStore({ backends: {}, providers: { auth: "memory", signal: "memory", preKey: "memory", session: "memory", identity: "memory", senderKey: "memory", appState: "memory", messages: "none", threads: "none", contacts: "none", privacyToken: "memory" } } as never);
        client = new WaClient({ store, sessionId: run.key, deviceOsDisplayName: "Inbox", deviceOsVersion: "1.0" });
        client.on("message", (event) => { void ctx.db.run("insert into inbound (id, chat) values (?1, ?2)", [event.key.id, event.key.remoteJid]); });
        await client.connect();
        run.status("Connected");
        await new Promise((done) => run.signal.addEventListener("abort", done));
        await client.disconnect();
      },
      { onMessage: async (message) => { const m = message as { to: string; text: string }; return (await client!.message.send(m.to, m.text)).id; } },
    ),
  },
});
