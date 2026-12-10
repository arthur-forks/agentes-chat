export default {
  async fetch(req) {
    const q = new URL(req.url).searchParams, id = q.get("id");
    if (q.get("mode") === "hello") return new Response("hi");
    for (let i = 0; i < 30; i++) { await scheduler.wait(100); await fetch("https://tick.example/" + id + "/" + i); }
    return new Response("done " + id);
  },
};
