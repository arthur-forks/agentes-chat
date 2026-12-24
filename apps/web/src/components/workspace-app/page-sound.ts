import type { SoundNow } from "@agenteschat/app-kit-runtime/host";
import type { AppBridgeHost } from "@agenteschat/client/lib/workspace-app-bridge";
import { claimPlayback, joinSound, soundElement, soundFailed } from "@agenteschat/ui";
import { useCallback, useEffect, useRef } from "react";
import { useApi } from "@/api/context";
import { useOrg } from "@/components/org-context";

/** The page's sound that plays, or stopped last: where it plays from, and how to leave it. */
interface Playing {
  src: string;
  audio: HTMLAudioElement;
  tell: (state?: SoundNow["state"]) => void;
  leave: () => void;
}

/**
 * Plays an app's sounds for its page (ADR 0415 §5), as the person who looks and in the player the chat's own play in: one
 * at a time in the whole app. `tell` says to the page how it goes.
 */
export function usePageSound(app: { id: string }, pressedInside: () => boolean, tell: (sound: SoundNow) => void) {
  const { org } = useOrg();
  const api = useApi();
  const now = useRef<(Playing & { ref: string }) | null>(null);
  const said = useRef(tell);
  said.current = tell;

  const stop = useCallback(() => {
    now.current?.leave();
    now.current = null;
  }, []);
  useEffect(() => stop, [stop]);

  const begin = (ref: string): Playing => {
    const src = api.workspaceApps.fileUrl(org.id, app.id, ref);
    const events = new AbortController();
    let isOver = false;
    const say = (state: SoundNow["state"]) => {
      const { currentTime: at, duration } = playing.audio;
      if (!isOver) said.current({ ref, state, at, length: Number.isFinite(duration) ? duration : null });
    };
    const left = joinSound(src, {
      change: () => {},
      failed: () => {
        say("failed");
        if (now.current === entry) stop();
      },
    });
    const { audio, stop: pause } = soundElement(src);
    const playing: Playing = {
      src,
      audio,
      tell: (state) => {
        if (state === "starting") claimPlayback(pause);
        say(state ?? (audio.paused ? "paused" : "playing"));
      },
      leave: () => {
        isOver = true;
        events.abort();
        left();
      },
    };
    const entry = { ...playing, ref };
    now.current = entry;
    const { signal } = events;
    for (const event of ["playing", "timeupdate", "seeked", "durationchange"])
      audio.addEventListener(event, () => audio.ended || playing.tell(), { signal });
    audio.addEventListener("pause", () => audio.ended || say("paused"), { signal });
    audio.addEventListener("ended", () => say("ended"), { signal });
    return entry;
  };

  const sound: AppBridgeHost["sound"] = ({ ref, to, at }) => {
    if (to === "pause") {
      if (now.current?.ref === ref) now.current.audio.pause();
      return;
    }
    if (!pressedInside()) return;
    if (now.current?.ref !== ref) stop();
    const { src, audio, tell } = now.current ?? begin(ref);
    if (Math.abs(audio.currentTime - at) > 0.05) audio.currentTime = at;
    if (!audio.paused) return;
    tell("starting");
    audio.play().catch((error: unknown) => {
      // A pause before it started is no failure.
      if ((error as { name?: string } | null)?.name !== "AbortError") soundFailed(src, audio);
    });
  };
  return { sound, stop };
}
