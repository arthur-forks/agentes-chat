/** The workers' fund, made up: it makes the paper once it is asked to, and that takes it hours. */
import { arrive, type Portal, shows, signIn, take } from "./portal";

const HOME = "https://fund.example.com";

export const fund: Portal = {
  name: "Workers' fund",
  paper: "Statement of the fund",
  file: "fund-statement.pdf",
  account: "fund_login",
  keeps: true,
  entrance: 'input[name="password"]',
  async collect(visit, { month, path, link }) {
    await arrive(visit, `${HOME}/statements/${month}`, "header.fund");
    await signIn(visit, fund.entrance);
    // Asked for by a go before this one, or by somebody else: never twice.
    if (await shows(visit, "#ask")) {
      await visit.click("#ask");
      await visit.waitFor("#asked, #ready", { timeout: "2 minutes" });
    }
    if (await shows(visit, "#asked")) return { is: "later", why: "not_ready", minutes: 120 };
    return take(visit, { role: "link", name: link ?? "Download the statement" }, path);
  },
};
