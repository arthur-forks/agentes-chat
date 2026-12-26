import { account, certificate, defineApp, need, oauth2, plain, secret, secrets } from "@agenteschat/app";
import { client } from "./lib/client";
import { clients, mailChanged, portalChanged } from "./lib/clients";
import { desk, look, paper, visit } from "./lib/collecting";
import { mailbox } from "./lib/mail";
import { firstDay, months } from "./lib/months";
import { morning } from "./lib/risk";

export default defineApp({
  name: "Monthly documents",
  description:
    "Collects every client's documents from the portals each month, and leaves an email with them as a draft.",
  language: "en",
  mark: { color: "teal" },
  needs: {
    // The names of `PORTALS` in `lib/portals/index.ts`, with the same hosts as the account below.
    revenue: need.browser({
      label: "Signs in to the revenue service with each client's certificate and downloads the clearance certificate",
      sites: ["revenue.example.org", "id.example.org"],
    }),
    city: need.browser({
      label: "Signs in to the city hall as each client and downloads the service tax certificate",
      sites: ["city.example.com"],
    }),
    fund: need.browser({
      label: "Signs in to the workers' fund as each client, asks for the month's statement and downloads it",
      sites: ["fund.example.com"],
    }),
    desk: need.channel({
      label: "Who comes to a portal's page when it asks what only a person can answer",
      post: true,
    }),
    helper: need.agent({ label: "Looks at a portal's page that changed, and says which link is the document" }),
  },
  accounts: {
    revenue_login: account({
      scope: "app",
      many: true,
      hosts: ["revenue.example.org", "id.example.org"],
      auth: secrets({ company: certificate({ label: "The client's certificate" }) }),
      onChange: portalChanged("revenue_login"),
    }),
    city_login: account({
      scope: "app",
      many: true,
      hosts: ["city.example.com"],
      auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }),
      onChange: portalChanged("city_login"),
    }),
    fund_login: account({
      scope: "app",
      many: true,
      hosts: ["fund.example.com"],
      auth: secrets({ user: plain({ label: "User" }), password: secret({ label: "Password" }) }),
      onChange: portalChanged("fund_login"),
    }),
    mail: account({
      scope: "person",
      hosts: ["gmail.googleapis.com"],
      auth: oauth2({
        // Google gives what renews a sign-in only to who asks for it in the address, and once unless it asks again.
        authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?access_type=offline&prompt=consent",
        tokenUrl: "https://oauth2.googleapis.com/token",
        discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration",
        // The least that Google has for drafts. It would let the app send them too, which no line of it does.
        scopes: ["https://www.googleapis.com/auth/gmail.compose"],
      }),
      check: mailbox,
      onChange: mailChanged,
    }),
  },
  durable: { client, paper, visit, desk, look },
  schedules: { firstDay, morning },
  tools: { months, clients },
});
