# Second brain

A Workspace app, as an example of one that remembers for a team and keeps to what each person may see. It reads two channels
as people write in them. At night an agent turns the day into notes, each with the messages it was made of. People search the
notes, open where each thing was said, and ask questions, which are answered with their sources.

Nothing of it is installed or turned on by default, and it needs a server with apps on
([Self-hosting](../../../SELF_HOSTING.md)).

## Take it

An app can't be brought in as one file yet. So give this folder to an agent that may build apps, as links to its files or
in a message, and ask:

> Create a Workspace app with exactly these files, and change nothing in them.

Before that, change two things in them, or ask the agent to:

- **The night.** `lib/limits.ts` says 3 in the morning in São Paulo. A schedule's times are in the source alone.
- **The channels.** `lib/places.ts` names them "Team talk" and "Decisions", which is what people read beside each note. Another
  channel is one more line there, and one more Need by the same name in `index.ts`.

The app then waits for whoever manages the workspace's apps, who picks:

- a channel for each of the two, read from then on. For a private one that has to be a member of it,
- a folder of the Drive, and the wiki, for answers alone: no note is made of them,
- the agent that writes, as **may only look and tell**. Make one for this alone, with no channels, no connected apps and no
  Drive. The app tells it to use nothing but what it is handed, and only an agent that can read nothing else is sure to,
- whether the app may ask each person to let it read what they see. Whoever says "Not now" uses the app all the same.

Last, whoever manages that agent opens its Settings, allows this app to give it work, and says how much of its month the
app may spend. Until then every night says so on the page, and the messages wait for the next one.

## Who sees what

| | Who reads it |
| --- | --- |
| A note | Whoever may read the channel it was made of, asked anew each time it is shown. A note is made of one channel alone |
| A question and its answer | Whoever asked, and nobody else on the page. It is made of what they may read as they ask |
| An answer, once its asker may no longer read something it was made of | Nobody |
| "Elsewhere in what you see" | Whoever looks. It is read in their name each time, given to no agent and kept nowhere |
| What a channel holds that turned private | Nobody, until a member lets the app read there again. Then its members |

Whoever opens the app to more people reads that they may come to see what it shows from its private channel. They don't: each
person's own access to the channel still decides.

**One thing the app can't hide.** The platform shows the app's owner, and whoever manages the workspace's apps and is in the
app's audience, what each piece of work gave back, for 30 days: under **Manage › Activity** they can read the notes of a
night and the text of an answer, though not who asked or what. So let somebody own it who may read its channels.

## What it forgets, and when

| What happens | What goes | When |
| --- | --- | --- |
| A message is deleted, or edited | Its words, every note that rests on it, every note that shares a message with such a note, and every answer made of any of these | Within seconds |
| Its thread turns confidential | The same | Within 5 minutes |
| A channel is taken back, archived or deleted | All that came of it | Within seconds, or 5 minutes |
| A file or a wiki page is changed | Every answer made of it | Within 5 minutes |
| A file or a page is deleted or closed to somebody | The answer shows to them no more | At once |
| A channel or a folder is given in place of another | All that came of the first. Until then its notes show to whoever may read the new one | Within seconds |
| A person takes their own view back | Nothing was kept | |

The rest of what such notes rested on is written up again the next night. A question whose answer went stays, with **Ask
again**. A message that no note rests on goes after 30 days, and so does an answer. What was said more than 30 days before the
app first reads it, because it was paused for that long, is not taken in.

Of each message it keeps the first 4,000 characters, and no agent is given more.

What the agent was given and gave back stays with the platform's record of that work, as above.

## Where things are

| File | What it does |
| --- | --- |
| `index.ts` | What the app declares |
| `lib/places.ts` | The channels and shelves it reads, and which of them a person may read now |
| `lib/reading.ts` | What is said, as it comes, and every 5 minutes what that missed |
| `lib/memory.ts` | What is kept, and how it is forgotten with all that was made of it |
| `lib/night.ts` | The night: what is new, in parts, to the agent, and the notes that come back |
| `lib/finding.ts` | What the brain has on some words, of what one person may read |
| `lib/questions.ts` | Questions and answers, and the search that agents may be given |
| `lib/notes.ts` | The notes as people and agents read them |
| `lib/agent.ts` | The forms of what the agent hands in, and why there may be nothing |
| `lib/limits.ts` | The night's time, how long things are kept, how much goes in one brief and what it may cost |
| `migrations/` | Its tables |
| `page.tsx`, `page/` | What people see |

Its tests play it with a stand-in for the agent's model: `packages/engine/test/second-brain.test.ts` with two people and a
channel that turns private, `second-brain-built.test.ts`, where an agent builds it with the guide and the tools it has, and
`packages/app-kit-runtime/test/second-brain.test.tsx` for the page.

## A week in a real workspace

Nobody has done this yet. No test says whether the notes are any good, only that they rest on what was said. You need two
people, whom the steps call Ana and Bia, and an agent with a model or a plan. Choose one busy public channel for "Team talk",
and for "Decisions" a private channel that Ana is in and Bia isn't. Ana owns the app and opens it to Bia as **use**.

**The first day**

1. Take the app and approve it as above. Open **What it reads**: both channels are there for Ana. Bia reads that she can't
   read "Decisions".
2. Write three messages in each channel, one of them an answer in a thread. Within a minute the page says how many wait for
   the night.
3. As Ana, press **Write the notes now**. Within some minutes there are notes. Open one, press each message it was made of,
   and see that it opens where it was said and that the note says no more than they do.
4. As Bia, look for a note of "Decisions" in the list, by a search and by the address of one that Ana sends you. None shows.
5. As each of them, ask about something said only in "Decisions". Ana gets it with its source. Bia is told that nothing here
   answers it.

**Each morning, five minutes**

6. Read the night's notes beside the channel. Write down, for each day: how many notes there are, how many you would have
   written yourself, how many are wrong or say too much, and what is missing.
7. Ask two things that you really want to know. Write down whether the answer was right, whether its sources held it, and how
   long it took.
8. Write down what the agent spent on the app, from the agent's Settings.

**Once in the week**

9. Delete a message that a note rests on. The note is gone within a minute, and so is an answer made of it. The next night
   writes the rest again.
10. Edit one so that it says the opposite. The old note goes, and the next one says the new thing.
11. Turn the public channel private, with Ana in it and Bia not. Its notes are gone for both. Ana lets the app read there again
    under **Manage › Reach**. She sees them again, and Bia doesn't.
12. Take Ana out of "Decisions". Its notes, and her answers made of it, close to her at once. Put her back.
13. Restart the server while the notes are being written. They are all there afterwards, none twice.
14. Switch the app off in the agent's Settings for one night. The page says why there are no notes, and the night after
    writes both days.
15. At the end take "Team talk" back under **Manage › Reach**. Its notes and all answers made of them are gone within a minute.

If something goes otherwise, write down the time, who looked, what the page said, and what **Manage › Activity** says of that
night or that question. At the end of the week also write down what people asked that it couldn't answer, whether anyone read
the notes without being told to, and the one thing that would make you keep it.

## What it doesn't do

- It writes nothing back: no weekly summary in a channel, no wiki page. A wiki page would show to everyone the app is open to,
  also what came of a private channel.
- People can't save a note or a link of their own in it.
- It reads no calendar, no direct conversations and no confidential threads. The last two no app can.
