import assert from "node:assert/strict";
import { makeApi, drawPairs } from "../lib/core.mjs";
import { memStore } from "./mem-store.mjs";

const api = makeApi(memStore());
const call = async (route, body) => {
  const r = await api.handle(new Request(`http://x/api/${route}`, body ? { method: "POST", body: JSON.stringify(body) } : {}));
  return { status: r.status, data: await r.json() };
};

// Draw constraints: 1000 random draws, kids and adults pools, households
const people = [
  { id: "k1", name: "A", household: "Camp", group: "kid" },
  { id: "k2", name: "B", household: "Camp", group: "kid" },
  { id: "k3", name: "C", household: "Camp", group: "kid" },
  { id: "k4", name: "D", household: "Smith", group: "kid" },
  { id: "k5", name: "E", household: "Smith", group: "kid" },
  { id: "k6", name: "F", household: "Jones", group: "kid" },
  { id: "a1", name: "Mom1", household: "Camp", group: "adult" },
  { id: "a2", name: "Mom2", household: "Smith", group: "adult" },
  { id: "a3", name: "Mom3", household: "Jones", group: "adult" },
];
const byId = Object.fromEntries(people.map((p) => [p.id, p]));
const seen = new Set();
for (let i = 0; i < 1000; i++) {
  const pairs = drawPairs(people, { adultsDraw: true });
  assert.equal(Object.keys(pairs).length, 9);
  assert.equal(new Set(Object.values(pairs)).size, 9, "each person receives exactly once");
  for (const [g, r] of Object.entries(pairs)) {
    assert.notEqual(g, r);
    assert.equal(byId[g].group, byId[r].group, "kids only draw kids, adults only adults");
    assert.notEqual(byId[g].household, byId[r].household, "no same household");
    seen.add(`${g}>${r}`);
  }
}
console.log("✓ 1000 draws valid; distinct pairings seen:", seen.size);

const kidsOnly = drawPairs(people, { adultsDraw: false });
assert.ok(Object.keys(kidsOnly).every((id) => byId[id].group === "kid"));
console.log("✓ adultsDraw=false leaves parents out");

assert.throws(() => drawPairs(people.filter((p) => p.household === "Camp" && p.group === "kid"), { adultsDraw: false }), /household/);
console.log("✓ impossible household draw is reported");

// API flow
let r = await call("admin", { op: "init", pin: "1225" }); assert.equal(r.status, 200);
r = await call("admin", { op: "init", pin: "9999" }); assert.equal(r.status, 409);
r = await call("admin", { op: "check", pin: "0000" }); assert.equal(r.status, 401);
for (const p of people) {
  r = await call("admin", { op: "savePerson", pin: "1225", person: { name: p.name, household: p.household, group: p.group, emoji: "🎅" } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
r = await call("state"); const ids = r.data.people.map((p) => p.id);
assert.equal(ids.length, 9);
r = await call("claim", { id: ids[0], pin: "1234" }); assert.equal(r.status, 200);
r = await call("claim", { id: ids[0], pin: "5555" }); assert.equal(r.status, 409, "cannot re-claim");
r = await call("ideas", { id: ids[0], pin: "1234", op: "add", text: "<img src=x onerror=alert(1)> Lego", link: "javascript:alert(1)" });
assert.equal(r.data.ideas[0].link, "", "javascript link stripped");
r = await call("ideas", { id: ids[0], pin: "1234", op: "add", text: "Book", link: "amazon.com/x" });
assert.equal(r.data.ideas[1].link, "https://amazon.com/x");
r = await call("me", { id: ids[0], pin: "1234" }); assert.equal(r.data.giftee, null);
r = await call("admin", { op: "draw", pin: "1225" }); assert.equal(r.status, 200); assert.equal(r.data.count, 6, "kids only by default");
r = await call("admin", { op: "savePerson", pin: "1225", person: { name: "Late" } }); assert.equal(r.status, 409);
r = await call("me", { id: ids[0], pin: "1234" }); assert.ok(r.data.giftee?.name); assert.equal(r.data.inDraw, true);
r = await call("state"); assert.equal(JSON.stringify(r.data).includes("pairs"), false, "state never leaks pairings");
// lockout after 6 bad PINs
for (let i = 0; i < 6; i++) await call("me", { id: ids[0], pin: "0000" });
r = await call("me", { id: ids[0], pin: "1234" }); assert.equal(r.status, 429);
r = await call("admin", { op: "resetPin", pin: "1225", id: ids[0] });
r = await call("claim", { id: ids[0], pin: "4321" }); assert.equal(r.status, 200, "reset PIN clears lock and allows re-claim");
r = await call("admin", { op: "peek", pin: "1225" }); assert.equal(r.data.pairs.length, 6);
console.log("✓ API flow: admin, claim, ideas, draw, secrecy, lockout, reset, peek");
console.log("ALL TESTS PASSED");
