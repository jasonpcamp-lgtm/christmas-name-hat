# Tests the Supabase functions against a local Postgres.
# Usage: python3 test/test_sql.py   (expects schema.sql loaded into db "hat")
import collections
import psycopg
from rpc import connect, rpc

c = connect()

def ok(cond, msg):
    assert cond, msg

# --- the public role cannot touch tables or helpers directly ---
for sql in ["select * from hat_pairs", "select * from hat_pins", "insert into hat_people(name) values ('x')",
            "select _hat_my_info('x')", "select _hat_draw_pool('kid','kids')"]:
    try:
        c.execute(sql)
        raise SystemExit(f"anon should be blocked: {sql}")
    except psycopg.errors.InsufficientPrivilege:
        pass
print("✓ anon role blocked from tables and helper functions")

A = lambda op, **d: rpc(c, "hat_admin", {"p_pin": "1225", "p_op": op, "p_data": d})
r = rpc(c, "hat_admin", {"p_pin": "1225", "p_op": "init"}); ok(r == {"ok": True}, r)
r = rpc(c, "hat_admin", {"p_pin": "9999", "p_op": "init"}); ok(r["status"] == 409, r)
r = rpc(c, "hat_admin", {"p_pin": "0000", "p_op": "check"}); ok(r["status"] == 401, r)

crew = [("Charlie", "Camp", "kid"), ("Myles", "Camp", "kid"), ("Jackson", "Camp", "kid"),
        ("Ava", "Smith", "kid"), ("Liam", "Smith", "kid"), ("Nora", "Jones", "kid"),
        ("Aunt Kim", "Smith", "adult"), ("Aunt Beth", "Jones", "adult")]
for n, hh, g in crew:
    r = A("savePerson", person={"name": n, "household": hh, "group": g, "emoji": "🎅"}); ok(r == {"ok": True}, r)
r = A("savePerson", person={"name": "charlie"}); ok("same name" in r["error"], r)

st = rpc(c, "hat_state")
ok(st["settings"]["adultsDraw"] is False, "kids-only by default")
people = {p["name"]: p for p in st["people"]}
byid = {p["id"]: p for p in st["people"]}
ch = people["Charlie"]["id"]

r = rpc(c, "hat_claim", {"p_id": ch, "p_pin": "12a4"}); ok(r["status"] == 400, r)
r = rpc(c, "hat_claim", {"p_id": ch, "p_pin": "1234"}); ok(r["giftee"] is None and r["me"]["name"] == "Charlie", r)
r = rpc(c, "hat_claim", {"p_id": ch, "p_pin": "5555"}); ok(r["status"] == 409, r)
I = lambda **k: rpc(c, "hat_ideas", {"p_id": ch, "p_pin": "1234", **k})
r = I(p_op="add", p_text="<img src=x onerror=alert(1)> Lego", p_link="javascript:alert(1)"); ok(r["ideas"][0]["link"] == "", r)
r = I(p_op="add", p_text="Book", p_link="amazon.com/x"); ok(r["ideas"][1]["link"] == "https://amazon.com/x", r)
first_idea = r["ideas"][0]["id"]
r = I(p_op="add", p_text="   "); ok(r["status"] == 400, r)
r = I(p_op="del", p_idea=first_idea); ok(len(r["ideas"]) == 1, r)
st_priv = rpc(c, "hat_state")
ok("Book" not in str(st_priv) and st_priv["ideaCounts"][ch] == 1, "state shows counts only, never idea text")
r = rpc(c, "hat_me", {"p_id": ch, "p_pin": "1234"}); ok([i["text"] for i in r["myIdeas"]] == ["Book"] and r["gifteeIdeas"] == [], r)
r = rpc(c, "hat_ideas", {"p_id": ch, "p_pin": "9999", "p_op": "add", "p_text": "hack"}); ok(r["status"] == 401, r)
print("✓ admin init/check, people, PIN claim, wish list add/delete, link cleaning")

