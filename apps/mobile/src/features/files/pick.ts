import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import type { LocalFile } from "./local-files";

/** Files a person picks on the phone, from each of the system's places. None picked is an empty list. */

const pickedAsset = (a: ImagePicker.ImagePickerAsset): LocalFile => ({
  uri: a.uri,
  name: a.fileName ?? (a.type === "video" ? "video.mp4" : "photo.jpg"),
  type: a.mimeType ?? (a.type === "video" ? "video/mp4" : "image/jpeg"),
  ...(a.fileSize ? { size: a.fileSize } : {}),
  // Its shape and length for its thumbnail in the field.
  ...(a.width > 0 && a.height > 0 ? { width: a.width, height: a.height } : {}),
  ...(a.type === "video" && a.duration ? { duration: a.duration / 1000 } : {}),
});

/** Null where the person doesn't let the app use the camera. */
export async function takePhoto(): Promise<LocalFile[] | null> {
  const { granted } = await ImagePicker.requestCameraPermissionsAsync();
  if (!granted) return null;
  const res = await ImagePicker.launchCameraAsync({ quality: 0.8 });
  return res.canceled ? [] : res.assets.map(pickedAsset);
}

export async function choosePhotos(most: number): Promise<LocalFile[]> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images", "videos"],
    quality: 0.8,
    // A video goes as 720p H.264 (iOS converts it as it is picked): the library's own (4K, HEVC) passed the
    // upload limit in seconds, and H.264 plays in every browser. Android hands the original, checked by size.
    videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
    allowsMultipleSelection: true,
    selectionLimit: Math.max(1, most),
    orderedSelection: true,
  });
  return res.canceled ? [] : res.assets.map(pickedAsset);
}

/** The copied picture, or null where there is none anymore. */
export async function pastedImage(): Promise<LocalFile | null> {
  const image = await Clipboard.getImageAsync({ format: "png" }).catch(() => null);
  if (!image) return null;
  const dir = new Directory(Paths.cache, "pasted", String(Date.now()));
  dir.create({ intermediates: true, idempotent: true });
  const file = new File(dir, "image.png");
  file.write(image.data.slice(image.data.indexOf(",") + 1), { encoding: "base64" });
  const { width, height } = image.size;
  return {
    uri: file.uri,
    name: file.name,
    type: "image/png",
    size: file.size,
    ...(width > 0 && height > 0 ? { width, height } : {}),
  };
}

export async function chooseFiles(): Promise<LocalFile[]> {
  const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: true });
  if (res.canceled) return [];
  return res.assets.map((a) => ({
    uri: a.uri,
    name: a.name,
    type: a.mimeType ?? "application/octet-stream",
    ...(a.size ? { size: a.size } : {}),
  }));
}
