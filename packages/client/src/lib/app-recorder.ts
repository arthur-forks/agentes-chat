/** A recording a person makes for an app from its page (ADR 0415 §5), the half the web and the phone share. */
import type { WorkspaceAppAddedFile } from "../api/types";
import type { AppPick, AppRecorded } from "./workspace-app-bridge";

const ENDINGS: Record<string, string> = { "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/webm": "webm" };
/** The name it goes by: the server puts a number in it where the app has one like it. */
export const recordingName = (contentType: string) => `recording.${ENDINGS[contentType] ?? "m4a"}`;

/** What is asked of the upload that takes it to the folder `to` stands for: every part of it, where it is in several. */
export const recordingAsk = (to: string): AppPick => ({ to, most: Number.POSITIVE_INFINITY, files: [] });

/** What was recorded and how long it is, as counted while recording. */
export interface Recorded {
  size: number;
  durationMs: number;
}
/** What the page hears of. After a Cancel only some of them may be there: each is told by its size. */
export const asRecorded = (files: WorkspaceAppAddedFile[] | null, takes: readonly Recorded[]): AppRecorded[] | null =>
  files?.map((file) => {
    const { durationMs = 0 } = takes.find(({ size }) => size === file.size) ?? {};
    return { ...file, seconds: Math.round(durationMs / 100) / 10 };
  }) ?? null;