# --- draw rules, many times ---
seen = set()
for i in range(150):
    r = A("draw"); ok(r.get("count") == 6, r)
    for k in st["people"]:
        if k["group"] == "adult":
            ok(rpc(c, "hat_admin", {"p_pin": "1225", "p_op": "check"})["ok"], "x")
    peek = A("peek")["pairs"]
    ok(len(peek) == 6, peek)
    recv = collections.Counter(p["receiver"] for p in peek)
    ok(all(v == 1 for v in recv.values()), "each kid receives once")
    for p in peek:
        g, rcv = people[p["giver"]], people[p["receiver"]]
        ok(g["group"] == "kid" and rcv["group"] == "kid", "kids only")
        ok(g["household"] != rcv["household"], f"same household {p}")
        seen.add((p["giver"], p["receiver"]))
    A("undraw")
print(f"✓ 150 draws: kids only, no self, no same household, each once (distinct pairings seen: {len(seen)})")

# --- impossible draw is explained ---
A("savePerson", person={"name": "Zed", "household": "Camp", "group": "kid"})
r = A("draw"); ok("more than half" in r["error"], r)
zed = [p for p in rpc(c, "hat_state")["people"] if p["name"] == "Zed"][0]["id"]
A("deletePerson", id=zed)

# --- secrecy + me ---
A("draw")
st2 = rpc(c, "hat_state")
ok("pairs" not in str(st2) and "receiver" not in str(st2), "state never leaks pairings")
r = rpc(c, "hat_me", {"p_id": ch, "p_pin": "1234"}); ok(r["inDraw"] is True and r["giftee"]["name"], r)
# the giftee's list reaches only the person who drew them
giftee = r["giftee"]["id"]
santa = [p for p in A("peek")["pairs"] if people[p["receiver"]]["id"] == giftee][0]
if True:
    gp = "7777"
    rpc(c, "hat_claim", {"p_id": giftee, "p_pin": gp})
    rpc(c, "hat_ideas", {"p_id": giftee, "p_pin": gp, "p_op": "add", "p_text": "Secret drone"})
    r = rpc(c, "hat_me", {"p_id": ch, "p_pin": "1234"})
    ok([i["text"] for i in r["gifteeIdeas"]] == ["Secret drone"], r)
    others = [p for p in st["people"] if p["group"] == "kid" and p["id"] not in (ch, giftee)]
    o = others[0]["id"]; rpc(c, "hat_claim", {"p_id": o, "p_pin": "8888"})
    r = rpc(c, "hat_me", {"p_id": o, "p_pin": "8888"})
    ok("Secret drone" not in str(r) or r["giftee"]["id"] == giftee, "only giftee's Santa sees the list")
    ok("Secret drone" not in str(rpc(c, "hat_state")), "state never shows idea text")
print("✓ wish lists private: own list + drawn giftee's list only")
ok(byid[r["giftee"]["id"]]["household"] != "Camp", r)
r = A("savePerson", person={"name": "Late"}); ok(r["status"] == 409, r)
# adult claims, sits out
kim = people["Aunt Kim"]["id"]
rpc(c, "hat_claim", {"p_id": kim, "p_pin": "2222"})
r = rpc(c, "hat_me", {"p_id": kim, "p_pin": "2222"}); ok(r["inDraw"] is False, r)
print("✓ secrecy: state hides pairings; kid sees own giftee; parent sits out")

# --- lockout + reset ---
for _ in range(6):
    rpc(c, "hat_me", {"p_id": ch, "p_pin": "0000"})
r = rpc(c, "hat_me", {"p_id": ch, "p_pin": "1234"}); ok(r["status"] == 429, r)
A("resetPin", id=ch)
r = rpc(c, "hat_claim", {"p_id": ch, "p_pin": "4321"}); ok(r["inDraw"] is True, r)
for _ in range(6):
    rpc(c, "hat_admin", {"p_pin": "0000", "p_op": "check"})
r = rpc(c, "hat_admin", {"p_pin": "1225", "p_op": "check"}); ok(r["status"] == 429, r)
print("✓ lockout after 6 wrong PINs (kids and organizer); reset PIN works")
print("ALL TESTS PASSED")
