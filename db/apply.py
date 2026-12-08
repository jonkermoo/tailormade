"""Run a .sql file against Azure SQL, or dump the live schema.

    pip install pymssql
    export SQL_CONNECTION_STRING='...'   # same ODBC-style string as the Function App setting
    python db/apply.py db/migrations/001_tracker_tailor.sql
    python db/apply.py db/seed.sql
    python db/apply.py --dump            # tables, columns, indexes as they are live

The file is split into batches on lines that are just "GO". The connection
string is read from the environment and never printed.
"""
import os
import re
import sys

import pymssql


def connect():
    parts = dict(
        p.split("=", 1) for p in os.environ["SQL_CONNECTION_STRING"].split(";") if "=" in p
    )
    parts = {k.strip().lower(): v.strip() for k, v in parts.items()}
    host = parts["server"].removeprefix("tcp:").split(",")[0]
    user = parts.get("uid") or parts.get("user id")
    password = parts.get("pwd") or parts.get("password")
    return pymssql.connect(server=host, user=user, password=password,
                           database=parts.get("database") or parts.get("initial catalog"),
                           login_timeout=90, timeout=120, autocommit=False)


DUMP = """
SELECT t.name AS tbl, c.column_id, c.name AS col, ty.name AS type, c.max_length,
       c.is_nullable, c.is_identity
FROM sys.tables t
JOIN sys.columns c ON c.object_id = t.object_id
JOIN sys.types ty ON ty.user_type_id = c.user_type_id
ORDER BY t.name, c.column_id;
"""
DUMP_INDEXES = """
SELECT t.name AS tbl, i.name AS idx, i.type_desc, i.is_unique, i.is_primary_key,
       STRING_AGG(c.name, ',') WITHIN GROUP (ORDER BY ic.key_ordinal) AS cols
FROM sys.indexes i
JOIN sys.tables t ON t.object_id = i.object_id
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
WHERE i.name IS NOT NULL
GROUP BY t.name, i.name, i.type_desc, i.is_unique, i.is_primary_key
ORDER BY t.name, i.name;
"""


def dump(conn):
    cur = conn.cursor()
    cur.execute(DUMP)
    last = None
    for tbl, _, col, typ, length, nullable, ident in cur.fetchall():
        if tbl != last:
            print(f"\n{tbl}")
            last = tbl
        size = "" if length in (None, -1) or typ not in ("nvarchar", "varchar", "char", "nchar") \
            else f"({length // 2 if typ.startswith('n') else length})"
        if length == -1:
            size = "(MAX)"
        print(f"  {col:<18} {typ}{size}{' NULL' if nullable else ''}{' IDENTITY' if ident else ''}")
    print("\nindexes")
    cur.execute(DUMP_INDEXES)
    for tbl, idx, kind, uniq, pk, cols in cur.fetchall():
        print(f"  {tbl}.{idx}: {kind.lower()}{' unique' if uniq else ''}{' pk' if pk else ''} ({cols})")
    cur.execute("SELECT t.name, SUM(p.rows) FROM sys.tables t JOIN sys.partitions p "
                "ON p.object_id = t.object_id AND p.index_id IN (0,1) GROUP BY t.name ORDER BY t.name")
    print("\nrow counts")
    for tbl, n in cur.fetchall():
        print(f"  {tbl}: {n}")


def run_file(conn, path):
    text = open(path, encoding="utf-8").read()
    batches = [b for b in re.split(r"^\s*GO\s*$", text, flags=re.M | re.I) if b.strip()]
    cur = conn.cursor()
    for i, batch in enumerate(batches, 1):
        cur.execute(batch)
        while True:
            if cur.description:
                for row in cur.fetchall():
                    print("  ", row)
            if not cur.nextset():
                break
        print(f"batch {i}/{len(batches)} ok")
    conn.commit()


if __name__ == "__main__":
    conn = connect()
    if sys.argv[1:] == ["--dump"]:
        dump(conn)
    else:
        for path in sys.argv[1:]:
            print(path)
            run_file(conn, path)
    conn.close()
