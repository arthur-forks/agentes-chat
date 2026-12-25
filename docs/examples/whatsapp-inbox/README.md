# WhatsApp inbox

A Workspace app, as an example of one that hears from an outside service and answers it: a team reads what customers
write to its WhatsApp number, and answers, on Meta's own WhatsApp Cloud API. Pictures, videos, voice messages and files
come and go too: a screenshot is pasted into the answer, and a voice message is recorded on the page. Whoever is on duty is
notified of each conversation that waits, until somebody answers it, and everyone sees who has a conversation.

Nothing of it is installed or turned on by default, and it needs a server with apps on
([Self-hosting](../../../SELF_HOSTING.md)).

## Take it

An app can't be brought in as one file yet. So give this folder to an agent that may build apps, as links to its files or
in a message, and ask:

> Create a Workspace app with exactly these files, and change nothing in them.

Then open the app and press **Set up the number**. Its page says every step, at Meta and here, and what the inbox can't do.
You can go through all of them with the test number Meta gives each app.

Whoever has an earlier Version of it gives the agent these files again. The new Version asks to call one host more,
`lookaside.fbsbx.com`: Meta hands files over there.

## Where things are

| File | What it does |
| --- | --- |
| `index.ts` | What the app declares: the accounts, the webhook, the tools |
| `lib/incoming.ts` | What Meta's calls bring: messages, and how the answers stand |
| `lib/fetching.ts` | What people send, brought from Meta's store to the app's own files |
| `lib/outgoing.ts` | An answer on its way, sent once though Meta can't be asked whether it has it |
| `lib/added.ts` | The files somebody adds to an answer, and what becomes of those never sent |
| `lib/voice.ts` | A browser's recording as the one kind WhatsApp plays as a voice message |
| `lib/media.ts` | What WhatsApp takes as a picture, a video, a sound or a file |
| `lib/duty.ts` | Who is on duty, and what they are notified of |
| `lib/meta.ts` | Every request to Meta, and the version of its API: v27.0 |
| `lib/inbox.ts`, `lib/setup.ts` | The tools the page and agents call |
| `lib/waiting.ts` | What waits for the team |
| `lib/limits.ts` | The numbers: 24 hours, a text's length, the tries |
| `migrations/` | Its tables |
| `page.tsx`, `page/` | What people see |

Its tests play it against a stand-in for Meta: `packages/engine/test/whatsapp-inbox.test.ts`,
`whatsapp-inbox-media.test.ts` and `whatsapp-voice.test.ts` beside it, and, for the page,
`packages/app-kit-runtime/test/whatsapp-inbox.test.tsx`. No test speaks to Meta: what a real phone does with a recording is
for a person to try, as below.

## What it sends

By Meta's pages on [media](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media)
and [audio](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/audio-messages), read in
December 2026 for v27.0:

| Added to an answer | Goes out as |
| --- | --- |
| JPEG, PNG or WebP of up to 5 MB | A picture, with the words beside it |
| MP4 or 3GPP of up to 16 MB | A video, with the words beside it |
| Ogg, MP3, M4A, AAC or AMR of up to 16 MB | A sound |
| Anything else, or larger, up to 100 MB | A file, with the words beside it |

A WebP longer than 4,096 pixels on a side goes as a file. One that moves is refused by Meta, and the answer then says so, with
Meta's reason.

WhatsApp has one file in a message. Several go one after another, and what was written goes with the first. It goes in a
message before it where that is a sound, or where it is longer than 1,024 characters.

A recording plays as a **voice message** only as Ogg with Opus in one channel. The page records what the browser or the
phone can make, and `lib/voice.ts` puts Opus in that wrapping without touching the sound. AAC can't be made Opus that way, so
it goes as a **sound**, which WhatsApp lists too:

| Recorded in | Comes as | Goes out as |
| --- | --- | --- |
| Firefox | Ogg with Opus | A voice message |
| Chromium, and Chrome or Edge without an AAC encoder, as on Linux | MP4 with Opus | A voice message, in a new wrapping |
| Chrome or Edge with an AAC encoder, which Windows and macOS may give them | MP4 with AAC | A sound |
| Safari | MP4 with AAC | A sound |
| The iPhone and the Android app | M4A with AAC | A sound |

The app keeps every file it receives and sends, and counts in the workspace's storage by that. It has no way to delete one yet.

## Try it on a real number

Nobody has yet recorded on each of these and listened on a real WhatsApp. You need the inbox set up, and a phone with
WhatsApp that isn't the inbox's own. With Meta's test number, first add that phone under **To** on **API Setup**.

1. From the phone, write "Hello" to the inbox's number. That opens the 24 hours in which it may answer.
2. Open that conversation in the inbox, on the first of the places below. Press **Record a voice message**, let the browser
   or the phone use the microphone, say "This is" and the place's name, for about 5 seconds, and keep it.
3. Before you send it, press play beside it in the answer, and listen to its end.
4. Press **Send**, and wait until it says **Delivered**. If it says **Not sent**, write down the reason under it.
5. On the phone, look at how it came: a voice message has a microphone and a wave, a sound has a music note or a download
   button. Play it to its end, and see that nothing is cut off and that its length is right.
6. In the inbox it becomes **Read** once the phone played or opened it.
7. Do 2 to 6 again in each of the others:
   - Chrome on Windows, and Chrome on a Mac
   - Edge on Windows
   - Chrome or Chromium on Linux
   - Firefox
   - Safari on a Mac
   - the iPhone app
   - the Android app
8. Do 2 to 6 once more in Firefox with a recording of 3 minutes. WhatsApp shows its play button only up to 512 KB, about two
   minutes, and past that it may ask for a download first. The voice should still play whole.
9. The other way: send a voice message from the phone. Play it in the inbox, in Safari, in the iPhone app and in the Android
   app too. One that can't play it says so and offers **Download**.
10. Then a picture each way: copy a screenshot, paste it in the answer with a few words, send it, and see on the phone that it
    came as a picture with its words. Send a photo from the phone and open it in the inbox.
11. Last, on two people's screens: one presses **Go on duty**. Write from the phone, and see that this one is notified. The other
    answers, and the notice is gone from the first one's inbox.

A Mac's Chrome and Safari make an MP4 written in pieces as it is recorded. It is the kind most in need of step 5: Meta's page
lists MP4 with AAC, and doesn't say whether one in pieces plays on every phone.

## To change it for another service

- Keep a message by the service's own id, so that the same call twice is one message.
- Let nothing depend on the order in which calls come, not even an answer's own status after the answer.
- Fetch a file after you kept its message, in work of its own, and ask for its address again on each try: such addresses end.
- Write down that you are about to send before you send, and read it first on every try. When nobody knows whether an answer
  arrived, say so to the person and let them decide.
