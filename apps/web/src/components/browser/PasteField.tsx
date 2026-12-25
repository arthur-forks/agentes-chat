import type { Ref } from "react";
import "./paste-field.css";

/** Where the browser's own paste lands for a moment, on a page that is a picture: what is pasted comes with its event. */
export const PasteField = ({ ref }: { ref: Ref<HTMLTextAreaElement> }) => (
  <textarea ref={ref} className="brw-paste" tabIndex={-1} aria-hidden="true" />
);
