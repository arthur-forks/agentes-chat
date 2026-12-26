/**
 * The three made-up portals of `docs/examples/regulatory-process`, as web pages: a request in, a page out. The stand-in
 * browser of its tests shows them, and so does a real Chrome (`apps/server/test/runner/regulatory-process.test.ts`). They fail
 * the way portals do, each time a test says so.
 */

/** What goes wrong for one client at one portal: once each, in this order, unless it is `always`. */
export type Trouble =
  /** The page never loads, an error page comes in its place, the file breaks off, or the sign-in ends in the middle. */
  | "slow"
  | "error"
  | "breaks"
  | "signs_out"
  /** It asks to see a person. */
  | "captcha"
  /** It sends a web page and calls it the document. */
  | "no_pdf";
export type Standing = "owes" | "always_down" | "always_captcha";
export type PortalOf = "revenue" | "city" | "fund";
export const HOSTS = {
  revenue: "revenue.example.org",
  id: "id.example.org",
  city: "city.example.com",
  fund: "fund.example.com",
};
const MINUTE = 60_000;

const page = (
  body: string,
  { status = 200, headers = {} }: { status?: number; headers?: Record<string, string> } = {},
) =>
  new Response(`<!doctype html><meta charset="utf-8"><title>Portal</title>${body}`, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  });
const to = (location: string, headers: Record<string, string> = {}) =>
  new Response(null, { status: 303, headers: { location, ...headers } });
/** What a browser never gets to show. */
export const stalls = () => new Response(null, { status: 599 });
export const breaksOff = () => new Response(null, { status: 598 });

const cookieOf = (request: Request, name: string) =>
  new RegExp(`(?:^|; )${name}=([^;]*)`).exec(request.headers.get("cookie") ?? "")?.[1] ?? null;
export const CAPTCHA = "k7wq";
/** The words of a document, by which a test knows whose it is. */
export const wordsOf = (portal: PortalOf, client: string, month: string) => `${portal} ${client} ${month}`;
const pdf = (words: string) =>
  new Response(`%PDF-1.7\n${words}\n%%EOF`, { headers: { "content-type": "application/pdf" } });

