# PROTOTYPE: workspace apps in the sidebar

Throwaway. Never merged. It answers one question: how do workspace apps look and sit in the sidebar and in the phone's
navigation?

Three variants on the sidebar's real story, switched with the bar at the bottom, the arrow keys, or `?variant=`:

- `A` A section in the list: apps are rows under their own heading, an open app's pages hang under its row.
- `B` Tiles in the column: each app is a tile among the tools, its pages are tabs over the page.
- `C` One Apps tool: one tile opens every app, and inside an app the list becomes the app's own.

`?data=none|one|few|forty|worst` changes the apps. "Phone" on the bar shows three hand-drawn options for the phone's
home (not the phone app's own parts).

## Running it

    bun install && (cd tools/catalog && bun install)
    bun run catalog:dev
    # then: http://localhost:6006/iframe.html?id=prototype-apps-in-the-sidebar--apps&viewMode=story&variant=A

## The pieces

- `ProtoApps.tsx`: the variants, the app's page over the product's, the list of every app, the customize dialog, the
  phone sketches and the switcher.
- `store.ts`, `data.ts`, `proto-apps.css`: its state in memory, the made-up apps, its few styles.
- `../Sidebar.tsx`: four lines mount it (search for "ProtoApps").
- `apps/web/stories/prototype/AppsInSidebar.stories.tsx`: the story that turns it on.

## What it settled

The verdict is on the issue this branch is linked from. One thing the verdict changed and this code does not show:
the product draws no navigation between an app's pages (neither A's rows under the app nor B's tabs); the app's own
page draws it.
