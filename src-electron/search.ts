import {
  type Query,
  type Term,
  type Person,
  type Body,
  type Index,
  type Summary,
  type Match,
  search,
  fold,
  loose,
  display,
  fullName,
} from "../src/types/model.js";
import { Store, columns } from "./store.js";

type Kind = Term["kind"];
function closeSpelling(a: string, b: string) {
  if (a === b) return true;
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let changed = false;
  for (let i = 0, j = 0; i < a.length && j < b.length; i++, j++) {
    if (a[i] === b[j]) continue;
    if (changed) return false;
    changed = true;
    if (a.length > b.length) j--;
    if (b.length > a.length) i--;
  }
  return !changed || a.at(-1) === b.at(-1) || a.length === b.length;
}
export function aliases(db: Store) {
  const rows = db.all<{ kind: Kind; name: string; canonical: string }>(
    "SELECT kind,name,canonical FROM terms WHERE json_extract(data,'$.archived')=0",
  );
  const sets = new Map<string, Set<string>>();
  for (const { kind, name, canonical } of rows) {
    const a = sets.get(kind + name),
      b = sets.get(kind + canonical);
    const group = new Set([name, canonical, ...(a || []), ...(b || [])]);
    for (const value of group) sets.set(kind + value, group);
  }
  return (kind: Kind, v: string, fuzzy = false) => {
    const k = fold(v),
      variants = new Set(sets.get(kind + k) || [k]);
    if (fuzzy)
      for (const r of rows)
        if (r.kind === kind && closeSpelling(loose(k), loose(r.name)))
          variants.add(r.name);
    return [...variants];
  };
}
const escape = (v: string) => v.replace(/[\\%_]/g, "\\$&");
const wildcard = (v: string) =>
  escape(v).replaceAll("*", "%").replaceAll("?", "_");
