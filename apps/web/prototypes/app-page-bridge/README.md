# PROTOTYPE: an app's page in the sealed frame

Throwaway. Never merged. It answers one question: how should a workspace app's page behave inside the frame
agentes.chat already uses for agent-made pages, and what does the bridge between the page and its app look like?

Open `index.html` in a browser. It shows one faked WhatsApp inbox to two people, in two real sealed frames that use the
product's own sandbox attribute and content policy (`packages/client/src/lib/isolated-page.ts`). The app's data and
tools are faked inside the page that holds the frames.

## The pieces

- `app-kit.js`, `app-kit.css`: what the platform puts in the frame ahead of the page (the bridge as `window.app`, and
  page layout on top of the live blocks' kit).
- `kit-react.tsx`: React and a few of the product's components and hooks, put in the frame by the platform.
- `page-kit-react.tsx`: the inbox compiled against that, carrying only its own code.
- `page-react.tsx`: the inbox with React bundled inside, for the size.
- `page-plain.html`: the inbox written by hand.
- `page-hostile.html`: a page that tries what it must not.
- `host.html`: the app around the frames (the bridge's host side, the faked app, the walkthroughs).

## Building it again

    # where react and react-dom are installed, with the four .tsx files and bundle.ts copied in
    bun bundle.ts
    # from the repository's root
    bun apps/web/prototypes/app-page-bridge/build.ts <that folder>

## What it settled

The verdict is on the issue this branch is linked from.
