# Monthly documents

A Workspace app, as an example of a process that runs for a month. An office collects the same documents for hundreds of
clients, each from a portal where that client has an account of its own. On the first of the month the app starts one piece of
work for each client. It signs in to the portals in a browser on one of the workspace's computers, downloads the files,
packs them, and leaves an email with them as a draft in the mailbox of whoever looks after the client. A person reads the
draft and sends it.

**The three portals here are made up**, on addresses that nobody can own. What is theirs stands in one small file each. To
collect anything real you replace those files ("A portal of your own").

Nothing of it is installed or turned on by default, and it needs a server with apps on
([Self-hosting](../../../SELF_HOSTING.md)).

## What happens when something goes wrong

| What | Then |
| --- | --- |
| A page doesn't load, shows an error, or breaks the file off | Tried again after 5 minutes, then ever later, for a day. Then a person reads why |
| The portal is closed for the night, or the document isn't out yet | Asked again later. No failure is counted |
| The sign-in ends in the middle | Signed in again in the same visit |
| A captcha, or anything only a person can answer | One page at a time goes to the channel for it, on weekdays from 9 to 5. Whoever comes does it on the page, and the app goes on where they left it. After three pages that nobody came to, it is left to do by hand |
| The page changed | Seen twice, an agent looks at it and says which link is the document. The other clients' visits then go by that link's name |
| The password isn't right, or no account is connected | It isn't tried again. The account needs reconnecting, and once it is connected the app goes on by itself |
| The portal says something is owed | A person reads it, settles it there and presses **Try again** |
| The computer is off | The visits wait, and no try is counted |
| The server restarts, or a new Version goes live | The work goes on from the last step it finished |
| The mailbox doesn't take the draft, or isn't lent | The client shows as **Without a draft**. Whoever looks can press for it in their own mailbox |
| The date comes first | The app stops looking. What is missing waits for a person |

Whatever waits for a person can be tried again, added by hand as a file, or left out. Then the zip and the draft are made.

**Who hears of it.** Within a week of the date, on weekday mornings, whoever looks after clients that aren't done gets one
notice that says how many. It goes away once they are. Before that week nobody is notified, but for the page a portal wants a
person on, which goes to the channel. Who wants to know more opens the app.

## Take it

An app can't be brought in from a folder. So give this one to an agent that may build apps, as links to its files or in a
message, and ask:

> Create a Workspace app with exactly these files, and change nothing in them.

The app then waits for whoever manages the workspace's apps, who picks:

- for each portal, the computer its browser opens on. The one with a certificate needs an agents' computer where each app
  works as its own user (system mode). On the computer, **Workspace apps** has to be on,
- the channel that hears when a portal wants a person. Its members may use the page, signed in as the client. Make one for
  this alone,
- the agent that looks at a page that changed, as **may only look and tell**. Whoever manages that agent then allows the app
  in the agent's Settings. Until then a changed page is left to people.

## A portal of your own

One portal is one file in `lib/portals/`. `city.ts` is the shortest: where it signs in, what its pages show when it is
closed or not ready, and the name of the link that gives the file. Ask the agent that builds apps:

> In the app "Monthly documents", put the portal at (address) in place of the city hall. Clients sign in there with (what). The
> document is behind (where, and what the link is called).

It changes that file, and the same portal's address in `index.ts` twice: at its browser and at its account. Give it the
words the page shows for a wrong password, for "not ready yet" and for a client who owes something. Without them the app
takes each for a failure or a changed page, tries it for a day and then leaves it to a person.

- A user or a password shorter than 4 characters can't be typed: the platform couldn't hide it in what the page says.
- Read the portal's terms first. Some don't allow a program to sign in, and some offer an API or a proxy sign-in, where an
  accountant acts for many clients with one account.
- The dates, the hours of the office and how often things are tried are in `lib/limits.ts`. The email's words are in
  `lib/letter.ts`.

## Where things are

| File | What it does |
| --- | --- |
| `index.ts` | What the app declares: the browsers, the accounts, the desk's channel, the agent, the schedules |
| `lib/client.ts` | One client's month: the documents, the zip, the draft |
| `lib/collecting.ts` | One document, from the first visit to the file or to a person: visits, the desk, the agent's look |
| `lib/portals/` | A file for each portal, and in `portal.ts` what they share |
| `lib/cases.ts` | How a client's month stands, and how it is started, woken, tried again or ended |
| `lib/mail.ts`, `lib/letter.ts` | The draft, once, in one person's mailbox, and its words |
| `lib/risk.ts` | Who hears that a date is near |
| `lib/months.ts`, `lib/clients.ts` | The tools the page and agents call |
| `lib/why.ts` | Every reason a person reads |
| `lib/limits.ts`, `lib/clock.ts` | Every time and number, and the one place that reads the clock |
| `migrations/` | Its tables |
| `page.tsx`, `page/` | What people see |

