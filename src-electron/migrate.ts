import { DatabaseSync } from "node:sqlite";
import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  copyFileSync,
  renameSync,
  constants,
  chmodSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import { Store } from "./store.js";
import { digest, root, active, sourcePath } from "./paths.js";
import {
  person,
  recordBody,
  relation,
  term,
  type Body,
  type Term,
  type Person,
  type Write,
} from "../src/types/model.js";

const tables = [
  "births",
  "marriages",
  "deaths",
  "names",
  "surnames",
  "locations",
] as const;
type Table = (typeof tables)[number];
type Raw = Record<string, string | number | null>;
const types = {
  births: "Birth",
  marriages: "Marriage",
  deaths: "Death",
  names: "Name",
  surnames: "Surname",
  locations: "Place",
} as const;
const text = (v: unknown) => (v == null ? "" : String(v));
const age = (v: unknown) => (text(v) === "-1" ? "" : text(v));
const fields = (value: unknown) => (value ? String(value).split(",") : []);
const keyFor = (row: Raw) => text(row.id ?? row.name);
const refFor = (t: Table, row: Raw) =>
  row.id != null
    ? t[0].toUpperCase() + row.id
    : t + "-" + digest(keyFor(row)).slice(0, 32);
const marital = (v: unknown, bride: boolean) =>
  Number(v) === 1
    ? bride
      ? "Widow"
      : "Widower"
    : Number(v) === 2
      ? "Widowed twice"
      : "";
