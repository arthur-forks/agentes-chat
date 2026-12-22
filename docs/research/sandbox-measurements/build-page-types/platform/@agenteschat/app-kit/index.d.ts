// A stand-in for the types-only package that describes the App kit (ADR 0410).
export * from "./parts";
export * from "./hooks";
/** The app's own tools by path. Empty here: the build fills it, from the source or from the Declaration. */
export interface PageTools {}
