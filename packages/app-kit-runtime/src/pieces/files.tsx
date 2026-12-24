import type { IconName } from "@agenteschat/app-kit";
import type * as Kit from "@agenteschat/app-kit/files";
import type { AddedFile, RecordedFile, ShownFile } from "@agenteschat/app-kit/files";
import { Button, cx, Icon } from "@agenteschat/ui";
import { type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react";
import { useLocale } from "../hooks";
import { useLive, usePage } from "../page";
import { usePicture, useSoundLength } from "../pictures";
import { press } from "../refusal";

const PICTURE = /^image\/(png|jpeg|webp)$/;
/** What the product's viewer shows (ADR 0415 §6), as `previewKind` of the apps has it. Anything else only downloads. */
const SHOWN = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime)|application\/pdf)$/;
const HEARD = /^audio\/(mpeg|mp[34]|x-m4a|aac|x-wav|wave?|ogg|opus|webm|(x-)?flac)$/;

const iconOf = (type: string): IconName => {
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "volume";
  if (/zip|compressed/.test(type)) return "archive";
  if (/csv|spreadsheet|excel/.test(type)) return "table";
  return type === "application/pdf" || type.startsWith("text/") ? "document" : "file";
};

/** The box a picture is drawn in and the small picture it asks for, by its size on the page. */
const SIZES = {
  sm: { width: 96, box: null },
  md: { width: 480, box: [320, 240] },
  lg: { width: 960, box: [760, 560] },
} as const;

/** As wide as fits its box, never past its real size: known before it comes, so nothing moves when it does. */
function shapeOf(file: ShownFile, box: readonly [number, number] | null) {
  if (!box) return undefined;
  const { width = 4, height = 3 } = file;
  const isKnown = file.width !== undefined && file.height !== undefined;
  // A strip or a column of a picture keeps room enough to be seen and pressed.
  const ratio = Math.min(6, Math.max(1 / 3, width / Math.max(1, height)));
  const wide = Math.min(box[0], box[1] * ratio, isKnown ? Math.max(48, width) : box[0]);
  return { width: Math.round(wide), aspectRatio: ratio };
}

const useOpen = (file: ShownFile | null) => {
  const { host } = usePage();
  const ref = file?.ref ?? null;
  return {
    canOpen: ref !== null && (SHOWN.test(file?.type ?? "") || HEARD.test(file?.type ?? "")),
    open: () => ref !== null && host.file(ref, "open"),
    download: () => ref !== null && host.file(ref, "download"),
    ref,
  };
};

export const Image: typeof Kit.Image = ({ file, label, size = "md", className }) => {
  const { say } = usePage();
  const { width, box: room } = SIZES[size] ?? SIZES.md;
  const { ref, canOpen, open, download } = useOpen(file);
  const { box, picture } = usePicture(file && PICTURE.test(file.type) ? ref : null, width);
  const name = file ? (label ?? file.name) : say("gone");
  return (
    <button
      ref={box}
      type="button"
      className={cx("app-image", `app-image--${size}`, className)}
      style={file && picture !== null ? shapeOf(file, room) : undefined}
      aria-label={name}
      aria-busy={picture === undefined || undefined}
      disabled={ref === null}
      onClick={canOpen ? open : download}
    >
      {picture ? (
        <img src={picture} alt="" draggable={false} />
      ) : (
        picture === null && (
          <>
            <Icon name={file ? iconOf(file.type) : "eyeOff"} size={size === "sm" ? 16 : 20} />
            {size !== "sm" && <span>{name}</span>}
          </>
        )
      )}
    </button>
  );
};

