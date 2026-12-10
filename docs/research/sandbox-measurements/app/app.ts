import { z } from "zod";

const Input = z.object({ name: z.string().min(1), n: z.number().int() });
type Input = z.infer<typeof Input>;

export function handle(raw: unknown): { greeting: string; double: number } {
  const p: Input = Input.parse(raw);
  return { greeting: `hello ${p.name}`, double: p.n * 2 };
}

export default {
  async fetch(req: Request): Promise<Response> {
    const q = new URL(req.url).searchParams;
    try { return Response.json(handle({ name: q.get("name"), n: Number(q.get("n")) })); }
    catch (e) { return new Response("invalid: " + (e as Error).message.slice(0, 80), { status: 400 }); }
  },
};
