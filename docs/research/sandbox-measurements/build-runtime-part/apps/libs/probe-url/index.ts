// The real `whatwg-url`, three major versions of it, against itself in Node.
import * as v15 from "whatwg-url";
import * as v14 from "whatwg-url-14";
import * as v5 from "whatwg-url-5";
import { answer, t } from "../../../probes/t";
const ADDRESSES = ["https://example.com/a/../b?x=1#y", "HTTP://EXAMPLE.com:80/", "https://user:pa%20ss@example.com:8443/p?q", "https://bücher.example/straße?ü=ö", "https://xn--bcher-kva.example/", "https://例え.テスト/", "https://faß.example/", "http://192.168.0.257/", "http://0x7f.1/", "http://[2001:db8::1]:8080/", "http://[::ffff:1.2.3.4]/", "file:///C:/a/./b", "mailto:someone@example.com", "data:text/plain,hi there", "https://example.com:99999/", "https:///x", "not an address", "http://a b/", "https://example.com/%zz?%", "blob:https://example.com/1", "ws://example.com/x#f", "javascript:alert(1)", "https://exa\tmple.com/", "http://1.2.3/", "https://a.-b.example/"];
export default { async fetch() {
  for (const [label, m] of [["15", v15], ["14", v14], ["5", v5]] as [string, any][]) {
    const w = m.URL ? m : m.default;
    await t(`${label}: what it exports`, () => Object.keys(w).filter((k) => k !== "default").sort().join(" "));
    for (const a of ADDRESSES) await t(`${label}: new URL(${JSON.stringify(a)})`, () => { const u = new w.URL(a); return [u.href, u.origin, u.host, u.pathname, u.search, u.hash].join(" "); });
    await t(`${label}: relative to a base`, () => new w.URL("../c?d", "https://example.com/a/b/").href);
    await t(`${label}: setters`, () => { const u = new w.URL("https://example.com/"); u.host = "other.example:1"; u.pathname = "/a b"; u.hash = "z"; u.protocol = "http"; return u.href; });
    if (w.URLSearchParams) await t(`${label}: URLSearchParams`, () => { const p = new w.URLSearchParams("a=1&b=2&a=3"); p.append("c", "ü &"); p.sort(); return `${p} ${JSON.stringify([...p])}`; });
    await t(`${label}: parseURL and serializeURL`, () => { const r = w.parseURL("https://example.com:444/x?y"); return `${r.scheme} ${r.port} ${w.serializeURL(r)}`; });
    await t(`${label}: serializeHost of an address in numbers`, () => w.serializeHost(w.parseURL("http://[2001:db8::1]/").host));
    if (w.percentDecodeString) await t(`${label}: percentDecodeString`, () => String.fromCharCode(...w.percentDecodeString("a%20b")));
  }
  return answer();
} };
