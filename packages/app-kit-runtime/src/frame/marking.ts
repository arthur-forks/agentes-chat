/** The marks as a frame carries them: heard from the window around it, which is the only one that writes in it. */
import type { ToHost, ToPage } from "../wire";
import { marks } from "./marks";

const { hear } = marks((message: ToHost) => window.parent.postMessage(JSON.stringify({ agentes: 1, ...message }), "*"));
window.addEventListener("message", ({ source, data }) => {
  if (source !== window.parent || typeof data !== "string") return;
  const message = JSON.parse(data) as { agentes?: unknown } & ToPage;
  if (message.agentes === 1 && message.type === "mark") hear(message);
});
