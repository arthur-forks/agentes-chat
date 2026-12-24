import { useApi } from "@agenteschat/client";
import {
  extensionOf,
  fileIcon,
  formatBytes,
  isOfficePreview,
  MAX_PREVIEW_BYTES,
  previewKind,
} from "@agenteschat/client/lib/files";
import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FlatList, type LayoutChangeEvent, StyleSheet, View } from "react-native";
import { usePanGesture } from "react-native-gesture-handler";
import { PdfUtil, PdfView } from "react-native-pdf-light";
import { appHeaders, useSessionCookie } from "@/lib/auth";
import { Button, EmptyState, PressScale, SCREEN_X } from "@/ui";
import { SPACE } from "@/ui/rhythm";
import { iconOf } from "../files/file-row";
import { PageBones } from "../files/PageBones";
import { PDF_GAP, pdfLayout, readablePages } from "../files/pdf";
import { appFileCopy } from "../files/source";
import { ViewerVideo } from "../files/VideoPlayer";
import { ZoomPicture } from "../files/ZoomPicture";
import type { Size } from "../files/zoom";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useOrgId } from "../shared/hooks";
import { PushedHeader } from "../shared/parts";
import { VoiceClip } from "../voice/VoiceMessage";
import { type HeldFile, heldFile, useSaveAppFile } from "./page-files";

/**
 * A file an app's page showed (ADR 0415 §6): pictures, videos, sounds and PDFs in the product's own viewers. Anything
 * else, an SVG and an HTML file among them, only downloads.
 */
export function AppFileScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const save = useSaveAppFile();
  const [file] = useState(() => heldFile(id));
  // Opened again after the app was closed: the page that showed it is gone.
  if (!file)
    return (
      <View style={[styles.fill, { backgroundColor: c.bg }]}>
        <PushedHeader title="" />
        <EmptyState size="page" icon="info" title={t("errors.said.gone")} />
      </View>
    );
  const download = () => void save(file.app.id, file.ref, file);
  return (
    <View style={[styles.fill, { backgroundColor: c.bg }]}>
      <PushedHeader
        title={file.name}
        {...(opensHere(file)
          ? {
              actions: [
                { icon: "down", sf: "square.and.arrow.down", label: t("artifacts.download"), onPress: download },
              ],
            }
          : {})}
      />
      <Shown file={file} onDownload={download} />
    </View>
  );
}

/** By its type alone: a name is the app's word for it. */
const viewerOf = ({ type }: HeldFile) => {
  const kind = previewKind(type);
  return kind === null || isOfficePreview(kind) || kind === "page" ? null : kind;
};
const plays = (kind: ReturnType<typeof viewerOf>) => kind === "video" || kind === "audio";
/** Whether there is more to see of it than a card: one played in parts, or small enough to read whole. */
const opensHere = (file: HeldFile) => {
  const kind = viewerOf(file);
  return kind !== null && (plays(kind) || file.size <= MAX_PREVIEW_BYTES);
};

function Shown({ file, onDownload }: { file: HeldFile; onDownload: () => void }) {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const cookie = useSessionCookie();
  const [cannotPlay, setCannotPlay] = useState(false);
  const { name, type, size, ref, app } = file;
  const kind = viewerOf(file);
  const url = api.workspaceApps.fileUrl(orgId, app.id, ref);
  const card = (why: string) => (
    <EmptyState
      size="page"
      icon={iconOf(fileIcon(name, type))}
      title={name}
      subtitle={`${[extensionOf(name).toUpperCase(), formatBytes(i18n.language, size)].filter(Boolean).join(" · ")}\n${why}`}
      action={<Button variant="secondary" icon="down" label={t("artifacts.download")} onPress={onDownload} />}
    />
  );
  if (cannotPlay) return card(t("files.previewFailed"));
  if (kind === null) return card(t("files.downloadOnly"));
  if (!opensHere(file)) return card(t("files.tooBigToPreview"));
  if (kind === "image" || kind === "pdf") return <Read url={url} file={file} kind={kind} />;
  if (cookie === undefined) return <PageBones />;
  const source = { uri: url, headers: appHeaders(cookie) };
  const onFailed = () => setCannotPlay(true);
  if (kind === "video") return <Video source={source} name={name} onFailed={onFailed} />;
  return (
    <View style={styles.sound}>
      <VoiceClip
        clipId={`app-file:${ref}`}
        source={() => source}
        peaks={NO_PEAKS}
        durationMs={0}
        onFailed={onFailed}
        nowPlaying={{ title: name, artist: app.name }}
      />
    </View>
  );
}
const NO_PEAKS: number[] = [];

