import { useState } from "react";

/**
 * What stands in a person's tile (`.ac-avatar`) where there is no drawn portrait: their photo, or their initials. Apart
 * from `Avatar`, which brings the engines that draw portraits and agents with it, for where there is no room for them.
 */
export function PhotoOrInitials({ imageUrl, letters }: { imageUrl?: string | null | undefined; letters: string }) {
  // A photo that doesn't load (a picture hosted elsewhere that moved) shows the initials, never a broken image.
  const [broken, setBroken] = useState<string | null>(null);
  return imageUrl && broken !== imageUrl ? (
    // No referrer: a photo hosted elsewhere (an outside surface's picture) learns nothing of the page showing it.
    <img
      src={imageUrl}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setBroken(imageUrl)}
    />
  ) : (
    <span className="ac-avatar__initials">{letters}</span>
  );
}
