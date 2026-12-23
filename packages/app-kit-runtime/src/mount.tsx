import type { ComponentType } from "react";
import { createRoot } from "react-dom/client";
import type { PageHost } from "./host";
import { KitPage } from "./page";

/** Draws an app's page in `element`, with its host around it, until the returned function is called. */
export function mount(Page: ComponentType, host: PageHost, element: Element): () => void {
  const root = createRoot(element);
  root.render(
    <KitPage host={host}>
      <Page />
    </KitPage>,
  );
  return () => root.unmount();
}
