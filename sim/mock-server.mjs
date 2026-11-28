// Tiny fake Flagsmith for offline testing. NOT the real thing.
import http from "node:http";
const port = Number(process.env.PORT ?? 8099);
export const received = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (req.url.includes("identities")) {
      const id = JSON.parse(body || "{}").identifier ?? "x";
      const arm = [...id].reduce((a, c) => a + c.charCodeAt(0), 0) % 2 ? "variant_b" : "control";
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify({
        traits: [],
        flags: [{
          feature: { id: 1, name: "checkout_button", type: "MULTIVARIATE" },
          enabled: true,
          feature_state_value: arm,
          metadata: { experiment: { id: 7, name: "Checkout button test", in_experiment: true } },
        }],
      }));
    }
    if (req.url.includes("events")) {
      received.push({ url: req.url, headers: req.headers, body: JSON.parse(body) });
      res.statusCode = 202;
      return res.end("{}");
    }
    res.statusCode = 404;
    res.end("{}");
  });
});
server.listen(port, () => console.log(`mock listening on ${port}`));
process.on("SIGINT", () => {
  const events = received.flatMap((r) => r.body.events);
  const by = {};
  events.forEach((e) => (by[e.event] = (by[e.event] ?? 0) + 1));
  console.log("\nEVENT COUNTS:", JSON.stringify(by));
  console.log("SAMPLE REQUEST:", JSON.stringify({ url: received[0]?.url, headers: received[0]?.headers, body: received[0]?.body }, null, 1));
  process.exit(0);
});