/** A picture or a PDF, from a copy on the phone that goes with the next one. */
function Read({ url, file, kind }: { url: string; file: HeldFile; kind: "image" | "pdf" }) {
  const copy = useQuery({
    queryKey: ["app-file", file.app.id, file.ref],
    queryFn: async () => {
      const { uri } = await appFileCopy(url, file);
      const pages = kind === "pdf" ? await PdfUtil.getPageSizes(uri) : null;
      if (pages && !readablePages(pages)) throw new Error("invalid PDF pages");
      return { uri, pages };
    },
    staleTime: "static",
    gcTime: 0,
    retry: false,
  });
  if (copy.isError) return <LoadFailed size="page" onRetry={() => void copy.refetch()} />;
  if (!copy.data) return <PageBones />;
  const { uri, pages } = copy.data;
  return (
    <Stage black={!pages}>
      {(room) =>
        pages ? (
          <Pages uri={uri} pages={pages} width={room.width} />
        ) : (
          <Picture uri={uri} cacheKey={file.ref} room={room} onRetry={() => void copy.refetch()} />
        )
      }
    </Stage>
  );
}

/** The room under the bar, once it is known. */
function Stage({ black, children }: { black: boolean; children: (room: Size) => ReactNode }) {
  const c = useColors();
  const [room, setRoom] = useState<Size | null>(null);
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
    setRoom({ width: layout.width, height: layout.height });
  return (
    <View style={[styles.fill, { backgroundColor: black ? "#000" : c.grouped }]} onLayout={measure}>
      {room ? children(room) : null}
    </View>
  );
}

function Picture({ uri, cacheKey, room, onRetry }: { uri: string; cacheKey: string; room: Size; onRetry: () => void }) {
  // It closes by the bar's own way back, not by a pull.
  const pull = usePanGesture({ enabled: false });
  return (
    <ZoomPicture
      source={{ uri }}
      cacheKey={cacheKey}
      screen={room}
      pull={pull}
      enabled
      active
      onTap={nothing}
      onZoom={nothing}
      onRetry={onRetry}
    />
  );
}
const nothing = () => {};

function Pages({ uri, pages, width }: { uri: string; pages: Parameters<typeof pdfLayout>[0]; width: number }) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const wide = Math.max(1, width - SCREEN_X * 2);
  const sheets = pdfLayout(pages, wide);
  if (failed) return <LoadFailed size="page" onRetry={() => setFailed(false)} />;
  return (
    <FlatList
      key={wide}
      data={sheets}
      keyExtractor={({ index }) => String(index)}
      getItemLayout={(_, i) => sheets[i]}
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      windowSize={5}
      contentContainerStyle={styles.pages}
      renderItem={({ item }) => (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={t("mobile.files.talk.pdfPage", { page: item.index + 1, count: sheets.length })}
          style={[styles.page, { width: wide, height: item.height }]}
        >
          <PdfView
            source={uri}
            page={item.index}
            resizeMode="contain"
            style={{ width: wide, height: item.height }}
            onError={() => setFailed(true)}
          />
        </View>
      )}
    />
  );
}

function Video({
  source,
  name,
  onFailed,
}: {
  source: { uri: string; headers: Record<string, string> };
  name: string;
  onFailed: () => void;
}) {
  const tapped = useRef<(() => void) | null>(null);
  return (
    <Stage black>
      {(room) => (
        <ViewerVideo
          source={source}
          name={name}
          startAt={0}
          autoPlay
          poster={null}
          onFailed={onFailed}
          tapRef={tapped}
          barWidth={room.width - SCREEN_X * 2}
          layout={(surface, controls) => (
            <View style={room}>
              <PressScale to={1} haptic={false} onPress={() => tapped.current?.()} style={room}>
                {surface}
              </PressScale>
              {controls}
            </View>
          )}
        />
      )}
    </Stage>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sound: { paddingHorizontal: SCREEN_X, paddingTop: SPACE[4] },
  pages: { paddingTop: PDF_GAP },
  // A page as paper reads: white whatever the theme.
  page: { alignSelf: "center", marginBottom: PDF_GAP, backgroundColor: "#fff" },
});
