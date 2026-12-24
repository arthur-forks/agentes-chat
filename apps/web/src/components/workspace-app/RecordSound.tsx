import { APP_RECORDING_MS } from "@agenteschat/adapters/app-guards";
import { useAppPicks } from "@agenteschat/client/lib/app-picker";
import { asRecorded, type Recorded, recordingAsk, recordingName } from "@agenteschat/client/lib/app-recorder";
import type { AppRecorded } from "@agenteschat/client/lib/workspace-app-bridge";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Notice,
  useVoiceRecorder,
  type VoiceNotice,
  VoiceTakeRow,
} from "@agenteschat/ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useInCall } from "@/calls/CallProvider";
import { useOrg } from "@/components/org-context";
import { useLeaveGuard } from "@/lib/leave-guard";
import { useToast } from "@/lib/toast";
import { voiceNoticeOf } from "@/lib/voice-notice";
import { PickedRow } from "./PickedRow";
import "./record-sound.css";

/** The clock counts down over the last seconds. */
const COUNTDOWN_S = 15;

/**
 * What a person says to an app from its page (ADR 0415 §5), with the chat's own recorder. The microphone opens as they
 * press "Record" here, and not on the page, which may call its button anything. Nothing is sent, and the page learns
 * nothing, before they add it.
 */
export function RecordSound({
  app,
  to,
  onDone,
}: {
  app: { id: string; name: string };
  /** What stands for the folder it goes to. */
  to: string;
  /** What the app has now, or null where they gave it nothing. */
  onDone: (files: AppRecorded[] | null) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [ask] = useState(() => recordingAsk(to));
  const takes = useRef<Recorded[]>([]);
  const picks = useAppPicks(org.id, app.id, ask, (files) => onDone(asRecorded(files, takes.current)));
  const [item] = picks.items;
  const hasFailed = item?.status === "failed";
  const isGoing = item !== undefined && !hasFailed;

  const [notice, setNotice] = useState<VoiceNotice | null>(null);
  const wave = useRef<HTMLCanvasElement>(null);
  const rec = useVoiceRecorder(
    {
      keepsAt: APP_RECORDING_MS,
      // Enter, Space and Esc are the dialog's and its buttons'.
      onKey: () => true,
      onNotice: setNotice,
      onTake: ({ blob, contentType, durationMs }) => {
        takes.current = [{ size: blob.size, durationMs }];
        picks.choose([new File([blob], recordingName(contentType), { type: contentType })]);
        picks.start();
      },
    },
    wave,
  );
  const isPaused = rec.phase === "paused";
  const inCall = useInCall();
  // One thing has the microphone at a time: what was said until the call stays, to be heard and added.
  const { togglePause } = rec;
  useEffect(() => {
    if (inCall && rec.phase === "rec") togglePause();
  }, [inCall, rec.phase, togglePause]);
  useLeaveGuard(rec.active || isGoing);
  // Gone with the page (a call answered, a link followed): it says what became of what they said.
  const toast = useToast();
  const gone = useRef(() => {});
  gone.current = () => rec.active && toast.show(t("voice.deleted"));
  useEffect(() => () => void gone.current(), []);

  const close = () => {
    rec.discard();
    picks.cancel();
  };
  const start = () => {
    setNotice(null);
    rec.start();
  };
  const left = Math.ceil(APP_RECORDING_MS / 1000) - rec.seconds;
  const isLongest = rec.isOver && left <= 1;
  const said = notice && voiceNoticeOf(t, notice);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && close()}
      title={t("workspaceApps.recorder.title", { name: app.name })}
      closeLabel={t("common.close")}
      closeDisabled={picks.stage === "adding"}
      unsaved={rec.active || item !== undefined}
      size="sm"
    >
      <DialogBody>
        <div className="record-sound">
          <p>{t("workspaceApps.recorder.who", { name: app.name })}</p>
          {item ? (
            <ul className="drive-uploads__list">
              <PickedRow item={item} />
            </ul>
          ) : rec.active ? (
            <>
              <VoiceTakeRow
                rec={rec}
                wave={wave}
                labels={{
                  recording: t("voice.recording"),
                  listen: t("voice.listen"),
                  stopListening: t("voice.stopListening"),
                }}
              >
                {rec.phase === "rec" && left <= COUNTDOWN_S && (
                  <span className="ac-composer__voice-hint" data-left>
                    {t("voice.left", { seconds: left })}
                  </span>
                )}
              </VoiceTakeRow>
              <div className="record-sound__acts">
                {!rec.isOver && (
                  <Button icon={isPaused ? "mic" : "pause"} disabled={isPaused && inCall} onClick={togglePause}>
                    {t(isPaused ? "voice.resume" : "voice.pause")}
                  </Button>
                )}
                <Button icon="trash" onClick={rec.discard}>
                  {t("voice.discard")}
                </Button>
              </div>
            </>
          ) : (
            <div className="record-sound__acts">
              <Button icon="mic" loading={rec.phase === "starting"} disabled={inCall} onClick={start}>
                {t("voice.record")}
              </Button>
            </div>
          )}
          {rec.isOver && !item && (
            <Notice>{t(isLongest ? "workspaceApps.recorder.longest" : "workspaceApps.recorder.lost")}</Notice>
          )}
          {inCall && !item && <Notice>{t("workspaceApps.recorder.inCall")}</Notice>}
          {said && !item && (
            <Notice
              tone={notice === "asking" ? "neutral" : "warn"}
              action={
                said.way && (
                  <Button size="sm" onClick={said.way.run}>
                    {said.way.label}
                  </Button>
                )
              }
            >
              {said.text}
            </Notice>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button stops={isGoing && picks.stage !== "adding"} onClick={close}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="primary"
          loading={isGoing}
          disabled={!rec.active && !hasFailed}
          onClick={() => {
            setNotice(null);
            if (hasFailed) picks.start();
            else void rec.send();
          }}
        >
          {t(hasFailed ? "common.retry" : "workspaceApps.recorder.add")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