const UNITS = ["byte", "kilobyte", "megabyte"] as const;
function sizeIn(language: string, bytes: number): string {
  const step = Math.min(2, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  const value = bytes / 1024 ** step;
  return new Intl.NumberFormat(language, {
    style: "unit",
    unit: UNITS[step],
    unitDisplay: step === 0 ? "long" : "short",
    maximumFractionDigits: step === 0 || value >= 10 ? 0 : 1,
  }).format(value);
}

export const File: typeof Kit.File = ({ file, meta, actions, className }) => {
  const { say } = usePage();
  const { language } = useLocale();
  const { ref, canOpen, open, download } = useOpen(file);
  const ending = /\.(\w{1,8})$/.exec(file?.name ?? "")?.[1]?.toUpperCase();
  const about = file && [ending, file.size === null ? null : sizeIn(language, file.size)].filter(Boolean).join(" · ");
  return (
    <div className={cx("ac-list__row app-file", className)}>
      {file ? (
        <span className="app-file__main">
          {PICTURE.test(file.type) ? (
            <Image file={file} size="sm" />
          ) : (
            <span className="app-file__kind">
              <Icon name={iconOf(file.type)} size={16} />
            </span>
          )}
          <span className="app-file__text">
            <span className="ac-captop">{file.name}</span>
            {(meta ?? about) && <span className="app-file__meta">{meta ?? about}</span>}
          </span>
        </span>
      ) : (
        <span className="app-file__gone ac-iconline">
          <Icon name="eyeOff" size={16} />
          <span className="app-file__text">
            <span>{say("gone")}</span>
            {meta && <span className="app-file__meta">{meta}</span>}
          </span>
        </span>
      )}
      {(ref !== null || actions) && (
        <span className="app-file__acts">
          {actions}
          {canOpen && (
            <Button size="sm" onClick={open} aria-label={`${say("open")}: ${file?.name}`}>
              {say("open")}
            </Button>
          )}
          {ref !== null && (
            <Button size="sm" icon="download" onClick={download} aria-label={`${say("download")}: ${file?.name}`}>
              {canOpen ? undefined : say("download")}
            </Button>
          )}
        </span>
      )}
    </div>
  );
};

/** As the product's own players say a time. */
const clock = (seconds: number) => {
  const whole = Math.round(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

export const Sound: typeof Kit.Sound = ({ file, ...rest }) =>
  file && file.ref !== null && HEARD.test(file.type) ? (
    <Player file={file} sound={file.ref} {...rest} />
  ) : (
    <File file={file} className={cx("app-sound__none", rest.className)} />
  );

function Player({
  file,
  sound,
  label = file.name,
  className,
}: { file: ShownFile; sound: string } & Omit<Kit.SoundProps, "file">) {
  const { host, say } = usePage();
  const { box, length: known } = useSoundLength(sound);
  const now = useLive("sound");
  /** What it was asked to play with: a Watch brings the file a new `ref` while the sound goes on under the old one. */
  const [asked, setAsked] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const mine = now && now.ref === asked ? now : null;
  useEffect(() => {
    if (mine) setAt(mine.state === "ended" ? 0 : mine.at);
  }, [mine]);
  const [moved, setMoved] = useState<number | null>(null);
  const length = known ?? mine?.length ?? null;
  const isOn = mine?.state === "playing" || mine?.state === "starting";
  const place = Math.min(moved ?? at, length ?? Number.POSITIVE_INFINITY);

  const play = (from: number) => {
    // One that goes on under the reference it has is moved there, and not begun again.
    const ref = (isOn && asked) || sound;
    setAsked(ref);
    host.sound({ ref, to: "play", at: from });
  };
  const slider = useRef<HTMLInputElement>(null);
  const settle = useRef(() => {});
  settle.current = () => {
    if (moved === null) return;
    setAt(moved);
    setMoved(null);
    if (isOn) play(moved);
  };
  // Once it is let go: React's own `onChange` hears every step of the way there.
  useEffect(() => {
    const onSettled = () => settle.current();
    const input = slider.current;
    input?.addEventListener("change", onSettled);
    return () => input?.removeEventListener("change", onSettled);
  }, []);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a player's controls, named as one
    <div ref={box} role="group" aria-label={label} className={cx("app-sound", className)}>
      <div className="app-sound__bar">
        <Button
          iconOnly
          icon={isOn ? "pause" : "play"}
          aria-label={`${say(isOn ? "pause" : "play")}: ${label}`}
          aria-busy={mine?.state === "starting" || undefined}
          onClick={() => (isOn && asked ? host.sound({ ref: asked, to: "pause" }) : play(place))}
        />
        <input
          ref={slider}
          type="range"
          className="app-sound__line"
          aria-label={say("position")}
          aria-valuetext={clock(place)}
          min={0}
          max={length ?? 1}
          step={0.1}
          value={length === null ? 0 : place}
          disabled={length === null}
          style={{ "--played": length ? place / length : 0 } as CSSProperties}
          onChange={(event) => setMoved(Number(event.target.value))}
        />
        <span className="app-sound__time">{clock(isOn || place > 0 ? place : (length ?? 0))}</span>
      </div>
      {mine?.state === "failed" && (
        <div className="app-sound__failed" role="alert">
          <span className="ac-iconline">
            <Icon name="alert" size={16} />
            <span>{say("cantPlay")}</span>
          </span>
          <Button
            size="sm"
            icon="download"
            aria-label={`${say("download")}: ${file.name}`}
            onClick={() => host.file(sound, "download")}
          >
            {say("download")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The pickers on the page, the last one drawn first: what is pasted goes to one of them. */
const pickers: ((files: globalThis.File[]) => void)[] = [];
const carried = (data: DataTransfer | null) => [...(data?.files ?? [])];
const hasFiles = (data: DataTransfer | null) => data?.types.includes("Files") ?? false;

function onPaste(event: ClipboardEvent) {
  const files = carried(event.clipboardData);
  const take = pickers.at(-1);
  // Words copied from a document bring a picture of themselves along: those are for the field they are pasted in.
  if (!take || files.length === 0 || event.clipboardData?.types.includes("text/plain")) return;
  event.preventDefault();
  take(files);
}
/** A file let go beside the picker would take the frame's place, and close the page. */
function keepOut(event: Event) {
  if (hasFiles((event as globalThis.DragEvent).dataTransfer)) event.preventDefault();
}

export const FilePicker: typeof Kit.FilePicker = ({ to, max = 10, title, disabled, onAdd, className }) => {
  const { host, say } = usePage();
  const isPaused = useLive("standing").state === "paused";
  const [over, setOver] = useState(false);
  const [asking, setAsking] = useState(false);
  const off = isPaused || disabled || to === null;
  const ask = async (files: globalThis.File[] = []) => {
    if (off || asking) return;
    setAsking(true);
    const answer = await host.files({ type: "pick", to, most: max }, files);
    setAsking(false);
    const added = answer.ok ? (answer.value as AddedFile[] | null) : null;
    if (added?.length) press(() => onAdd(added));
  };
  const last = useRef(ask);
  last.current = ask;
  useEffect(() => {
    if (off) return;
    const take = (files: globalThis.File[]) => void last.current(files);
    if (pickers.push(take) === 1) {
      document.addEventListener("paste", onPaste);
      window.addEventListener("dragover", keepOut);
      window.addEventListener("drop", keepOut);
    }
    return () => {
      pickers.splice(pickers.indexOf(take), 1);
      if (pickers.length > 0) return;
      document.removeEventListener("paste", onPaste);
      window.removeEventListener("dragover", keepOut);
      window.removeEventListener("drop", keepOut);
    };
  }, [off]);
  const hover = (now: boolean) => (event: DragEvent) => {
    if (!off && hasFiles(event.dataTransfer)) setOver(now);
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: what is dropped on it can be chosen with its button too
    <div
      className={cx("app-picker", className)}
      data-over={over || undefined}
      onDragEnter={hover(true)}
      onDragOver={hover(true)}
      onDragLeave={hover(false)}
      onDrop={(event) => {
        setOver(false);
        void ask(carried(event.dataTransfer));
      }}
    >
      <Button
        icon={isPaused ? "lock" : "upload"}
        wrap
        disabled={off}
        loading={asking}
        aria-description={isPaused ? say("paused") : undefined}
        onClick={() => void ask()}
      >
        {title ?? say("chooseFiles")}
      </Button>
      {isPaused ? (
        <span className="app-picker__line">{say("paused")}</span>
      ) : (
        <span className="app-picker__line app-picker__drop">{say("orDrop")}</span>
      )}
    </div>
  );
};

export const Recorder: typeof Kit.Recorder = ({ to, title, disabled, onAdd, className }) => {
  const { host, say } = usePage();
  const isPaused = useLive("standing").state === "paused";
  const [asking, setAsking] = useState(false);
  const ask = async () => {
    if (to === null) return;
    setAsking(true);
    const answer = await host.files({ type: "record", to });
    setAsking(false);
    for (const file of (answer.ok && (answer.value as RecordedFile[] | null)) || []) press(() => onAdd(file));
  };
  return (
    <div className={cx("app-recorder", className)}>
      <Button
        icon={isPaused ? "lock" : "mic"}
        wrap
        disabled={isPaused || disabled || to === null}
        loading={asking}
        aria-description={isPaused ? say("paused") : undefined}
        onClick={() => void ask()}
      >
        {title ?? say("record")}
      </Button>
      {isPaused && <span className="app-picker__line">{say("paused")}</span>}
    </div>
  );
};