const quotes = (s: string) => '"' + s.replaceAll('"', '""') + '"';
export function find(db: Store, input: Query, unlimited = false): Index {
  const q = search.parse(input);
  const parts: string[] = [],
    params: (string | number)[] = [];
  const test = (expr: string, ...values: (string | number)[]) => {
    parts.push(expr);
    params.push(...values);
  };
  if (q.kind) test("kind=?", q.kind);
  if (q.state) test("state=?", q.state);
  else test("state!='Archived'");
  if (q.source) test("source=?", q.source);
  if (q.year) test("CAST(year AS INTEGER)>=?", Number(q.year));
  if (q.to) test("CAST(year AS INTEGER)<=?", Number(q.to));
  if (q.page)
    test("id IN (SELECT entry FROM entry_pages WHERE page=?)", q.page);
  if (q.flagged) test("flags!=''");
  const variant = q.mode === "Variants" || q.mode === "Fuzzy";
  const groups =
    variant && (q.q || q.given || q.surname || q.place) ? aliases(db) : null;
  const variants = (kind: Kind, t: string) =>
    groups ? groups(kind, t, q.mode === "Fuzzy") : [fold(t)];
  const tokens = loose(q.q).split(/\s+/).filter(Boolean);
  if (tokens.length > 16) throw Error("Use 16 or fewer search terms");
  if (q.q.trim()) {
    if (q.mode === "Exact") test("instr(literal_text(id,body),?)>0", fold(q.q));
    else if (q.mode === "Wildcard")
      test(
        "rowid IN (SELECT rowid FROM words WHERE content LIKE ? ESCAPE '\\')",
        "%" + wildcard(loose(q.q)) + "%",
      );
    else if (
      !variant ||
      tokens.some((t) => !t.match(/[\p{L}\p{N}]/u) || /[?*]/.test(t))
    )
      test(
        "rowid IN (SELECT rowid FROM words WHERE instr(content,?)>0)",
        loose(q.q),
      );
    else {
      const match = tokens.map((token) => {
        const options = new Set([
          token,
          ...variants("Name", token),
          ...variants("Surname", token),
          ...variants("Place", token),
        ]);
        return (
          "(" +
          [...options]
            .filter((v) => /[\p{L}\p{N}]/u.test(v))
            .slice(0, 150)
            .map((v) => quotes(loose(v)) + "*")
            .join(" OR ") +
          ")"
        );
      });
      test(
        "rowid IN (SELECT rowid FROM words WHERE words MATCH ?)",
        match.join(" AND "),
      );
    }
  }
  const conditions: string[] = [],
    args: string[] = [];
  const column = (field: string, value: string, kind?: Kind) => {
    if (!value.trim()) return;
    if (q.mode === "Wildcard") {
      conditions.push(field + " LIKE ? ESCAPE '\\'");
      args.push(wildcard(fold(value)));
    } else {
      conditions.push(field + " IN (SELECT value FROM json_each(?))");
      args.push(JSON.stringify(kind ? variants(kind, value) : [fold(value)]));
    }
  };
  column("given", q.given, "Name");
  column("surname", q.surname, "Surname");
  column("role", q.role);
  column("status", q.status);
  if (q.other.trim()) {
    conditions.push(
      "EXISTS (SELECT 1 FROM mentions o WHERE o.entry=m.entry AND o.id!=m.id AND instr(o.given||' '||o.surname,?)>0)",
    );
    args.push(fold(q.other));
  }
  if (q.relationship.trim()) {
    conditions.push(
      "EXISTS (SELECT 1 FROM relations r WHERE r.entry=m.entry AND r.subject=m.id AND r.predicate=?)",
    );
    args.push(fold(q.relationship));
  }
  if (conditions.length)
    test(
      "id IN (SELECT m.entry FROM mentions m WHERE " +
        conditions.join(" AND ") +
        ")",
      ...args,
    );
  if (q.place.trim()) {
    const wildcardPlace = q.mode === "Wildcard";
    const places = wildcardPlace
      ? wildcard(fold(q.place))
      : JSON.stringify(variants("Place", q.place));
    const matches = wildcardPlace
      ? "LIKE ? ESCAPE '\\'"
      : "IN (SELECT value FROM json_each(?))";
    test(
      `(id IN (SELECT entry FROM mentions WHERE place ${matches}) OR
   gene_fold(json_extract(body,'$.location')) ${matches} OR gene_fold(json_extract(body,'$.burial')) ${matches} OR
   EXISTS(SELECT 1 FROM json_each(body,'$.events') ev WHERE gene_fold(json_extract(ev.value,'$.place')) ${matches}))`,
      places,
      places,
      places,
      places,
    );
  }
  const where = " FROM entries WHERE " + parts.join(" AND ");
  const total = db.one<{ n: number }>(
    "SELECT count(*) n" + where,
    ...params,
  )!.n;
  const dir = q.order === "Oldest" ? "ASC" : "DESC";
  const order =
    q.order === "Recent"
      ? "modified DESC,id"
      : `CAST(year AS INTEGER) ${dir},CAST(number AS INTEGER) ${dir},id`;
  const rows = db.all<Summary>(
    "SELECT " + columns + where + " ORDER BY " + order + " LIMIT ? OFFSET ?",
    ...params,
    unlimited ? -1 : q.limit,
    unlimited ? 0 : q.offset,
  );
  return { rows, total };
}
export function impact(db: Store, id: string) {
  const t = db.data<Term>("terms", id);
  if (!t) throw Error("Unknown spelling");
  return find(
    db,
    {
      mode: "Exact",
      ...(t.kind === "Place"
        ? { place: t.name }
        : t.kind === "Name"
          ? { given: t.name }
          : { surname: t.name }),
    },
    true,
  ).rows;
}
function father(body: Body, p: Person) {
  const id = body.relations.find(
    (r) => r.object === p.id && fold(r.predicate) === "father",
  )?.subject;
  return body.people.find((x) => x.id === id);
}
export function candidates(db: Store, id: string, pid: string) {
  const self = db.entry(id),
    p = self.body.people.find((p) => p.id === pid);
  if (!p) throw Error("Select a person");
  const group = aliases(db),
    dad = father(self.body, p);
  const names = group("Name", p.given),
    surnames = new Set(
      [
        ...group("Surname", p.surname),
        ...group("Surname", dad?.surname || ""),
      ].filter(Boolean),
    );
  const places = group("Place", p.place || self.body.location);
  const selected = names.filter(Boolean);
  const matches: (Match & { score: number })[] = [];
  const people = db.all<Summary & { pid: string; data: string; body: string }>(
    `SELECT ${columns
      .split(",")
      .map((c) => "e." + c)
      .join(
        ",",
      )},m.id pid,m.data,e.body FROM entries e JOIN mentions m ON e.id=m.entry
 WHERE e.id!=? AND e.state NOT IN ('Archived','Draft') AND (m.surname IN (SELECT value FROM json_each(?)) OR m.given IN (SELECT value FROM json_each(?)))`,
    id,
    JSON.stringify([...surnames]),
    JSON.stringify(selected),
  );
  for (const { pid: otherId, data, body, ...row } of people) {
    const a = JSON.parse(data) as Person,
      other = JSON.parse(body) as Body;
    const reason: string[] = [],
      conflicts: string[] = [];
    let score = 0;
    if (a.given && names.includes(fold(a.given))) {
      score += 4;
      reason.push("Given name");
    }
    if (a.surname && surnames.has(fold(a.surname))) {
      score += 6;
      reason.push("Surname or father’s surname");
    }
    if (
      (a.place || other.location) &&
      places.includes(fold(a.place || other.location))
    ) {
      score += 2;
      reason.push("Locality");
    }
    if (
      a.surname &&
      dad?.surname &&
      fold(a.surname).startsWith(fold(dad.surname)) &&
      !surnames.has(fold(a.surname))
    ) {
      score += 3;
      reason.push("Possible surname variation");
    }
    const parent = father(other, a);
    if (parent?.surname && dad?.surname) {
      if (group("Surname", dad.surname).includes(fold(parent.surname))) {
        score += 6;
        reason.push("Father’s surname");
      } else
        conflicts.push(
          "Father recorded as " +
            fullName(parent) +
            " instead of " +
            fullName(dad),
        );
    }
    if (
      p.age &&
      a.age &&
      Math.abs(
        Number(self.year) - Number(p.age) - (Number(row.year) - Number(a.age)),
      ) > 6
    )
      conflicts.push("Ages imply different birth years");
    if (p.given && a.given && !names.includes(fold(a.given))) continue;
    if (score < 6) continue;
    matches.push({
      ...row,
      person: otherId,
      title: fullName(a) + " · " + display(a.role),
      reason,
      conflicts,
      score,
    });
  }
  return matches
    .sort(
      (a, b) =>
        b.score - a.score ||
        Math.abs(+a.year - +self.year) - Math.abs(+b.year - +self.year),
    )
    .slice(0, 60);
}

