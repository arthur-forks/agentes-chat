# WhatsApp inbox

A Workspace app, as an example of one that hears from an outside service and answers it: a team reads what customers
write to its WhatsApp number, and answers, on Meta's own WhatsApp Cloud API. Only text goes out.

Nothing of it is installed or turned on by default, and it needs a server with apps on
([Self-hosting](../../../SELF_HOSTING.md)).

## Take it

An app can't be brought in as one file yet. So give this folder to an agent that may build apps, as links to its files or
in a message, and ask:

> Create a Workspace app with exactly these files, and change nothing in them.

Then open the app and press **Set up the number**. Its page says every step, at Meta and here, and what the inbox can't do.
You can go through all of them with the test number Meta gives each app.

## Where things are

| File | What it does |
| --- | --- |
| `index.ts` | What the app declares: the accounts, the webhook, the tools |
| `lib/incoming.ts` | What Meta's calls bring: messages, and how the answers stand |
| `lib/outgoing.ts` | An answer on its way, sent once though Meta can't be asked whether it has it |
| `lib/meta.ts` | Every request to Meta, and the version of its API: v27.0 |
| `lib/inbox.ts`, `lib/setup.ts` | The tools the page and agents call |
| `lib/waiting.ts` | What waits for the team |
| `lib/limits.ts` | The numbers: 24 hours, a text's length, the tries |
| `migrations/` | Its tables |
| `page.tsx`, `page/` | What people see |

Its tests play it against a stand-in for Meta: `packages/engine/test/whatsapp-inbox.test.ts` and, for the page,
`packages/app-kit-runtime/test/whatsapp-inbox.test.tsx`.

## To change it for another service

- Keep a message by the service's own id, so that the same call twice is one message.
- Let nothing depend on the order in which calls come, not even an answer's own status after the answer.
- Write down that you are about to send before you send, and read it first on every try. When nobody knows whether an answer
  arrived, say so to the person and let them decide.
