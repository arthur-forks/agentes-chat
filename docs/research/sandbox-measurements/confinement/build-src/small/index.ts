import { greet } from "./helper";
export default { async fetch(req: Request) { return new Response(greet(new URL(req.url).searchParams.get("id"))); } };