// Keep the locality attached to the actual mention. Only principal subjects
// inherit the register locality for birth and death counts.
export function geography(db: Store, surname: string) {
  const group = aliases(db),
    names = surname ? group("Surname", surname) : [];
  const places = new Map<
    string,
    { place: string; n: number; surnames: Map<string, number> }
  >();
  const byPlace = new Map<string, string>();
  for (const t of db.list<Term>("terms"))
    if (t.kind === "Place" && !t.archived)
      byPlace.set(fold(t.name), fold(t.canonical));
  const rows = db.all<{ name: string; location: string }>(
    `SELECT m.surname name, COALESCE(NULLIF(m.place,''),CASE WHEN m.role IN ('child','deceased','father','mother') THEN e.location ELSE '' END) location
 FROM mentions m JOIN entries e ON e.id=m.entry WHERE e.state IN ('Indexed','Verified') AND (?='' OR m.surname IN (SELECT value FROM json_each(?)))`,
    surname,
    JSON.stringify(names),
  );
  for (const r of rows) {
    if (!r.location) continue;
    const key = byPlace.get(fold(r.location)) || fold(r.location),
      p = places.get(key) || { place: key, n: 0, surnames: new Map() };
    p.n++;
    if (r.name) p.surnames.set(r.name, (p.surnames.get(r.name) || 0) + 1);
    places.set(key, p);
  }
  return Array.from(places.values(), (p) => ({
    place: p.place,
    n: p.n,
    surnames: [...p.surnames.entries()].sort((a, b) => b[1] - a[1]),
  }));
}
