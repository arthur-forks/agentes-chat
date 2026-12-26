/** The revenue service, made up: a company signs in with its digital certificate, which the browser shows by itself. */
import { arrive, type Portal, shows, take } from "./portal";

const HOME = "https://revenue.example.org";

export const revenue: Portal = {
  name: "Revenue service",
  paper: "Clearance certificate",
  file: "clearance-certificate.pdf",
  account: "revenue_login",
  keeps: false,
  entrance: "#enter",
  async collect(visit, { month, path, link }) {
    await arrive(visit, `${HOME}/papers/${month}`, "header.revenue");
    if (await shows(visit, "#enter")) {
      // It leads over `id.example.org`, which asks for the certificate, and back.
      await visit.click("#enter");
      await visit.waitFor("#papers", { timeout: "2 minutes" });
    }
    if (await shows(visit, "#owes")) return { is: "raised", why: "owes" };
    return take(visit, { role: "link", name: link ?? "Clearance certificate" }, path);
  },
};