Its tests play the portals, a mailbox, the people and the agent, and contact no service:

- `packages/engine/test/regulatory-process.test.ts`: one client's documents, and each thing that gets in the way.
- `packages/engine/test/regulatory-process-office.test.ts`: the date, the notices, the mailboxes, the list of clients.
- `packages/engine/test/regulatory-process-month.test.ts`: a whole month on a clock the test moves. With hundreds of clients on
  the real App sandbox it is run by hand, in about 35 minutes: `scripts/app-sandbox-test.sh month 2g`.
- `packages/engine/test/regulatory-process-built.test.ts`: an agent builds it with the guide and the tools it has.
- `apps/server/test/runner/regulatory-process.test.ts`: the portals' files on their pages in a real Chrome.
- `packages/app-kit-runtime/test/regulatory-process.test.tsx`: the page.

## A few real clients

Nobody has done this yet. The tests say that the app goes on through the failures they play. They don't say that a real
portal behaves like that. You need three clients who agreed to it, one portal that they all use, somebody who knows that
portal, and the documents of last month to compare with. The steps call the person who runs the workspace Ana, and whoever
looks after the clients Rui.

**Before you start**

1. Connect a computer for agents in system mode and keep it on ([Self-hosting](../../../SELF_HOSTING.md)). On its page,
   **Workspace apps** is on.
2. Take the app as above, and have the agent put your portal in place of one of the three and take the other two out. In
   `lib/limits.ts`, check the date (the 20th) and the time zone.
3. Before you approve it, read the Version's list of what it reaches: the addresses are your portal's, `gmail.googleapis.com`
   and Google's two for the sign-in, and nothing else.
4. Have the agent test the Version on the portal with **one** client's account that you connect for the test, and look at its
   steps under **Manage › Activity › Tests**.

**The mailbox**, once for the workspace, at https://console.cloud.google.com:

5. Make a project, enable the **Gmail API** in it, and fill in the consent screen. With Google Workspace choose **Internal**.
   Without it, choose external and add Rui as a test user: Google then ends the sign-in every 7 days, which is enough for a try.
6. Add the scope `https://www.googleapis.com/auth/gmail.compose`. It is the least that Google has for drafts, **and it would
   let an app send them too**. No line of this app does: look for `drafts` in `lib/mail.ts`, the only file that calls Gmail.
7. Make an OAuth client of the type **Web application**. In agentes.chat, open **Manage › Reach** of the app, and at the account
   **mail** press **Add a Sign-in client**, copy the return address it shows into Google's client, and paste the client's ID and secret.
8. As Rui, open the app, press **Connect** on the card about the mailbox, sign in, and say that the app may use it while Rui
   is away.

**The three clients**

9. As Ana, open **Clients** and add the three, each with a key, their address and Rui. For the first try, put **your own**
   address in place of the clients'.
10. Under **Manage › Reach**, connect each client's account at the portal under the same key. Do it there and nowhere else: never paste
    a password in a chat.
11. Press **Begin now** on **Months**. Watch **Manage › Activity**, and watch a browser as it works.
12. For each client compare the file with the one a person downloads that day from the same portal: the same client, the same
    month, and it opens. **One wrong document ends the try**: switch the app off and say what happened.
13. Open the three drafts in Rui's mailbox. The address, the words and the zip are right, and nothing is among the sent ones.

**Break it on purpose**, with one of the three:

14. Give one account a wrong password. The app tries once, says that the account needs reconnecting, and goes on by itself
    once it is right.
15. Turn the computer off while a client is being collected, and on again an hour later. The client finishes, and no try was
    counted meanwhile.
16. If the portal asks a captcha now and then, wait for one in the channel, do it, and give the page back.
17. In the app press **Make the draft in my mailbox** as Rui for a client that has none, twice and fast. There is one draft
    in the mailbox. If there are two, Gmail gave the draft another Message-ID: write that down.
18. Restart the server in the middle. Nothing is done twice.

**The month after**, leave it alone: on the 1st it starts by itself. Write down for each client how the document came
(**itself**, a person, the agent, by hand), how often somebody was called to a page, and what the notice in the week before
the date said. Then decide about more clients: with four visits at a time and three minutes each, 300 clients with three
portals take about eleven hours.

When you stop, remove the clients in the app (open one, **Remove client**), which takes their files, accounts and sign-ins
with them, and take back the app's access in Rui's Google account. For seven days whoever looks after the app can still
bring a deleted file back, under **Data**.

## What it doesn't do

- It sends nothing, to clients or to anyone.
- It doesn't get past a captcha, and gives none to an agent.
- It doesn't read what is in a document. A person who sends the draft looks at it.
- It fills in nothing at a portal but the sign-in and, at the fund, the button that asks for the month's statement.
- A file that a portal gives to the person at a handed-over page stays with no one: they give the page back, and the app
  downloads it.
