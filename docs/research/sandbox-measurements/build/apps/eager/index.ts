import { defineApp } from "@agenteschat/app";
const seen = await fetch("https://example.org/").then((r) => "answered " + r.status, (e) => "refused: " + String(e).slice(0, 90));
export default defineApp({ name: "Eager", description: "At load, a fetch was " + seen });
