/** The city hall, made up: a user and a password, now and then a captcha, and a month's certificate once it is out. */
import { arrive, type Portal, shows, signIn, take } from "./portal";

const HOME = "https://city.example.com";

export const city: Portal = {
  name: "City hall",
  paper: "Service tax certificate",
  file: "service-tax-certificate.pdf",
  account: "city_login",
  keeps: true,
  entrance: 'input[name="password"]',
  async collect(visit, { month, path, link }) {
    await arrive(visit, `${HOME}/papers/${month}`, "header.city");
    await signIn(visit, city.entrance);
    if (await shows(visit, "#not-out-yet")) return { is: "later", why: "not_ready", minutes: 360 };
    return take(visit, { role: "link", name: link ?? "Service tax certificate" }, path);
  },
};
