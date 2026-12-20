import { join, basename, extname } from "node:path";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  existsSync,
  copyFileSync,
  renameSync,
  lstatSync,
  mkdtempSync,
  constants,
} from "node:fs";
import { type Scan, type Query, fullName, scan } from "../src/types/model.js";
import { Store } from "./store.js";
import { digest } from "./paths.js";
import { find } from "./search.js";

const hash = /^[0-9a-f]{64}$/;
export function mediaFile(folder: string, asset: string) {
  if (!hash.test(asset)) throw Error("Invalid media identifier");
  return join(folder, "media", asset);
}
export function imageFile(folder: string, page: Scan) {
  if (!page.pdfPage) return mediaFile(folder, page.asset);
  if (!Number.isInteger(page.pdfPage) || page.pdfPage < 1)
    throw Error("Invalid document page");
  return join(folder, "media", page.asset + "-" + page.pdfPage + ".png");
}
function regular(path: string) {
  const info = lstatSync(path);
  if (!info.isFile()) throw Error("Only regular files can be imported");
  return info;
}
export function importFiles(
  db: Store,
  book: string,
  files: string[],
  validImage: (data: Buffer) => boolean,
) {
  if (!db.data("books", book)) throw Error("Select a book");
  const all = db.list<Scan>("pages");
  const out: Scan[] = [];
  let pos = Math.max(0, ...all.map((p) => p.position));
  const existing = new Map(
    all
      .filter((p) => p.book === book && p.pdfPage < 2)
      .map((p) => [p.asset, p]),
  );
  for (const f of files.sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  )) {
    const info = regular(f);
    if (info.size > 200_000_000)
      throw Error("File over 200 MB. Split the document before importing.");
    const bytes = readFileSync(f),
      asset = digest(bytes),
      pdf = extname(f).toLowerCase() === ".pdf";
    if (existing.has(asset)) {
      out.push(existing.get(asset)!);
      continue;
    }
    if (pdf ? bytes.subarray(0, 5).toString() !== "%PDF-" : !validImage(bytes))
      throw Error("Cannot read " + basename(f));
    const path = mediaFile(db.folder, asset);
    if (!existsSync(path)) writeFileSync(path, bytes, { flag: "wx" });
    if (digest(readFileSync(path)) !== asset)
      throw Error("Media checksum mismatch");
    const page = scan.parse({
      book,
      id: crypto.randomUUID(),
      file: basename(f),
      asset,
      pdfPage: pdf ? 1 : 0,
      position: ++pos,
      status: "Open",
      assigned: false,
    });
    existing.set(asset, page);
    out.push(page);
  }
  db.transaction(() => {
    for (const p of out) db.putPage(p);
  });
  return out;
}
export function renderPdfPage(
  db: Store,
  id: string,
  num: number,
  data: Uint8Array,
) {
  const original = db.data<Scan>("pages", id);
  if (
    !original?.pdfPage ||
    original.pdfPage !== 1 ||
    num < 1 ||
    num > 10000 ||
    !Number.isInteger(num)
  )
    throw Error("Invalid PDF page");
  const found = db
    .list<Scan>("pages")
    .find(
      (p) =>
        p.book === original.book &&
        p.asset === original.asset &&
        p.pdfPage === num,
    );
  const p = found || {
    ...original,
    id: crypto.randomUUID(),
    assigned: false,
    folio: "",
    notes: "",
    status: "Open" as const,
    pdfPage: num,
    position: original.position,
  };
  const path = imageFile(db.folder, p);
  if (!existsSync(path)) writeFileSync(path, data, { flag: "wx" });
  if (!found) db.putPage(p);
  return true;
}
const copy = (from: string, to: string) =>
  copyFileSync(from, to, constants.COPYFILE_EXCL);
function copyAssets(db: Store, dir: string) {
  mkdirSync(join(dir, "media"));
  for (const p of db.list<Scan>("pages")) {
    const dst = mediaFile(dir, p.asset);
    if (!existsSync(dst)) copy(mediaFile(db.folder, p.asset), dst);
    const preview = imageFile(db.folder, p);
    if (p.pdfPage && existsSync(preview) && !existsSync(imageFile(dir, p)))
      copy(preview, imageFile(dir, p));
  }
}
const permitted =
  /^(register\.sqlite|original\.sqlite|migration\.json|media\/[a-f0-9]{64}(-[0-9]+\.png)?)$/;
