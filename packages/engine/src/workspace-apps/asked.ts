/** What the shapes of what an app's code asks share. A leaf: they are made as their modules load, whichever loads first. */
import { APP_PAGE_ROUTE_CHARS } from "@agenteschat/adapters";
import { z } from "zod";

/** PostgreSQL keeps no NUL, and half of a pair is no letter. */
export const isKept = (text: string) => !text.includes("\0") && Buffer.from(text).toString() === text;
export const word = (most: number) => z.string().min(1).max(most).refine(isKept);
/** A path inside the app: no address a browser would read as another host's, and none that climbs out of it. */
export const link = word(APP_PAGE_ROUTE_CHARS)
  .regex(/^\/(?!\/)[^\\\p{Cc}]*$/u)
  .refine((path) => !/\/(\.|%2e){1,2}(\/|$)/i.test(path.replace(/[?#].*$/, "")));
export const nth = z.number().int().min(0).optional();
