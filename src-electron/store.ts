import {
  DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from "node:sqlite";
import { join } from "node:path";
import { existsSync } from "node:fs";
import {
  type Body,
  type Write,
  type Version,
  type Entry,
  type Summary,
  type Book,
  type Scan,
  type Term,
  type Link,
  type Stats,
  type GraphNode,
  fullName,
  title,
  fold,
  loose,
  writeRequest,
  term,
  link,
  volume,
  scan,
} from "../src/types/model.js";

export const columns =
  "id,kind,number,year,source,location,title,state,revision,flags";
const schema = `
CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE legacy_rows(source_table TEXT,source_key TEXT,ref TEXT UNIQUE NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(source_table,source_key));
CREATE TRIGGER immutable_update BEFORE UPDATE ON legacy_rows BEGIN SELECT RAISE(ABORT,'Original values are immutable'); END;
CREATE TRIGGER immutable_delete BEFORE DELETE ON legacy_rows BEGIN SELECT RAISE(ABORT,'Original values are immutable'); END;
CREATE TABLE entries(id TEXT PRIMARY KEY,kind TEXT,number TEXT,year TEXT,source TEXT,location TEXT,title TEXT,state TEXT,revision INTEGER,flags TEXT,modified INTEGER,body TEXT NOT NULL CHECK(json_valid(body)));
CREATE INDEX numbered ON entries(kind,year,number,source);
CREATE INDEX last_modified ON entries(modified);
CREATE TABLE versions(id TEXT REFERENCES entries,revision INTEGER,created TEXT DEFAULT CURRENT_TIMESTAMP,actor TEXT,note TEXT,state TEXT,body TEXT,PRIMARY KEY(id,revision));
CREATE TABLE mentions(entry TEXT REFERENCES entries,id TEXT,role TEXT,given TEXT,surname TEXT,place TEXT,status TEXT,data TEXT,PRIMARY KEY(entry,id));
CREATE INDEX surnames ON mentions(surname);
CREATE INDEX names ON mentions(given);
CREATE INDEX places ON mentions(place);
CREATE TABLE relations(entry TEXT REFERENCES entries,subject TEXT,predicate TEXT,object TEXT,FOREIGN KEY(entry,subject) REFERENCES mentions(entry,id),FOREIGN KEY(entry,object) REFERENCES mentions(entry,id));
CREATE TABLE terms(id TEXT PRIMARY KEY,kind TEXT,name TEXT,canonical TEXT,data TEXT);
CREATE INDEX variants ON terms(kind,canonical);
CREATE TABLE books(id TEXT PRIMARY KEY,data TEXT);
CREATE TABLE pages(id TEXT PRIMARY KEY,book TEXT REFERENCES books,asset TEXT,data TEXT);
CREATE TABLE entry_pages(entry TEXT REFERENCES entries,page TEXT REFERENCES pages,PRIMARY KEY(entry,page));
CREATE TABLE links(a TEXT,personA TEXT,b TEXT,personB TEXT,decision TEXT,notes TEXT,PRIMARY KEY(a,personA,b,personB));
CREATE TABLE changes(seq INTEGER PRIMARY KEY,at TEXT DEFAULT CURRENT_TIMESTAMP,actor TEXT,action TEXT,previous TEXT,value TEXT);
CREATE TABLE drafts(id TEXT PRIMARY KEY,title TEXT,data TEXT);
CREATE TABLE submissions(job TEXT PRIMARY KEY,entry TEXT REFERENCES entries,payload TEXT NOT NULL);
CREATE VIRTUAL TABLE words USING fts5(content,tokenize='unicode61 remove_diacritics 2');
PRAGMA user_version=1;`;

function words(data: unknown): string {
  if (typeof data === "string") return data;
  if (!data || typeof data !== "object") return "";
  return Object.entries(data)
    .filter(([k]) => !["id", "subject", "object", "region", "page"].includes(k))
    .map(([, v]) => words(v))
    .join(" ");
}

export class Store {
  readonly db: DatabaseSync;
  private prepared = new Map<string, StatementSync>();
  constructor(
    readonly folder: string,
    mode: "create" | "open" | "read" = "open",
  ) {
    const path = join(folder, "register.sqlite");
    if (mode === "create" ? existsSync(path) : !existsSync(path))
      throw Error(
        mode === "create"
          ? "Library already exists"
          : "Missing register.sqlite. Run yarn migrate or restore a complete library.",
      );
    this.db = new DatabaseSync(path, { readOnly: mode === "read" });
    this.db.function("gene_fold", { deterministic: true }, (value) =>
      fold(String(value ?? "")),
    );
    this.db.function("literal_text", { deterministic: true }, (id, body) =>
      fold(String(id) + " " + words(JSON.parse(String(body)))),
    );
    this.db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
    if (mode === "create") this.db.exec(schema);
    if (
      this.one<{ user_version: number }>("PRAGMA user_version")
        ?.user_version !== 1
    )
      throw Error("Unsupported library version");
  }
  close() {
    this.db.close();
  }
  stmt(sql: string) {
    let s = this.prepared.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      if (this.prepared.size >= 128) this.prepared.clear();
      this.prepared.set(sql, s);
    }
    return s;
  }
  all<T>(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).all(...args) as T[];
  }
  one<T>(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).get(...args) as T | undefined;
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.stmt(sql).run(...args);
  }
  transaction<T>(fn: () => T) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  meta(key: string) {
    return (
      this.one<{ value: string }>("SELECT value FROM meta WHERE key=?", key)
        ?.value || ""
    );
  }
  raw(ref: string) {
    const row = this.one<{ payload: string }>(
      "SELECT payload FROM legacy_rows WHERE ref=?",
      ref,
    );
    return row ? JSON.parse(row.payload) : undefined;
  }
  data<T>(table: "books" | "pages" | "drafts" | "terms", id: string) {
    const row = this.one<{ data: string }>(
      `SELECT data FROM ${table} WHERE id=?`,
      id,
    );
    return row ? (JSON.parse(row.data) as T) : undefined;
  }
  list<T>(table: "books" | "pages" | "terms") {
    return this.all<{ data: string }>(
      `SELECT data FROM ${table} ORDER BY rowid`,
    ).map((r) => JSON.parse(r.data) as T);
  }
  stats(agent = false): Stats {
    const counts: Record<string, number> = {};
    for (const r of this.all<{ k: string; n: number }>(
      "SELECT kind k,count(*) n FROM entries WHERE state!='Archived' GROUP BY kind UNION ALL SELECT state,count(*) FROM entries GROUP BY state",
    ))
      counts[r.k] = r.n;
    const summary = this.one<{ years: string; flagged: number }>(
      "SELECT min(year)||'–'||max(year) years, sum(flags!='') flagged FROM entries WHERE state!='Archived'",
    )!;
    return {
      counts,
      years: summary.years || "",
      flagged: Number(summary.flagged),
      agent,
      folder: this.folder,
      sourceHash: this.meta("sourceHash"),
      books: this.list<Book>("books"),
      pages: this.list<Scan>("pages").sort((a, b) => a.position - b.position),
      scratch: this.all("SELECT id,title FROM drafts ORDER BY rowid DESC"),
    };
  }
  entry(id: string): Entry {
    const row = this.one<Summary & { body: string }>(
      `SELECT ${columns},body FROM entries WHERE id=?`,
      id,
    );
    if (!row) throw Error("Entry not found");
    return {
      ...row,
      body: JSON.parse(row.body),
      legacy: this.raw(id),
      history: this.all<Omit<Version, "body"> & { body: string }>(
        "SELECT revision,created,actor,note,state,body FROM versions WHERE id=? ORDER BY revision DESC",
        id,
      ).map((r) => ({ ...r, body: JSON.parse(r.body) })),
      links: this.all<Link>(
        "SELECT * FROM links WHERE (a=? OR b=?) AND decision!='Removed'",
        id,
        id,
      ),
    };
  }
  // All projections are replaced in the same transaction as their source revision.
  index(w: Write, actor: string) {
    const { id, body: r, state, note } = w;
    const json = JSON.stringify(r);
    const place =
      r.location ||
      [
        ...new Set(
          r.people
            .filter((p) =>
              ["Groom", "Bride", "Deceased", "Child"].includes(p.role),
            )
            .map((p) => p.place)
            .filter(Boolean),
        ),
      ].join(" · ");
    this.run(
      `INSERT INTO entries VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
  kind=excluded.kind,number=excluded.number,year=excluded.year,source=excluded.source,location=excluded.location,title=excluded.title,state=excluded.state,revision=excluded.revision,flags=excluded.flags,modified=excluded.modified,body=excluded.body`,
      id,
      r.kind,
      r.number,
      r.year,
      r.source,
      place,
      title(r),
      state,
      w.revision + 1,
      r.flags,
      Date.now(),
      json,
    );
    this.run(
      "INSERT INTO versions(id,revision,actor,note,state,body) VALUES(?,?,?,?,?,?)",
      id,
      w.revision + 1,
      actor,
      note,
      state,
      json,
    );
    if (w.revision) {
      this.run("DELETE FROM relations WHERE entry=?", id);
      this.run("DELETE FROM mentions WHERE entry=?", id);
      this.run("DELETE FROM entry_pages WHERE entry=?", id);
    }
    for (const p of r.people)
      this.run(
        "INSERT INTO mentions VALUES(?,?,?,?,?,?,?,?)",
        id,
        p.id,
        fold(p.role),
        fold(p.given),
        fold(p.surname),
        fold(p.place),
        fold(p.status),
        JSON.stringify(p),
      );
    for (const l of r.relations)
      this.run(
        "INSERT INTO relations VALUES(?,?,?,?)",
        id,
        l.subject,
        fold(l.predicate),
        l.object ?? null,
      );
    for (const page of new Set(r.regions.map((x) => x.page)))
      this.run("INSERT INTO entry_pages VALUES(?,?)", id, page);
    this.run(
      "INSERT OR REPLACE INTO words(rowid,content) SELECT rowid,? FROM entries WHERE id=?",
      loose(id + " " + words(r)),
      id,
    );
  }
  write(input: Write, actor = "Researcher") {
    const w = writeRequest.parse(input);
    this.transaction(() => {
      const old = this.one<Summary>(
        "SELECT revision,kind FROM entries WHERE id=?",
        w.id,
      );
      if (
        (old?.revision ?? 0) !== w.revision ||
        (old && old.kind !== w.body.kind)
      )
        throw Error("Entry has changed. Reopen it before saving.");
      if (old) {
        const ids = new Set(w.body.people.map((p) => p.id));
        for (const l of this.entry(w.id).links)
          if (!ids.has(l.a === w.id ? l.personA : l.personB))
            throw Error(
              "Remove the research link before removing this participant.",
            );
      }
      this.index(w, actor);
      this.run("DELETE FROM drafts WHERE id=?", w.id);
      if (w.state !== "Draft" && w.state !== "Archived") this.learn(w.body);
    });
    return this.entry(w.id);
  }
  learn(r: Body) {
    const seen = new Set(
      this.list<Term>("terms").map((t) => t.kind + ":" + fold(t.name)),
    );
    const add = (kind: Term["kind"], name: string) => {
      const k = kind + ":" + fold(name);
      if (
        !name.trim() ||
        seen.has(k) ||
        /[?*.]/.test(name) ||
        name.length > 500
      )
        return;
      seen.add(k);
      this.putTerm(
        term.parse({ id: crypto.randomUUID(), kind, name, canonical: name }),
      );
    };
    for (const p of r.people) {
      add("Name", p.given);
      add("Surname", p.surname);
      add("Place", p.place);
    }
    add("Place", r.location);
    add("Place", r.burial);
    for (const e of r.events) add("Place", e.place);
  }
  saveDraft(input: Write) {
    const w = writeRequest.parse(input);
    this.run(
      "INSERT OR REPLACE INTO drafts VALUES (?,?,?)",
      w.id,
      w.body.kind + " · " + title(w.body),
      JSON.stringify(w),
    );
    return true;
  }
  log(action: string, old: unknown, value: unknown, actor = "Researcher") {
    this.run(
      "INSERT INTO changes(actor,action,previous,value) VALUES (?,?,?,?)",
      actor,
      action,
      JSON.stringify(old ?? null),
      JSON.stringify(value),
    );
  }
  putTerm(t: Term) {
    this.run(
      "INSERT OR REPLACE INTO terms VALUES(?,?,?,?,?)",
      t.id,
      t.kind,
      fold(t.name),
      fold(t.canonical),
      JSON.stringify(t),
    );
  }
  setTerm(input: Term) {
    const t = term.parse(input);
    return this.transaction(() => {
      const old = this.data<Term>("terms", t.id);
      if (old && old.kind !== t.kind) throw Error("Cannot change dictionary");
      this.putTerm(t);
      this.log("term", old, t);
      return t;
    });
  }
  setBook(input: Book) {
    const b = volume.parse(input);
    return this.transaction(() => {
      this.log("book", this.data("books", b.id), b);
      this.run(
        "INSERT INTO books VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        b.id,
        JSON.stringify(b),
      );
      return b;
    });
  }
  putPage(p: Scan) {
    this.run(
      "INSERT INTO pages VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      p.id,
      p.book,
      p.asset,
      JSON.stringify(p),
    );
  }
  setPage(input: Scan) {
    const p = scan.parse(input),
      old = this.data<Scan>("pages", p.id);
    if (
      !old ||
      p.asset !== old.asset ||
      p.book !== old.book ||
      p.pdfPage !== old.pdfPage ||
      p.file !== old.file
    )
      throw Error("Page identity mismatch");
    return this.transaction(() => {
      this.log("page", old, p);
      this.putPage(p);
      return p;
    });
  }
  setLink(input: Link, actor = "Researcher") {
    const l = link.parse(input);
    if (l.a === l.b) throw Error("Select a person in another entry");
    if (l.a > l.b) {
      [l.a, l.b] = [l.b, l.a];
      [l.personA, l.personB] = [l.personB, l.personA];
    }
    return this.transaction(() => {
      for (const [id, p] of [
        [l.a, l.personA],
        [l.b, l.personB],
      ])
        if (!this.one("SELECT 1 FROM mentions WHERE entry=? AND id=?", id, p))
          throw Error("Missing participant");
      const old = this.one<Link>(
        "SELECT * FROM links WHERE a=? AND personA=? AND b=? AND personB=?",
        l.a,
        l.personA,
        l.b,
        l.personB,
      );
      if (actor !== "Researcher" && (old || l.decision !== "Lead"))
        throw Error("An agent can only suggest new links.");
      this.log("link", old, l, actor);
      this.run(
        "INSERT OR REPLACE INTO links VALUES(?,?,?,?,?,?)",
        l.a,
        l.personA,
        l.b,
        l.personB,
        l.decision,
        l.notes,
      );
      return l;
    });
  }
  graph(id: string, person: string) {
    const nodes: GraphNode[] = [],
      seen = new Set<string>(),
      links: Link[] = [];
    const queue = [[id, person]];
    for (const [ref, pid] of queue) {
      const pair = ref + ":" + pid;
      if (seen.has(pair)) continue;
      seen.add(pair);
      const r = this.entry(ref),
        p = r.body.people.find((p) => p.id === pid);
      if (!p) throw Error("Unknown participant");
      const relatives = r.body.relations
        .filter(
          (rel) => rel.object && (rel.object === pid || rel.subject === pid),
        )
        .map((rel) => {
          const other = rel.subject === pid ? rel.object! : rel.subject;
          const member = r.body.people.find((m) => m.id === other)!;
          return {
            name: fullName(member),
            id: other,
            role:
              rel.subject === pid
                ? "subject is " + rel.predicate + " of"
                : rel.predicate,
          };
        });
      nodes.push({
        id: ref,
        year: r.year,
        title: r.title,
        kind: r.kind,
        person: p,
        relations: relatives,
      });
      for (const l of r.links) {
        if (l.decision !== "Confirmed") continue;
        if (l.a === ref && l.personA === pid) {
          queue.push([l.b, l.personB]);
          links.push(l);
        }
        if (l.b === ref && l.personB === pid) queue.push([l.a, l.personA]);
      }
    }
    return {
      nodes: nodes.sort((a, b) => Number(a.year) - Number(b.year)),
      links,
    };
  }
}
