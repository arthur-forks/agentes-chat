import type { WorkspaceAppFileAbout } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  fileIcon,
  formatBytes,
  isOfficePreview,
  MAX_PREVIEW_BYTES,
  previewKind,
  previewType,
} from "@agenteschat/client/lib/files";
import { Button, DetailsDialog, KindMark, VideoPlayer, VoicePlayer } from "@agenteschat/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { useVoiceLabels } from "@/chat/ChatVoice";
import { FileCard, useVideoLabels } from "@/components/artifacts/FileView";
import { ImageZoom } from "@/components/artifacts/ImageZoom";
import { markColor } from "@/components/artifacts/kind-mark";
import { LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { objectUrls } from "@/lib/object-urls";
import { setVoiceSpeed, useVoiceSpeed } from "@/lib/voice-speed";

/** What stands for a file on an app's page, with what the server says it is. */
export interface AppFile extends WorkspaceAppFileAbout {
  ref: string;
}

/**
 * A file of an app's, opened from its page in the product's own viewer (ADR 0415 §6): pictures, videos, sounds and PDFs.
 * Anything else, an SVG and an HTML file among them, only downloads.
 */
export function AppFileView({
  app,
  file,
  onDownload,
  onClose,
}: {
  app: string;
  file: AppFile;
  onDownload: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const icon = fileIcon(file.name, file.type);
  return (
    <DetailsDialog
      open
      onOpenChange={(on) => !on && onClose()}
      size="xl"
      fill
      className="artifact-sheet artifact-sheet--image"
      closeLabel={t("artifacts.close")}
      title={file.name}
      icon={<KindMark color={markColor(icon)} icon={icon} size={32} />}
      subtitle={formatBytes(i18n.language, file.size)}
      actions={
        <Button size="sm" icon="download" onClick={onDownload}>
          {t("artifacts.download")}
        </Button>
      }
    >
      <div className="artifact-viewer artifact-viewer--single artifact-viewer--image">
        <div className="artifact-viewer__main">
          <Shown app={app} file={file} onDownload={onDownload} />
        </div>
      </div>
    </DetailsDialog>
  );
}

function Shown({ app, file, onDownload }: { app: string; file: AppFile; onDownload: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const videoLabels = useVideoLabels();
  const voiceLabels = useVoiceLabels();
  const speed = useVoiceSpeed();
  const [cannotPlay, setCannotPlay] = useState(false);
  // By its type alone: a name is the app's word for it.
  const kind = previewKind(file.type);
  const isRead = (kind === "image" || kind === "pdf") && file.size <= MAX_PREVIEW_BYTES;
  const { url, error } = useFileUrl(app, file, isRead);

  if ((kind === "video" || kind === "audio") && !cannotPlay) {
    const src = api.workspaceApps.fileUrl(org.id, app, file.ref);
    const onFailed = () => setCannotPlay(true);
    return kind === "video" ? (
      <div className="file-view file-view--image">
        <VideoPlayer variant="viewer" src={src} name={file.name} labels={videoLabels} onFailed={onFailed} />
      </div>
    ) : (
      <div className="file-view file-view--audio">
        <VoicePlayer
          size="lg"
          src={src}
          peaks={[]}
          durationMs={0}
          speed={speed}
          onSpeed={setVoiceSpeed}
          onFailed={onFailed}
          labels={voiceLabels}
        />
      </div>
    );
  }
  if (isRead && error === undefined)
    return kind === "image" ? (
      <div className="file-view file-view--image">
        <ImageZoom key={url} src={url} alt={t("files.imageAlt", { title: file.name })} />
      </div>
    ) : (
      <div className="file-view file-view--image">
        {url ? (
          <iframe className="file-view__pdf" src={url} title={t("files.pdfFrame", { title: file.name })} />
        ) : (
          <LoadingPage />
        )}
      </div>
    );
  const isMedia = kind !== null && !isOfficePreview(kind) && kind !== "page";
  const tooBig = (kind === "image" || kind === "pdf") && !isRead;
  const why =
    error !== undefined
      ? errorText(t, error, i18n.language)
      : t(tooBig ? "files.tooBigToPreview" : isMedia ? "files.previewFailed" : "files.downloadOnly");
  return (
    <div className="file-view">
      <FileCard name={file.name} contentType={file.type} size={file.size} why={why} onDownload={onDownload} />
    </div>
  );
}

/** A picture or a PDF, read whole into an address of exactly the type it is drawn as, never one the browser sniffs. */
function useFileUrl(app: string, { ref, type }: AppFile, isRead: boolean) {
  const { org } = useOrg();
  const api = useApi();
  const [read, setRead] = useState<{ url: string | null; error?: unknown }>({ url: null });
  useEffect(() => {
    if (!isRead) return;
    let made: string | null = null;
    let live = true;
    api.workspaceApps.fileBlob(org.id, app, ref).then(
      (blob) => {
        if (!live) return;
        made = objectUrls.create(new Blob([blob], { type: previewType(type) }));
        setRead({ url: made });
      },
      (error: unknown) => live && setRead({ url: null, error }),
    );
    return () => {
      live = false;
      if (made) objectUrls.revoke(made);
    };
  }, [api, org.id, app, ref, type, isRead]);
  return read;
}
