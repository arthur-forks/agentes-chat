let n = 0;
export default {
  async fetch(req) {
    n++;
    return Response.json({ seen: n, url: req.url, method: req.method, headers: Object.fromEntries(req.headers), body: await req.text() });
  },
};
