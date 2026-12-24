import { useApi } from "@agenteschat/client";
import type { AppBridgeHost, SoundNow } from "@agenteschat/client/lib/workspace-app-bridge";
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { inCall } from "@/lib/audio-mode";
import { appHeaders, readCookie } from "@/lib/auth";
import { useToast } from "@/ui";
import { useOrgId } from "../shared/hooks";
import {
  lengthOf,
  placeOf,
  playingId,
  seekPlayback,
  startingId,
  startPlayback,
  stopPlayback,
  subscribePlace,
  subscribePlayback,
} from "../voice/playback";

/** How often the page hears where its sound is, as often as a browser says it. */
const EVERY_MS = 250;

/**
 * Plays an app's sounds for its page (ADR 0415 §5), as the person who looks and in the one player of the chat's voices.
 * `asked`: the person pressed in the page just now. `tell` says to the page how it goes.
 */
export function usePageSound(
  app: { id: string; name: string },
  asked: () => boolean,
  tell: (sound: SoundNow) => void,
): { sound: AppBridgeHost["sound"]; stop: () => void } {
  const { t } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const toast = useToast();
  const said = useRef(tell);
  said.current = tell;
  /** The page's last sound, until it ends or the page goes. `leave`: it is heard no more. */
  const now = useRef<{ id: string; length: () => number; pause: () => void; leave: () => void } | null>(null);

  const stop = useCallback(() => {
    if (!now.current) return;
    const { id, leave } = now.current;
    now.current = null;
    leave();
    // Also one paused from the phone's own controls, which would play it again with no page there.
    const playing = playingId() ?? startingId();
    if (playing === id || playing === null) stopPlayback();
  }, []);
  useEffect(() => stop, [stop]);

  const play = async (ref: string, at: number) => {
    const id = `app:${app.id}:${ref}`;
    stop();
    let known: number | null = null;
    const length = () => known ?? lengthOf(id);
    const isMine = () => now.current === mine;
    const say = (state: SoundNow["state"], place = placeOf(id) * length()) =>
      isMine() && said.current({ ref, state, at: place / 1000, length: length() > 0 ? length() / 1000 : null });
    const state = (): SoundNow["state"] =>
      startingId() === id ? "starting" : playingId() === id ? "playing" : "paused";
    let last = state();
    let next = 0;
    const leaves = [
      subscribePlayback(() => {
        if (state() === last) return;
        last = state();
        say(last);
      }),
      subscribePlace((moved) => {
        if (moved !== id || last !== "playing" || Date.now() < next) return;
        next = Date.now() + EVERY_MS;
        say(last);
      }),
    ];
    const mine = {
      id,
      length,
      pause: () => {
        if (state() !== "paused") return stopPlayback();
        // Not in the player yet: it never gets there.
        say("paused");
        stop();
      },
      leave: () => {
        for (const leave of leaves) leave();
      },
    };
    now.current = mine;
    say("starting", at * 1000);
    const failed = () => {
      say("failed");
      if (isMine()) stop();
    };
    try {
      const [ms, cookie] = await Promise.all([
        // Without it the sound still plays, from its start.
        api.workspaceApps.soundLength(orgId, app.id, ref).catch(() => null),
        readCookie(),
      ]);
      if (!isMine()) return;
      known = ms;
      const from = length() > 0 ? Math.min(1, (at * 1000) / length()) : 0;
      seekPlayback(id, from);
      await startPlayback({
        id,
        source: { uri: api.workspaceApps.fileUrl(orgId, app.id, ref), headers: appHeaders(cookie) },
        durationMs: known ?? 0,
        from,
        speed: 1,
        onEnd: () => say("ended"),
        onError: failed,
        nowPlaying: { title: app.name },
      });
    } catch {
      failed();
    }
  };

  return {
    stop,
    sound: ({ ref, to, at }) => {
      const mine = now.current?.id === `app:${app.id}:${ref}` ? now.current : null;
      if (to === "pause") return mine?.pause();
      if (!asked()) return;
      // A call holds the speaker: it plays once the call ends.
      if (inCall()) return toast({ title: t("mobile.phoneCall.voiceNoteWaits"), icon: "x" });
      if (!mine || playingId() !== mine.id) return void play(ref, at);
      if (mine.length() > 0) seekPlayback(mine.id, Math.min(1, (at * 1000) / mine.length()));
    },
  };
}
