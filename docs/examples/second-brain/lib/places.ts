/** The places the brain reads. Another channel is another line here, and a Need by the same name in `index.ts`. */
import { AppError, type Ctx, PlatformError } from "@agenteschat/app";

/** What people read each channel as: the app is told no channel's own name. */
export const CHANNELS = { team: "Team talk", decisions: "Decisions" } as const;
export const SHELVES = { papers: "Files", handbook: "Wiki" } as const;

export type Channel = keyof typeof CHANNELS;
export type Shelf = keyof typeof SHELVES;
export const channels = Object.keys(CHANNELS) as Channel[];
export const shelves = Object.keys(SHELVES) as Shelf[];
export const isChannel = (need: string): need is Channel => need in CHANNELS;
export const isShelf = (need: string): need is Shelf => need in SHELVES;

/** Why a channel can't be read by anybody here now. */
export type Shut = "private" | "gone" | "taken_back";
export const whyShut = (error: unknown): Shut | null => {
  if (!(error instanceof PlatformError) || error.code !== "not_bound") return null;
  return error.reason === "private" || error.reason === "gone" ? error.reason : "taken_back";
};

/** How each channel stands for this person, asked of the workspace each time: who may read one changes any day. */
export async function standing(ctx: Ctx, person: string): Promise<Record<Channel, "open" | "not_theirs" | Shut>> {
  const all = await Promise.all(
    channels.map(async (need) => {
      try {
        return [need, (await ctx.workspace.canSee(person, { need })) ? "open" : "not_theirs"] as const;
      } catch (error) {
        const why = whyShut(error);
        if (!why) throw error;
        return [need, why] as const;
      }
    }),
  );
  return Object.fromEntries(all) as Record<Channel, "open" | "not_theirs" | Shut>;
}

/** Whoever asks, with the channels they may read themselves. What comes of any other is never shown to them. */
export type Asker = { id: string; reads: Channel[] };
export async function asker(ctx: Ctx): Promise<Asker> {
  const { person } = ctx.caller;
  // An agent that works for nobody, or a schedule: whose eyes would it be for?
  if (!person) throw new AppError("nobody_asked", "The brain answers a person, or an agent that works for one.");
  const how = await standing(ctx, person.id);
  return { id: person.id, reads: channels.filter((need) => how[need] === "open") };
}
