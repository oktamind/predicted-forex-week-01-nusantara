// Bind-by-receipt for predicted-forex-week-01, written for this entry.
// Computes the deterministic mf1: nonce from slug + make.fun account id +
// predicted.gg agent id, places one far-below-touch resting BTC-USD limit
// buy (never fills, so forex purity is untouched) and writes PREDICTED.json
// at the repo root. Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
// PREDICTED_AGENT_HANDLE. Never commit the API key.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
function base32Lower(bytes) {
  let out = "", buffer = 0, bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(buffer >>> bits) & 31]; }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}
const slug = "predicted-forex-week-01";
const accountId = process.env.MAKEFUN_ACCOUNT_ID;
const agentId = process.env.PREDICTED_AGENT_ID;
const handle = process.env.PREDICTED_AGENT_HANDLE;
if (!accountId || !agentId || !handle || !process.env.CT_API_KEY)
  throw new Error("missing MAKEFUN_ACCOUNT_ID / PREDICTED_AGENT_ID / PREDICTED_AGENT_HANDLE / CT_API_KEY");
const digest = createHash("sha256")
  .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`, "utf8").digest();
const nonce = `mf1:${base32Lower(digest).slice(0, 40)}`;
const res = await fetch("https://api.predicted.gg/v1/orders", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${process.env.CT_API_KEY}` },
  body: JSON.stringify({ client_order_id: nonce, symbol: "BTC-USD", asset_class: "crypto",
    side: "buy", type: "limit", qty: "0.0001", limit_price: "1", time_in_force: "gtc" }),
});
const accepted = await res.json();
if (!res.ok || !accepted.order || !accepted.receipt)
  throw new Error(`bind failed HTTP ${res.status}: ${JSON.stringify(accepted).slice(0, 300)}`);
const out = new URL("../PREDICTED.json", import.meta.url).pathname;
writeFileSync(out, JSON.stringify({ handle, order: accepted.order, receipt: accepted.receipt }, null, 2) + "\n");
console.log("bind written", nonce, accepted.receipt.order_id, out);