export function portalsOf(now: () => Date) {
  const troubles = new Map<string, Trouble[]>();
  const standing = new Map<string, Standing>();
  /** The passwords, by the client. The user is the client's key. */
  const passwords = new Map<string, string>();
  /** When the fund was asked for a statement, and how long it takes over one. */
  const asked = new Map<string, Date>();
  const its = {
    troubles,
    standing,
    passwords,
    asked,
    /** How often the fund was asked, by client and month: more than once is a mistake of whoever asks. */
    asks: [] as string[],
    /** The documents that went out, and the captchas that somebody solved. */
    sent: [] as string[],
    solved: 0,
    signIns: 0,
    takesHours: 3,
    /** Its pages in what they call the document from now on. */
    renamed: {} as Partial<Record<PortalOf, string>>,
    /** Whether the city is closed, or a portal is down for everybody. */
    isClosed: (_: Date) => false,
    isDown: (_: PortalOf, __: Date) => false,
    /** Until when the city has no certificate of the month yet. */
    notOutUntil: new Map<string, Date>(),
    trouble(portal: PortalOf, client: string, ...some: Trouble[]) {
      troubles.set(`${portal} ${client}`, some);
    },
    handle,
  };
  const has = (portal: PortalOf, client: string | null, what: Trouble) => {
    const left = troubles.get(`${portal} ${client}`);
    if (left?.[0] !== what) return false;
    left.shift();
    return true;
  };
  const isStanding = (portal: PortalOf, client: string | null, what: Standing) =>
    standing.get(`${portal} ${client}`) === what;

  /** `subject`: whose certificate the browser showed, where the address asks for one. */
  async function handle(request: Request, subject: string | null = null): Promise<Response> {
    const url = new URL(request.url);
    const portal = (["revenue", "city", "fund"] as const).find((one) => HOSTS[one] === url.host);
    if (url.host === HOSTS.id) return enter(url, subject);
    if (!portal) return page("<p>Nobody lives here</p>", { status: 404 });
    if (its.isDown(portal, now())) return stalls();
    const head = `<header class="${portal}"><b>${portal}</b></header>`;
    if (portal === "city" && its.isClosed(now())) return page(`${head}<p id="closed">Open from 6 in the morning</p>`);
    if (portal === "revenue") return revenue(url, request, head);
    return withPassword(portal, url, request, head);
  }

  /** Where a certificate opens the revenue service, and back. */
  const enter = (url: URL, subject: string | null) =>
    subject === null
      ? page("<p>Show a certificate</p>", { status: 403 })
      : to(`https://${HOSTS.revenue}/entered?as=${encodeURIComponent(subject)}&to=${url.searchParams.get("to")}`);

  function revenue(url: URL, request: Request, head: string): Response {
    if (url.pathname === "/entered") {
      its.signIns++;
      const at = url.searchParams.get("to") ?? "/";
      return to(at, { "set-cookie": `revenue=${url.searchParams.get("as")}; Path=/; Secure` });
    }
    const client = cookieOf(request, "revenue");
    const [, what, month = ""] = url.pathname.split("/");
    if (client === null)
      return page(`${head}<a id="enter" href="https://${HOSTS.id}/?to=${url.pathname}">Enter with a certificate</a>`);
    if (what === "file") return file("revenue", client, month);
    const down = trips("revenue", client);
    if (down) return down;
    if (isStanding("revenue", client, "owes"))
      return page(`${head}<div id="papers"><p id="owes">2 returns are missing</p></div>`);
    const name = its.renamed.revenue ?? "Clearance certificate";
    return page(`${head}<div id="papers"><h1>${month}</h1>
      <a href="/file/${month}/notices">Notices of ${month}</a> <a href="/file/${month}">${name}</a></div>`);
  }

  function trips(portal: PortalOf, client: string | null): Response | null {
    if (isStanding(portal, client, "always_down") || has(portal, client, "slow")) return stalls();
    return has(portal, client, "error") ? page("<h1>502 Bad Gateway</h1>", { status: 502 }) : null;
  }
  /** The file, if nothing happens to it on its way. */
  function file(portal: PortalOf, client: string, month: string): Response {
    if (has(portal, client, "breaks")) return breaksOff();
    if (has(portal, client, "no_pdf"))
      return new Response("<h1>Sorry</h1>", {
        headers: { "content-type": "text/html", "content-disposition": "attachment; filename=certificate.pdf" },
      });
    const words = wordsOf(portal, client, month);
    its.sent.push(words);
    return pdf(words);
  }

  /** The city and the fund: a user, a password, and a captcha where they feel like one. */
  async function withPassword(portal: "city" | "fund", url: URL, request: Request, head: string): Promise<Response> {
    const client = cookieOf(request, portal);
    const at = url.searchParams.get("to") ?? url.pathname;
    const form = (user: string | null, said = "") => {
      const [first] = troubles.get(`${portal} ${user ?? cookieOf(request, `${portal}-last`)}`) ?? [];
      const who = user ?? cookieOf(request, `${portal}-last`);
      const isAsked = first === "captcha" || isStanding(portal, who, "always_captcha");
      return page(`${head}${said}<form method="post" action="/sign-in?to=${encodeURIComponent(at)}">
        <label>User <input name="user"></label> <label>Password <input name="password" type="password"></label>
        ${isAsked ? '<p id="captcha">Type these letters: <input name="captcha"></p>' : ""}<button>Sign in</button></form>`);
    };
    if (url.pathname === "/sign-in" && request.method === "POST") {
      const said = await request.formData();
      const user = String(said.get("user"));
      const last = { "set-cookie": `${portal}-last=${user}; Path=/; Secure; Max-Age=8640000` };
      const again = (what: string) => {
        const answer = form(user, what);
        answer.headers.set("set-cookie", last["set-cookie"]);
        return answer;
      };
      const down = trips(portal, user);
      if (down) return down;
      if (passwords.get(`${portal} ${user}`) !== said.get("password"))
        return again('<p id="wrong-password">The user or the password is wrong</p>');
      const isAsked =
        troubles.get(`${portal} ${user}`)?.[0] === "captcha" || isStanding(portal, user, "always_captcha");
      if (isAsked) {
        if (said.get("captcha") !== CAPTCHA) return again("<p>Type the letters</p>");
        has(portal, user, "captcha");
        its.solved++;
      }
      its.signIns++;
      return to(at, { "set-cookie": `${portal}=${user}; Path=/; Secure; Max-Age=8640000` });
    }
    if (client === null) return form(null);
    const [, what, month = ""] = url.pathname.split("/");
    if (what === "file") {
      if (has(portal, client, "signs_out"))
        return to(`/papers/${month}`, { "set-cookie": `${portal}=; Path=/; Secure; Max-Age=0` });
      return file(portal, client, month);
    }
    const down = trips(portal, client);
    if (down) return down;
    const inside = `${head}<p id="signed-in">Signed in as ${client}</p>`;
    if (portal === "city") {
      const until = its.notOutUntil.get(client);
      if (until && now() < until) return page(`${inside}<p id="not-out-yet">Not out yet</p>`);
      const name = its.renamed.city ?? "Service tax certificate";
      return page(`${inside}<ul><li><a href="/file/${month}/rules">Rules of the certificate</a>
        <li><a href="/file/${month}">${name}</a></ul>`);
    }
    const key = `${client} ${month}`;
    if (request.method === "POST") {
      its.asks.push(key);
      asked.set(key, now());
      return to(url.pathname);
    }
    const since = asked.get(key);
    if (!since) return page(`${inside}<form method="post"><button id="ask">Ask for it</button></form>`);
    if (now().getTime() < since.getTime() + its.takesHours * 60 * MINUTE)
      return page(`${inside}<p id="asked">It is being made</p>`);
    const name = its.renamed.fund ?? "Download the statement";
    return page(`${inside}<p id="ready">It is ready</p><a href="/file/${month}">${name}</a>`);
  }
  return its;
}
export type Portals = ReturnType<typeof portalsOf>;
