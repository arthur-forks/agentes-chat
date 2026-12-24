/** A recording a person makes for an app from its page (ADR 0415 §5), the half the web and the phone share. */
import type { WorkspaceAppAddedFile } from "../api/types";
import type { AppPick, AppRecorded } from "./workspace-app-bridge";

const ENDINGS: Record<string, string> = { "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/webm": "webm" };
/** The name it goes by: the server puts a number in it where the app has one like it. */
export const recordingName = (contentType: string) => `recording.${ENDINGS[contentType] ?? "m4a"}`;

/** What is asked of the upload that takes it to the folder `to` stands for. */
export const recordingAsk = (to: string): AppPick => ({ to, most: 10, files: [] });

/** What the page hears of. `durations`: as they were counted while recording, in the same order. */
export const asRecorded = (files: WorkspaceAppAddedFile[] | null, durations: readonly number[]): AppRecorded[] | null =>
  files?.map((file, i) => ({ ...file, seconds: Math.round((durations[i] ?? 0) / 100) / 10 })) ?? null;
