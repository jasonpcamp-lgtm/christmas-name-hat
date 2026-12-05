# Local stand-in for Supabase's /rest/v1/rpc endpoint: calls a function
# as the restricted `anon` role with named JSON arguments.
import json
import psycopg

ALLOWED = {"hat_state", "hat_claim", "hat_me", "hat_ideas", "hat_admin"}
SIGS = {
    "hat_state": [],
    "hat_claim": ["p_id", "p_pin"],
    "hat_me": ["p_id", "p_pin"],
    "hat_ideas": ["p_id", "p_pin", "p_op", "p_text", "p_link", "p_idea"],
    "hat_admin": ["p_pin", "p_op", "p_data"],
}


def connect(dsn="dbname=hat user=postgres password=pw host=127.0.0.1"):
    conn = psycopg.connect(dsn, autocommit=True)
    conn.execute("set role anon")
    return conn


def rpc(conn, fn, args=None):
    if fn not in ALLOWED:
        raise ValueError("not allowed")
    args = args or {}
    names = SIGS[fn]
    params = []
    for n in names:
        v = args.get(n)
        params.append(json.dumps(v) if n == "p_data" and v is not None else v)
    casts = ["%s::jsonb" if n == "p_data" else "%s" for n in names]
    sql = f"select {fn}({', '.join(f'{n} => {c}' for n, c in zip(names, casts))})"
    return conn.execute(sql, params).fetchone()[0]
