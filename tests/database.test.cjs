const { test } = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const { fixture } = require("./fixture.cjs");
const { Store } = require("../dist-electron/src-electron/store");
const { migrate } = require("../dist-electron/src-electron/migrate");
const { active, digest } = require("../dist-electron/src-electron/paths");
const { invokeAgent } = require("../dist-electron/src-electron/agent");
const {
  candidates,
  find,
  impact,
  geography,
} = require("../dist-electron/src-electron/search");
const {
  backup,
  restore,
  exportLibrary,
  importFiles,
} = require("../dist-electron/src-electron/files");
function setup(t) {
  const f = fixture(),
    db = new Store(f.dir);
  t.after(() => {
    db.close();
    f.clean();
  });
  return { ...f, db };
}
const record = (e, notes) => ({
  revision: e.revision,
  id: e.id,
  note: "Research",
  state: "Verified",
  body: { ...e.body, notes },
});
test("legacy table keys, original bytes, normalized roles, repeat imports and immutability", (t) => {
  const { db, dir, report, input, root } = setup(t);
  assert.deepEqual(
    readFileSync(input),
    readFileSync(join(dir, "original.sqlite")),
  );
  assert.equal(report.entries, 4);
  assert.equal(report.rows, 10);
  assert.equal(report.roles.Witness, 4);
  assert.equal(db.entry("D1").legacy.gravesite, null);
  assert.equal(db.entry("D1").body.people.length, 5);
  assert.equal(db.entry("M1").body.people.at(-1).place, "Village");
  assert.equal(db.entry("B1").body.people.at(-1).given, "Edgar");
  assert.match(db.entry("M1").flags, /Repeated/);
  assert.throws(() => db.run("DELETE FROM legacy_rows"), /immutable/);
  assert.equal(migrate(input, root).action, "Verified existing library");
  assert.equal(db.stats().counts.Indexed, 4);
  assert.equal(digest(readFileSync(input)), report.sha256);
});
test("same-person matching, cross-script variants, literal marks and indexed edits", (t) => {
  const { db, input, root } = setup(t);
  assert.equal(find(db, { given: "Eva", surname: "Studio" }).total, 0);
  assert.equal(find(db, { given: "Ева", surname: "River" }).total, 4);
  assert.equal(find(db, { q: "Ева" }).total, 4);
  assert.equal(
    find(db, { role: "Witness", place: "Village", given: "Lena" }).total,
    2,
  );
  assert.equal(find(db, { role: "Godparent", status: "вдова" }).total, 1);
  assert.equal(find(db, { q: "s?ud*", mode: "Wildcard" }).total, 4);
  assert.equal(find(db, { relationship: "Husband" }).total, 1);
  const r = db.entry("M1");
  const w = record(r, "O'Neill, Živilė · ???");
  db.saveDraft(w);
  assert.equal(db.stats().scratch.length, 1);
  const saved = db.write(w);
  assert.equal(db.stats().scratch.length, 0);
  assert.equal(find(db, { q: "???", mode: "Exact" }).total, 1);
  assert.equal(find(db, { q: "zivile" }).total, 1);
  assert.equal(find(db, { q: "wdowa" }).total, 1);
  assert.equal(saved.history.length, 2);
  assert.equal(saved.legacy.comment, "wdowa (sample text)");
  assert.throws(() => db.write(w), /changed/);
  const invalid = record(saved, "invalid");
  invalid.body.regions = [{ id: "r", page: "missing", label: "" }];
  assert.throws(() => db.write(invalid), /FOREIGN KEY/);
  assert.equal(db.entry("M1").revision, 2);
  assert.equal(migrate(input, root, true).entries, 4);
  const restored = db.write(record(saved, r.body.notes));
  assert.equal(restored.revision, 3);
  assert.equal(find(db, { q: "wdowa" }).total, 2);
  assert.equal(find(db, { q: "zivile" }).total, 0);
});
test("alias edits and geography retain source text", (t) => {
  const { db } = setup(t);
  const ts = db.list("terms"),
    studio = ts.find((t) => t.name === "studio");
  assert.equal(impact(db, studio.id).length, 4);
  const c = geography(db, "студио");
  assert.equal(c[0].place, "village");
  db.setTerm({ ...studio, canonical: "other" });
  assert.equal(db.entry("B1").legacy.fatherSurname, "Studio");
  assert.equal(db.entry("B1").body.people[1].surname, "Studio");
});
test("link decisions are reversible, proposed identities are separate from facts", (t) => {
  const { db } = setup(t);
  const matches = candidates(db, "M1", "female");
  assert.ok(
    matches.some(
      (r) => r.id === "M2" && r.conflicts.some((c) => c.includes("Oscar")),
    ),
  );
  const edge = {
    a: "M1",
    personA: "female",
    b: "D1",
    personB: "uxor",
    notes: "Example",
    decision: "Lead",
  };
  db.setLink(edge);
  assert.equal(db.graph("M1", "female").nodes.length, 1);
  db.setLink({ ...edge, decision: "Confirmed" });
  assert.equal(db.graph("D1", "uxor").nodes.length, 2);
  assert.throws(() => db.setLink(edge, "Agent"), /only suggest/);
  db.setLink({ ...edge, decision: "Removed" });
  assert.equal(db.graph("M1", "female").nodes.length, 1);
  assert.equal(db.entry("M1").revision, 1);
});
function attach(f) {
  const book = f.db.setBook({ id: "volume", name: "Test volume" });
  const file = join(f.base, "example.png");
  writeFileSync(file, "test bytes");
  return importFiles(f.db, book.id, [file], () => true)[0];
}
test("agent is scoped to assigned pages, submit is idempotent and human edits win", (t) => {
  const f = setup(t),
    { db } = f;
  const page = attach(f);
  const run = (name, args) => invokeAgent(db, name, args, () => "mock");
  const request = {
    jobId: "j1",
    model: "Test",
    version: "sample",
    entry: {
      kind: "Birth",
      transcript: "A child",
      regions: [{ id: "region", page: page.id }],
      people: [{ id: "child", role: "Child", given: "New child" }],
    },
  };
  assert.throws(() => run("submit_draft", request), /not assigned/);
  db.setPage({ ...page, assigned: true });
  assert.equal(run("list_assigned_pages", {}).length, 1);
  assert.throws(() =>
    run("get_region", { page: page.id, box: { x: 1, y: 0, w: 0.1, h: 0.5 } }),
  );
  const saved = run("submit_draft", request);
  assert.equal(db.entry(saved.id).state, "Draft");
  assert.equal(run("submit_draft", request).id, saved.id);
  assert.throws(
    () => run("submit_draft", { ...request, model: "Changed" }),
    /already exists/,
  );
  assert.throws(() =>
    run("submit_draft", {
      ...request,
      entry: {
        ...request.entry,
        relations: [{ predicate: "Nephew", subject: "unknown" }],
      },
    }),
  );
  assert.equal(db.stats().counts.Draft, 1);
  run("flag_issue", { id: saved.id, revision: 1, issue: "Hard to read" });
  db.write(record(db.entry(saved.id), "Approved reading"));
  assert.throws(() =>
    run("flag_issue", { id: saved.id, revision: 3, issue: "Changed" }),
  );
  assert.equal(db.entry(saved.id).state, "Verified");
  assert.throws(() => run("approve", {}), /Unsupported/);
});
test("backup and restore preserve scans and edits, reject tampering and retain old library", (t) => {
  const f = setup(t),
    { db, base, root, dir } = f;
  const p = attach(f);
  db.write(record(db.entry("D1"), "Before backup"));
  const path = backup(db, base);
  db.write(record(db.entry("D1"), "After backup"));
  const restored = restore(path, root);
  assert.notEqual(dir, restored);
  assert.equal(active(root), restored);
  const copy = new Store(restored, "read");
  assert.equal(copy.entry("D1").body.notes, "Before backup");
  assert.equal(db.entry("D1").body.notes, "After backup");
  assert.equal(
    readFileSync(join(restored, "media", p.asset), "utf8"),
    "test bytes",
  );
  copy.close();
  writeFileSync(join(path, "media", p.asset), "wrong");
  assert.throws(() => restore(path, root), /checksum/);
  assert.equal(active(root), restored);
});
test("JSON, CSV and selected GEDCOM exports", (t) => {
  const { base, db } = setup(t);
  assert.ok(
    existsSync(join(exportLibrary(db, base, "JSON", {}), "legacy_rows.json")),
  );
  const csv = readFileSync(
    join(exportLibrary(db, base, "CSV", { kind: "Death" }), "entries.csv"),
    "utf8",
  );
  assert.match(csv, /actual death year 1904/);
  assert.doesNotMatch(csv, /wdowa/);
  db.setLink({
    a: "D1",
    personA: "deceased",
    b: "M1",
    personB: "male",
    decision: "Confirmed",
    notes: "test",
  });
  const ged = readFileSync(
    join(exportLibrary(db, base, "GEDCOM", {}), "people.ged"),
    "utf8",
  );
  assert.match(ged, /Adam \/Studio\//);
  assert.match(ged, /2 DATE 1906/);
});

test("documented MCP example retains a widowed witness, kinship direction, and cited evidence after approval and recovery", (t) => {
  const f = setup(t);
  const { db, base, root } = f;
  const page = attach(f);
  db.setPage({ ...page, assigned: true });
  const guide = readFileSync(join(__dirname, "..", "INDEXING.md"), "utf8");
  const request = JSON.parse(guide.split("```json")[1].split("```")[0]);
  request.entry.regions[0].page = page.id;
  request.entry.events = [
    { type: "Banns", date: "12 / 24 Jan", calendar: "Dual", place: "Львів" },
  ];
  request.entry.people[2].occupation = "Soldier";
  const result = invokeAgent(db, "submit_draft", request, () => {
    throw Error("unexpected crop");
  });
  const draft = db.entry(result.id);
  const accepted = db.write(record(draft, "Živilė"));
  assert.equal(accepted.links.length, 0);
  assert.equal(find(db, { q: "zivile", mode: "Exact" }).total, 0);
  assert.equal(find(db, { q: "ŽIVILĖ", mode: "Exact" }).total, 1);
  assert.equal(find(db, { place: "львів" }).total, 1);
  assert.equal(find(db, { place: "Ль*ів", mode: "Wildcard" }).total, 1);
  const saved = backup(db, base);
  const recovered = new Store(restore(saved, root), "read");
  try {
    const reading = recovered.entry(result.id);
    assert.deepEqual(reading.body, accepted.body);
    const witness = reading.body.people.find((p) => p.id === "w1");
    assert.equal(witness.occupation, "Soldier");
    assert.equal(witness.status, "Widower");
    assert.equal(reading.body.relations[1].subject, "w1");
    assert.equal(reading.body.relations[1].object, "bride");
    assert.equal(reading.body.facts[0].region, reading.body.regions[0].id);
    assert.equal(reading.body.regions[0].page, page.id);
    assert.equal(
      find(recovered, {
        relationship: "Nephew",
        role: "Witness",
        status: "Widower",
      }).total,
      1,
    );
    assert.equal(
      find(recovered, { relationship: "Nephew", role: "Bride" }).total,
      0,
    );
  } finally {
    recovered.close();
  }
});
