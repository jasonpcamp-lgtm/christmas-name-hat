// Core logic for the Christmas Name Hat. Storage-agnostic so it can be tested
// with an in-memory store and run on Netlify with Netlify Blobs.
import { createHash, randomBytes, randomUUID, randomInt, timingSafeEqual } from "node:crypto";

class UserError extends Error {
  constructor(msg, status = 400) { super(msg); this.publicMessage = msg; this.status = status; }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const clean = (s, n) => String(s ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, n);
const norm = (s) => clean(s, 60).toLowerCase();
const validPin = (p) => /^\d{4}$/.test(String(p ?? ""));
const validAdminPin = (p) => /^\d{4,8}$/.test(String(p ?? ""));
const EMOJIS = ["🎅","🤶","🧝","🦌","⛄","🎄","🍪","🥛","🎁","🔔","🐧","🧸","🍭","🌟","❄️","🐻‍❄️","🦊","🐶","🐱","🦄","🚀","🏈","⚾","🎮"];

function hashPin(pin, salt) { return createHash("sha256").update(`${salt}:${pin}`).digest("hex"); }
function makePin(pin) { const salt = randomBytes(8).toString("hex"); return { salt, hash: hashPin(String(pin), salt) }; }
function checkPin(pin, rec) {
  if (!rec) return false;
  const a = Buffer.from(hashPin(String(pin), rec.salt));
  const b = Buffer.from(rec.hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

const allowed = (giver, receiver) =>
  giver.id !== receiver.id && !(norm(giver.household) && norm(giver.household) === norm(receiver.household));

// Solve one pool: random restarts (uniform over valid assignments), then
// randomized backtracking as a fallback for tight household constraints.
function solvePool(pool) {
  for (let t = 0; t < 4000; t++) {
    const rec = shuffle(pool);
    if (pool.every((g, i) => allowed(g, rec[i]))) {
      return Object.fromEntries(pool.map((g, i) => [g.id, rec[i].id]));
    }
  }
  const out = {}; const used = new Set(); const givers = shuffle(pool);
  const bt = (i) => {
    if (i === givers.length) return true;
    const g = givers[i];
    for (const r of shuffle(pool.filter((r) => !used.has(r.id) && allowed(g, r)))) {
      used.add(r.id); out[g.id] = r.id;
      if (bt(i + 1)) return true;
      used.delete(r.id); delete out[g.id];
    }
    return false;
  };
  return bt(0) ? out : null;
}

export function drawPairs(people, settings) {
  const pools = [
    ["kids", people.filter((p) => p.group === "kid")],
    ["grown-ups", settings.adultsDraw ? people.filter((p) => p.group === "adult") : []],
  ];
  const pairs = {};
  for (const [label, pool] of pools) {
    if (pool.length === 0) continue;
    if (pool.length < 2) throw new UserError(`The ${label} pool needs at least 2 people. One person can't Secret Santa themselves (we checked).`);
    const res = solvePool(pool);
    if (!res) throw new UserError(`No valid draw for the ${label}: too many of them share a household. Add people from other households or loosen the household names.`);
    Object.assign(pairs, res);
  }
  if (!Object.keys(pairs).length) throw new UserError("Nobody is in the draw yet. Add some people first.");
  return pairs;
}

const DEFAULT_SETTINGS = { title: "The Great Family Name Hat", budget: "", date: "", adultsDraw: false };
const MAX_FAILS = 6;
const LOCK_MS = 10 * 60 * 1000;

export function makeApi(store, env = {}) {
  const get = async (key, fallback) => (await store.get(key, { type: "json" })) ?? fallback;
  const set = (key, v) => store.setJSON(key, v);

  async function guard(key) {
    const fails = await get("fails", {});
    const f = fails[key];
    if (f && f.until && f.until > Date.now()) {
      const mins = Math.ceil((f.until - Date.now()) / 60000);
      throw new UserError(`Too many wrong PINs. The elves have locked this door for ${mins} more minute(s).`, 429);
    }
  }
  async function recordFail(key) {
    const fails = await get("fails", {});
    const prev = fails[key];
    const f = prev && !(prev.until && prev.until <= Date.now()) ? prev : { n: 0 };
    f.n = (f.n || 0) + 1;
    if (f.n >= MAX_FAILS) { f.until = Date.now() + LOCK_MS; f.n = 0; }
    fails[key] = f;
    await set("fails", fails);
  }
  async function clearFail(key) {
    const fails = await get("fails", {});
    if (fails[key]) { delete fails[key]; await set("fails", fails); }
  }

  async function findPerson(id) {
    const people = await get("people", []);
    const p = people.find((x) => x.id === id);
    if (!p) throw new UserError("That person isn't on the list. Check with Elf HR.", 404);
    return { p, people };
  }

  async function authPerson(id, pin) {
    const { p, people } = await findPerson(id);
    await guard(`p:${id}`);
    const pins = await get("pins", {});
    if (!pins[id]) throw new UserError("You haven't set a PIN yet.", 409);
    if (!checkPin(pin, pins[id])) { await recordFail(`p:${id}`); throw new UserError("Wrong PIN. Santa is watching. 👀", 401); }
    await clearFail(`p:${id}`);
    return { p, people };
  }

  async function authAdmin(pin) {
    await guard("admin");
    if (env.ADMIN_PIN) {
      if (String(pin) !== String(env.ADMIN_PIN)) { await recordFail("admin"); throw new UserError("Wrong organizer PIN. You are not Elf HR.", 401); }
    } else {
      const rec = await get("admin", null);
      if (!rec) throw new UserError("No organizer PIN set yet.", 409);
      if (!checkPin(pin, rec)) { await recordFail("admin"); throw new UserError("Wrong organizer PIN. You are not Elf HR.", 401); }
    }
    await clearFail("admin");
  }

  async function publicState() {
    const [people, pins, draw, settings, admin] = await Promise.all([
      get("people", []), get("pins", {}), get("draw", { done: false }), get("settings", {}), get("admin", null),
    ]);
    const ideas = {};
    await Promise.all(people.map(async (p) => { ideas[p.id] = await get(`ideas/${p.id}`, []); }));
    return {
      settings: { ...DEFAULT_SETTINGS, ...settings },
      people: people.map((p) => ({ ...p, claimed: !!pins[p.id] })),
      ideas,
      draw: { done: !!draw.done, ts: draw.ts || null },
      adminReady: !!(env.ADMIN_PIN || admin),
      emojis: EMOJIS,
    };
  }

  async function myInfo(p) {
    const draw = await get("draw", { done: false });
    if (!draw.done) return { me: p, giftee: null, inDraw: null };
    const gid = draw.pairs?.[p.id];
    if (!gid) return { me: p, giftee: null, inDraw: false };
    const people = await get("people", []);
    const g = people.find((x) => x.id === gid);
    return { me: p, inDraw: true, giftee: g ? { id: g.id, name: g.name, emoji: g.emoji, household: g.household } : null };
  }

  const routes = {
    async claim(b) {
      if (!validPin(b.pin)) throw new UserError("PIN must be exactly 4 digits.");
      const { p } = await findPerson(b.id);
      const pins = await get("pins", {});
      if (pins[b.id]) throw new UserError("Someone already set a PIN for this name. If that wasn't you, tell Elf HR immediately. 🚨", 409);
      pins[b.id] = makePin(b.pin);
      await set("pins", pins);
      return myInfo(p);
    },
    async me(b) {
      const { p } = await authPerson(b.id, b.pin);
      return myInfo(p);
    },
    async ideas(b) {
      await authPerson(b.id, b.pin);
      const key = `ideas/${b.id}`;
      const list = await get(key, []);
      if (b.op === "add") {
        const text = clean(b.text, 200);
        if (!text) throw new UserError("Type an actual idea. 'Surprise me' is how people end up with fruitcake.");
        if (list.length >= 25) throw new UserError("25 ideas max. This is a wish list, not a Costco run.");
        let link = clean(b.link, 500);
        if (link && !/^https:\/\//i.test(link)) {
          if (/^[\w.-]+\.[a-z]{2,}/i.test(link)) link = "https://" + link; else link = "";
        }
        list.push({ id: randomUUID().slice(0, 8), text, link, ts: Date.now() });
      } else if (b.op === "del") {
        const i = list.findIndex((x) => x.id === b.ideaId);
        if (i >= 0) list.splice(i, 1);
      } else throw new UserError("Unknown idea operation.");
      await set(key, list);
      return { ideas: list };
    },
    async admin(b) {
      if (b.op === "init") {
        if (env.ADMIN_PIN) throw new UserError("The organizer PIN is set on the server already.", 409);
        if (await get("admin", null)) throw new UserError("An organizer PIN already exists.", 409);
        if (!validAdminPin(b.pin)) throw new UserError("Organizer PIN must be 4–8 digits.");
        await set("admin", makePin(b.pin));
        return { ok: true };
      }
      await authAdmin(b.pin);
      const draw = await get("draw", { done: false });
      switch (b.op) {
        case "check": return { ok: true };
        case "settings": {
          const s = b.settings || {};
          const date = /^\d{4}-\d{2}-\d{2}$/.test(s.date || "") ? s.date : "";
          await set("settings", {
            title: clean(s.title, 60) || DEFAULT_SETTINGS.title,
            budget: clean(s.budget, 30), date, adultsDraw: !!s.adultsDraw,
          });
          return { ok: true };
        }
        case "savePerson": {
          const s = b.person || {};
          const name = clean(s.name, 40);
          if (!name) throw new UserError("Every elf needs a name.");
          const people = await get("people", []);
          const fields = {
            name, household: clean(s.household, 40),
            group: s.group === "adult" ? "adult" : "kid",
            emoji: EMOJIS.includes(s.emoji) ? s.emoji : "🎁",
          };
          if (draw.done) throw new UserError("Names are already drawn. Undo the draw before changing the list.", 409);
          if (people.some((x) => x.id !== s.id && norm(x.name) === norm(name))) throw new UserError("Two people with the same name will confuse the reindeer. Add a last initial.");
          if (s.id) {
            const p = people.find((x) => x.id === s.id);
            if (!p) throw new UserError("Person not found.", 404);
            Object.assign(p, fields);
          } else {
            if (people.length >= 60) throw new UserError("60 people max.");
            people.push({ id: randomUUID().slice(0, 8), ...fields });
          }
          await set("people", people);
          return { ok: true };
        }
        case "deletePerson": {
          if (draw.done) throw new UserError("Names are already drawn. Undo the draw first.", 409);
          const people = (await get("people", [])).filter((x) => x.id !== b.id);
          await set("people", people);
          const pins = await get("pins", {}); delete pins[b.id]; await set("pins", pins);
          await store.delete(`ideas/${b.id}`);
          return { ok: true };
        }
        case "resetPin": {
          const pins = await get("pins", {}); delete pins[b.id]; await set("pins", pins);
          await clearFail(`p:${b.id}`);
          return { ok: true };
        }
        case "draw": {
          if (draw.done) throw new UserError("Names are already drawn. Undo first if you really must.", 409);
          const people = await get("people", []);
          const settings = { ...DEFAULT_SETTINGS, ...(await get("settings", {})) };
          const pairs = drawPairs(people, settings);
          await set("draw", { done: true, ts: Date.now(), pairs });
          return { ok: true, count: Object.keys(pairs).length };
        }
        case "undraw": {
          await set("draw", { done: false });
          return { ok: true };
        }
        case "peek": {
          if (!draw.done) throw new UserError("Nothing to peek at. The hat is still full.");
          const people = await get("people", []);
          const name = (id) => people.find((x) => x.id === id)?.name || "(removed)";
          return { pairs: Object.entries(draw.pairs).map(([g, r]) => ({ giver: name(g), receiver: name(r) })) };
        }
        default: throw new UserError("Unknown organizer action.");
      }
    },
  };

  return {
    async handle(req) {
      const url = new URL(req.url);
      const route = url.pathname.replace(/^.*\/api\//, "").replace(/\/+$/, "");
      try {
        if (req.method === "GET" && route === "state") return json(await publicState());
        if (req.method !== "POST" || !routes[route]) return json({ error: "Not found" }, 404);
        let body;
        try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
        return json(await routes[route](body || {}));
      } catch (e) {
        if (e.publicMessage) return json({ error: e.publicMessage }, e.status);
        console.error(e);
        return json({ error: "Something went sideways at the North Pole. Try again." }, 500);
      }
    },
  };
}