function validateBackup(dir: string) {
  const files = JSON.parse(
    readFileSync(join(dir, "manifest.json"), "utf8"),
  ) as Record<string, string>;
  if (!files["register.sqlite"] || !lstatSync(join(dir, "media")).isDirectory())
    throw Error("Not a Register backup");
  for (const [file, sum] of Object.entries(files)) {
    if (!permitted.test(file) || !hash.test(sum))
      throw Error("Invalid backup path or hash");
    const src = join(dir, file);
    regular(src);
    if (digest(readFileSync(src)) !== sum)
      throw Error("Backup checksum mismatch for " + file);
  }
  const check = new Store(dir, "read");
  try {
    if (
      check.one<{ integrity_check: string }>("PRAGMA integrity_check")
        ?.integrity_check !== "ok" ||
      check.all("PRAGMA foreign_key_check").length
    )
      throw Error("Invalid backup database");
    if (
      check.meta("sourceHash") &&
      check.meta("sourceHash") !== files["original.sqlite"]
    )
      throw Error("Source snapshot mismatch");
    for (const page of check.list<Scan>("pages")) {
      scan.parse(page);
      if (files["media/" + page.asset] !== page.asset)
        throw Error("Missing scan");
    }
  } finally {
    check.close();
  }
  return files;
}
export function backup(db: Store, parent: string) {
  const dir = mkdtempSync(
    join(
      parent,
      "Register-backup-" + new Date().toISOString().slice(0, 10) + "-",
    ),
  );
  db.run("VACUUM INTO ?", join(dir, "register.sqlite"));
  for (const name of ["original.sqlite", "migration.json"])
    if (existsSync(join(db.folder, name)))
      copy(join(db.folder, name), join(dir, name));
  copyAssets(db, dir);
  const files = [
    "register.sqlite",
    "original.sqlite",
    "migration.json",
    ...readdirSync(join(dir, "media")).map((f) => "media/" + f),
  ].filter((f) => existsSync(join(dir, f)));
  const manifest = Object.fromEntries(
    files.map((f) => [f, digest(readFileSync(join(dir, f)))]),
  );
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  validateBackup(dir);
  return dir;
}
export function restore(from: string, root: string) {
  const files = validateBackup(from);
  const id = "restore-" + crypto.randomUUID();
  const dir = join(root, id);
  mkdirSync(join(dir, "media"), { recursive: true, mode: 0o700 });
  for (const file of [...Object.keys(files), "manifest.json"])
    copy(join(from, file), join(dir, file));
  validateBackup(dir);
  const tmp = join(root, id + ".pointer");
  writeFileSync(tmp, id, { flag: "wx" });
  renameSync(tmp, join(root, "current"));
  return dir;
}
function csv(value: string) {
  const safe = /^\s*[=+\-@]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export function exportLibrary(
  db: Store,
  parent: string,
  format: "CSV" | "JSON" | "GEDCOM",
  query: Query,
) {
  const dir = mkdtempSync(join(parent, "Register-" + format + "-"));
  if (format === "JSON") {
    for (const table of [
      "meta",
      "legacy_rows",
      "entries",
      "versions",
      "terms",
      "books",
      "pages",
      "links",
      "changes",
      "drafts",
      "submissions",
      "initial_terms",
    ]) {
      if (
        !db.one(
          "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?",
          table,
        )
      )
        continue;
      const rows = db.all<Record<string, unknown>>("SELECT * FROM " + table);
      for (const row of rows)
        for (const key of ["data", "body", "payload"])
          if (typeof row[key] === "string") row[key] = JSON.parse(row[key]);
      writeFileSync(join(dir, table + ".json"), JSON.stringify(rows));
    }
    copyAssets(db, dir);
    writeFileSync(
      join(dir, "format.json"),
      JSON.stringify({ version: 1, exported: new Date().toISOString() }),
    );
  } else if (format === "CSV") {
    const rows = find(db, query, true).rows;
    const out = [
      "id,type,year,number,source,entryPlace,participant,role,given,otherNames,surname,personPlace,status,estate,age,occupation,notes,entryNotes,transcript,interpretation,entryJSON",
    ];
    for (const r of rows) {
      const body = db.one<{ body: string }>(
        "SELECT body FROM entries WHERE id=?",
        r.id,
      )!.body;
      const b = JSON.parse(body);
      for (const p of b.people.length ? b.people : [{}])
        out.push(
          [
            r.id,
            r.kind,
            r.year,
            r.number,
            r.source,
            b.location,
            p.id,
            p.role,
            p.given,
            p.otherNames,
            p.surname,
            p.place,
            p.status,
            p.estate,
            p.age,
            p.occupation,
            p.notes,
            b.notes,
            b.transcript,
            b.translation,
            body,
          ]
            .map((v) => csv(v ?? ""))
            .join(","),
        );
    }
    writeFileSync(join(dir, "entries.csv"), "\uFEFF" + out.join("\r\n"));
  } else {
    const lines = ["0 HEAD", "1 GEDC", "2 VERS 7.0", "1 SOUR Register"];
    const clean = (s: string) => s.replace(/[\r\n]+/g, " ").replace(/^@/, "@@");
    const seen = new Set<string>();
    let counter = 0;
    for (const row of db.all<{ a: string; personA: string }>(
      "SELECT a,personA FROM links WHERE decision='Confirmed'",
    )) {
      if (seen.has(row.a + ":" + row.personA)) continue;
      const { nodes } = db.graph(row.a, row.personA);
      lines.push("0 @I" + ++counter + "@ INDI");
      for (const n of nodes) {
        seen.add(n.id + ":" + n.person.id);
        const { given, surname, otherNames, role } = n.person;
        lines.push(
          "1 NAME " +
            clean(
              [given, otherNames, surname ? "/" + surname + "/" : ""]
                .filter(Boolean)
                .join(" ") || fullName(n.person),
            ),
        );
        const b = db.entry(n.id).body;
        if (
          (role === "Child" && b.kind === "Birth") ||
          (role === "Deceased" && b.kind === "Death")
        ) {
          lines.push(role === "Child" ? "1 BIRT" : "1 DEAT");
          if (/^\d{4}$/.test(b.year)) lines.push("2 DATE " + b.year);
          if (b.location) lines.push("2 PLAC " + clean(b.location));
          lines.push("2 SOUR " + clean(b.source || "Register") + " " + n.id);
        }
        lines.push(
          "1 NOTE " +
            clean(
              [n.id, role, b.kind, b.year, b.source, b.number, b.citation].join(
                " ",
              ),
            ),
        );
      }
    }
    lines.push("0 TRLR");
    writeFileSync(join(dir, "people.ged"), lines.join("\n") + "\n");
    writeFileSync(
      join(dir, "scope.txt"),
      counter +
        " confirmed identities. Includes names, birth and death years, places and entry references. Family links, other events, images, notes, disputed readings and unlinked mentions remain in the full JSON export.",
    );
  }
  return dir;
}