function dictionary(table: Table, r: Raw): Term {
  return term.parse({
    id: refFor(table, r),
    kind: types[table],
    name: r.name,
    canonical: r.canonical,
    sex: text(r.sex),
    coordinates: text(r.location),
  });
}
function convert(t: Table, r: Raw, duplicate: boolean): Write {
  const id = refFor(t, r),
    people: Person[] = [],
    relations: Body["relations"] = [];
  const issues: string[] = duplicate ? ["Repeated register number"] : [];
  const add = (id: string, role: string, data: Record<string, unknown>) => {
    people.push(person.parse({ id, role, ...data }));
    return id;
  };
  const relate = (subject: string, predicate: string, object: string) =>
    relations.push(relation.parse({ subject, predicate, object }));
  const parents = (prefix: string, target: string) => {
    for (const who of ["Father", "Mother"]) {
      const field = prefix ? prefix + who : who.toLowerCase();
      const given = text(r[field + "Name"]),
        surname = text(r[field + "Surname"]);
      if (!given && !surname) continue;
      const role = prefix
        ? (prefix === "male" ? "Groom" : "Bride") + "’s " + who.toLowerCase()
        : who;
      relate(add(field, role, { given, surname }), who, target);
    }
  };
  if (t === "births") {
    const child = add("child", "Child", {
      given: r.name,
      otherNames: r.name2,
      estate: r.type,
    });
    parents("", child);
    const list: Record<string, string>[] = JSON.parse(String(r.patrini));
    list.forEach((g, i) => {
      const gp = add("patrini" + i, "Godparent", {
        given: g.name,
        surname: g.surname,
        place: g.location,
        estate: g.type,
        status: g.wifeType,
      });
      relate(gp, "Godparent", child);
      if (g.wifesHusbandName)
        relate(
          add("husband" + i, "Godparent’s husband", {
            given: g.wifesHusbandName,
          }),
          "Husband",
          gp,
        );
    });
  } else if (t === "marriages") {
    for (const prefix of ["male", "female"]) {
      const bride = prefix === "female",
        num = r[prefix + "NumMar"],
        a = r[prefix + "Age"];
      add(prefix, bride ? "Bride" : "Groom", {
        given: r[prefix + "Name"],
        surname: r[prefix + "Surname"],
        age: age(a),
        place: r[prefix + "From"],
        estate: r[prefix + "Type"],
        status: marital(num, bride),
        original: prefix + "NumMar = " + num,
      });
      parents(prefix, prefix);
      if (age(a) && (Number(a) < 12 || Number(a) > 120))
        issues.push("Check marriage age " + a);
    }
    relate("male", "Spouse", "female");
    fields(r.witnesses).forEach((raw, i) => {
      const parts = raw.split("|");
      if (parts.length !== 3 && parts.length !== 4)
        throw Error("Review witness encoding in " + id);
      const [estate, given, surname, place] = parts;
      add("witness" + i, "Witness", { estate, given, surname, place });
    });
  } else {
    const dead = add("deceased", "Deceased", {
      given: r.name,
      surname: r.surname,
      place: r.location,
      age: age(r.age),
    });
    parents("", dead);
    if (r.uxorName || r.uxorSurname)
      relate(
        add("uxor", "Spouse", { given: r.uxorName, surname: r.uxorSurname }),
        "Spouse",
        dead,
      );
    fields(r.leftChildren).forEach((given, i) =>
      relate(add("child" + i, "Surviving child", { given }), "Child", dead),
    );
    if (Number(r.age) > 120) issues.push("Check death age " + r.age);
    if (/actual death/i.test(text(r.comment)))
      issues.push("Check event year against note");
  }
  if (/[?*]/.test(JSON.stringify(r))) issues.push("Uncertain text");
  const body = recordBody.parse({
    kind: types[t],
    year: text(r.year),
    number: text(r.recordNo),
    source: text(r.source),
    location: text(r.location),
    notes: text(r.comment),
    burial: text(r.gravesite),
    cause: text(r.reason),
    mode: text(r.mode),
    people,
    relations,
    flags: issues.join(" · "),
  });
  return {
    id,
    revision: 0,
    body,
    state: "Indexed",
    note: "Imported from " + t + " #" + r.id,
  };
}
function inspect(source: DatabaseSync, db: Store, write: boolean) {
  const counts: Record<string, number> = {},
    roles: Record<string, number> = {};
  let values = 0,
    notes = 0;
  const actual = source
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'",
    )
    .all()
    .map((r) => String(r.name))
    .sort();
  assert.deepEqual(
    actual,
    [...tables].sort(),
    "Unexpected source tables. Review the schema before importing.",
  );
  for (const t of tables) {
    const rows = source
      .prepare("SELECT * FROM " + t + " ORDER BY rowid")
      .all() as Raw[];
    counts[t] = rows.length;
    const number = (r: Raw) => JSON.stringify([r.source, r.year, r.recordNo]);
    const freq = new Map<string, number>();
    if ("id" in (rows[0] || {}))
      for (const r of rows) freq.set(number(r), (freq.get(number(r)) || 0) + 1);
    for (const raw of rows) {
      const r = { ...raw },
        ref = refFor(t, r),
        key = keyFor(r);
      if (write)
        db.run(
          "INSERT INTO legacy_rows VALUES(?,?,?,?)",
          t,
          key,
          ref,
          JSON.stringify(r),
        );
      else {
        const stored = db.one<{ ref: string; payload: string }>(
          "SELECT ref,payload FROM legacy_rows WHERE source_table=? AND source_key=?",
          t,
          key,
        );
        assert.equal(stored?.ref, ref);
        assert.deepStrictEqual(
          JSON.parse(stored!.payload),
          r,
          "Original value mismatch at " + ref,
        );
      }
      values += Object.keys(r).length;
      if (r.id == null) {
        const d = dictionary(t, r);
        if (write) {
          db.putTerm(d);
          db.run(
            "INSERT INTO initial_terms VALUES(?,?)",
            ref,
            JSON.stringify(d),
          );
        } else {
          assert.deepEqual(
            JSON.parse(
              db.one<{ data: string }>(
                "SELECT data FROM initial_terms WHERE id=?",
                ref,
              )!.data,
            ),
            d,
          );
          if (
            !db.one(
              "SELECT 1 FROM changes WHERE action='term' AND json_extract(value,'$.id')=? LIMIT 1",
              ref,
            )
          )
            assert.deepEqual(db.data("terms", ref), d);
        }
        continue;
      }
      const w = convert(t, r, (freq.get(number(r)) || 0) > 1);
      if (write) db.index(w, "Legacy import");
      else {
        const v = db.one<{ body: string; actor: string }>(
          "SELECT body,actor FROM versions WHERE id=? AND revision=1",
          ref,
        );
        assert.equal(v?.actor, "Legacy import");
        assert.deepEqual(
          JSON.parse(v!.body),
          w.body,
          "Mapped fields mismatch at " + ref,
        );
        const live = db.one<{ body: string; revision: number }>(
          "SELECT body,revision FROM entries WHERE id=?",
          ref,
        )!;
        if (live.revision === 1)
          assert.deepEqual(JSON.parse(live.body), w.body);
        assert.deepEqual(
          db
            .all<{ data: string }>(
              "SELECT data FROM mentions WHERE entry=? ORDER BY rowid",
              ref,
            )
            .map((m) => JSON.parse(m.data)),
          JSON.parse(live.body).people,
        );
      }
      for (const p of w.body.people) roles[p.role] = (roles[p.role] || 0) + 1;
      if (w.body.notes) notes++;
    }
  }
  const rows = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.equal(
    db.one<{ n: number }>("SELECT count(*) n FROM legacy_rows")!.n,
    rows,
  );
  return {
    counts,
    roles,
    rows,
    values,
    notes,
    entries: counts.births + counts.marriages + counts.deaths,
    dictionaries: counts.names + counts.surnames + counts.locations,
  };
}
function checksum(path: string) {
  return digest(readFileSync(path));
}
function check(db: DatabaseSync) {
  assert.deepEqual(
    db
      .prepare("PRAGMA integrity_check")
      .all()
      .map((r) => r.integrity_check),
    ["ok"],
  );
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
}
export function migrate(file = sourcePath, base = root, verifyOnly = false) {
  const input = resolve(file),
    dir = active(base);
  if (
    !existsSync(input) ||
    ["-wal", "-journal"].some((s) => existsSync(input + s))
  )
    throw Error(
      "Select a closed, existing legacy database with no journal or WAL.",
    );
  const hash = checksum(input),
    existing = existsSync(dir);
  if (verifyOnly && !existing) throw Error("No migrated library");
  const source = new DatabaseSync(input, { readOnly: true });
  try {
    source.exec("PRAGMA query_only=ON; BEGIN");
    check(source);
    let work = dir;
    if (!existing) {
      mkdirSync(base, { recursive: true, mode: 0o700 });
      work = mkdtempSync(join(base, "import-"));
      copyFileSync(
        input,
        join(work, "original.sqlite"),
        constants.COPYFILE_EXCL,
      );
      chmodSync(join(work, "original.sqlite"), 0o400);
      mkdirSync(join(work, "media"));
      const dest = new Store(work, "create");
      try {
        dest.transaction(() => {
          dest.run("INSERT INTO meta VALUES('sourceHash',?)", hash);
          dest.db.exec(
            "CREATE TABLE initial_terms(id TEXT PRIMARY KEY,data TEXT NOT NULL)",
          );
          inspect(source, dest, true);
        });
        dest.db.exec("ANALYZE");
      } finally {
        dest.close();
      }
    }
    const target = new Store(work, "read");
    let report;
    try {
      assert.equal(
        target.meta("sourceHash"),
        hash,
        "Source differs from the existing library. Nothing was replaced.",
      );
      assert.equal(checksum(join(work, "original.sqlite")), hash);
      check(target.db);
      report = { sha256: hash, ...inspect(source, target, false) };
      assert.equal(checksum(input), hash);
    } finally {
      target.close();
    }
    if (!existing) {
      writeFileSync(
        join(work, "migration.json"),
        JSON.stringify(report, null, 2),
      );
      renameSync(work, dir);
    }
    return {
      folder: dir,
      action: existing ? "Verified existing library" : "Imported and verified",
      ...report,
    };
  } finally {
    source.close();
  }
}
if (require.main === module) {
  const args = process.argv.slice(2);
  console.log(
    JSON.stringify(
      migrate(
        args.find((a) => a !== "--verify"),
        root,
        args.includes("--verify"),
      ),
      null,
      2,
    ),
  );
}
