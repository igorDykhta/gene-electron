import { z } from "zod";

export const kinds = ["Birth", "Marriage", "Death"] as const;
export const dictionaries = ["Name", "Surname", "Place"] as const;
export const states = ["Indexed", "Draft", "Verified", "Archived"] as const;
const s = z.string().max(50000).default("");
export const key = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const label = z.string().trim().min(1).max(500);
export const person = z.strictObject({
  id: key,
  role: label,
  given: s,
  surname: s,
  age: s,
  place: s,
  status: s,
  estate: s,
  sex: s,
  notes: s,
  otherNames: s,
  occupation: s,
  original: s,
});
export const relation = z.strictObject({
  subject: key,
  predicate: label,
  object: key.optional(),
  quote: s,
  notes: s,
});
export const event = z.strictObject({
  type: label,
  date: s,
  place: s,
  calendar: s,
  notes: s,
});
export const fact = z.strictObject({
  subject: key.optional(),
  field: label,
  value: s,
  quote: s,
  notes: s,
  region: key.optional(),
});
const fraction = z.number().min(0).max(1);
export const box = z
  .object({
    x: fraction,
    y: fraction,
    w: fraction.positive(),
    h: fraction.positive(),
  })
  .refine(
    (r) => r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001,
    "Selection is outside the image",
  );
export const region = z.strictObject({
  id: key,
  page: key,
  box: box.optional(),
  label: s,
});
export const recordBody = z
  .strictObject({
    kind: z.enum(kinds),
    number: s,
    year: s,
    date: s,
    location: s,
    source: s,
    citation: s,
    cause: s,
    burial: s,
    mode: s,
    notes: s,
    transcript: s,
    translation: s,
    flags: s,
    people: z.array(person).max(500).default([]),
    relations: z.array(relation).max(2000).default([]),
    facts: z.array(fact).max(2000).default([]),
    events: z.array(event).max(100).default([]),
    regions: z.array(region).max(200).default([]),
  })
  .superRefine((r, ctx) => {
    const ids = new Set(r.people.map((p) => p.id)),
      regions = new Set(r.regions.map((b) => b.id));
    if (ids.size !== r.people.length || regions.size !== r.regions.length)
      ctx.addIssue({
        code: "custom",
        message: "Duplicate person or region identifier",
      });
    if (
      r.relations.some(
        (l) =>
          !ids.has(l.subject) ||
          (l.object && (!ids.has(l.object) || l.subject === l.object)),
      ) ||
      r.facts.some(
        (f) =>
          (f.subject && !ids.has(f.subject)) ||
          (f.region && !regions.has(f.region)),
      )
    )
      ctx.addIssue({
        code: "custom",
        message: "Check links to participants and image regions",
      });
  });
export const term = z.strictObject({
  id: key,
  kind: z.enum(dictionaries),
  name: label,
  canonical: label,
  sex: s,
  coordinates: s,
  notes: s,
  archived: z.boolean().default(false),
});
export const volume = z.strictObject({
  id: key,
  name: label,
  archive: s,
  parish: s,
  years: s,
  url: s,
  notes: s,
});
export const scan = z.strictObject({
  id: key,
  book: key,
  file: label,
  asset: key,
  pdfPage: z.number().int().nonnegative(),
  folio: s,
  position: z.number().int(),
  status: z.enum(["Open", "Complete", "Skipped", "Damaged"]),
  notes: s,
  assigned: z.boolean(),
});
export const link = z.strictObject({
  a: key,
  personA: key,
  b: key,
  personB: key,
  decision: z.enum(["Lead", "Confirmed", "Rejected", "Removed"]),
  notes: s,
});
export const search = z.strictObject({
  q: s,
  mode: z.enum(["Variants", "Exact", "Wildcard", "Fuzzy"]).default("Variants"),
  kind: z.enum(kinds).optional(),
  state: z.enum(states).optional(),
  year: s,
  to: s,
  source: s,
  given: s,
  surname: s,
  place: s,
  role: s,
  status: s,
  other: s,
  relationship: s,
  flagged: z.boolean().optional(),
  page: key.optional(),
  offset: z.number().int().min(0).default(0),
  limit: z.number().int().min(1).max(200).default(60),
  order: z.enum(["Newest", "Oldest", "Recent"]).default("Newest"),
});
export const writeRequest = z.strictObject({
  id: key,
  revision: z.number().int().min(0),
  body: recordBody,
  state: z.enum(states),
  note: s,
});
export const submit = z.strictObject({
  jobId: key,
  model: label,
  version: label,
  entry: recordBody,
});
export type Person = z.infer<typeof person>;
export type Body = z.infer<typeof recordBody>;
export type Term = z.infer<typeof term>;
export type Book = z.infer<typeof volume>;
export type Scan = z.infer<typeof scan>;
export type Relation = z.infer<typeof relation>;
export type Link = z.infer<typeof link>;
export type Query = z.input<typeof search>;
export type Write = z.infer<typeof writeRequest>;
export type Kind = Body["kind"];
export type Summary = {
  id: string;
  kind: Kind;
  number: string;
  year: string;
  source: string;
  location: string;
  title: string;
  state: Write["state"];
  revision: number;
  flags: string;
};
export type Version = {
  revision: number;
  created: string;
  actor: string;
  note: string;
  state: Write["state"];
  body: Body;
};
export type Entry = Summary & {
  body: Body;
  legacy?: Record<string, unknown>;
  history: Version[];
  links: Link[];
};
export type Index = { total: number; rows: Summary[] };
export type Stats = {
  counts: Record<string, number>;
  years: string;
  flagged: number;
  agent: boolean;
  folder: string;
  sourceHash: string;
  books: Book[];
  pages: Scan[];
  scratch: { id: string; title: string }[];
};
export type Match = Summary & {
  person: string;
  reason: string[];
  conflicts: string[];
};
export type GraphNode = {
  id: string;
  year: string;
  title: string;
  kind: Kind;
  person: Person;
  relations: { name: string; role: string; id: string }[];
};
export type Results = {
  geography: { place: string; n: number; surnames: [string, number][] }[];
  stats: Stats;
  find: Index;
  entry: Entry;
  write: Entry;
  terms: Term[];
  setTerm: Term;
  setBook: Book;
  setPage: Scan;
  addPages: Scan[];
  candidates: Match[];
  setLink: Link;
  graph: { nodes: GraphNode[]; links: Link[] };
  draft: Write | null;
  saveDraft: boolean;
  dropDraft: boolean;
  backup: string;
  restore: string;
  exportData: string;
  agent: boolean;
  impact: Summary[];
  pdf: Uint8Array;
  renderPage: boolean;
};
export type Requests = {
  geography: string;
  stats: null;
  find: Query;
  entry: string;
  write: Write;
  terms: null;
  setTerm: Term;
  setBook: Book;
  setPage: Scan;
  addPages: { book: string; folder: boolean };
  candidates: { id: string; person: string };
  setLink: Link;
  graph: { id: string; person: string };
  draft: string;
  saveDraft: Write;
  dropDraft: string;
  backup: null;
  restore: null;
  exportData: { kind: "CSV" | "JSON" | "GEDCOM"; query: Query };
  agent: boolean;
  impact: string;
  pdf: string;
  renderPage: { id: string; data: Uint8Array; page: number };
};
export type Call = <K extends keyof Requests>(
  action: K,
  args: Requests[K],
) => Promise<Results[K]>;
export const uid = () => crypto.randomUUID();
export const display = (value: string) =>
  value.replace(
    /(^|[\s-])(\p{Ll})/gu,
    (_, space, ch) => space + ch.toUpperCase(),
  );
export const fullName = (p: Person) =>
  display([p.given, p.otherNames, p.surname].filter(Boolean).join(" ")) ||
  "Unnamed";
export const fold = (v: string) => v.normalize("NFKC").toLowerCase().trim();
export const loose = (v: string) =>
  fold(v)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replaceAll("ł", "l");
export const roles = [
  "Child",
  "Father",
  "Mother",
  "Godparent",
  "Groom",
  "Bride",
  "Groom’s father",
  "Groom’s mother",
  "Bride’s father",
  "Bride’s mother",
  "Witness",
  "Deceased",
  "Spouse",
  "Surviving child",
  "Former spouse",
  "Sponsor",
  "Informant",
  "Priest",
  "Midwife",
  "Relative",
];
export const initialRoles = {
  Birth: ["Child", "Father", "Mother", "Godparent", "Godparent"],
  Marriage: [
    "Groom",
    "Bride",
    "Groom’s father",
    "Groom’s mother",
    "Bride’s father",
    "Bride’s mother",
    "Witness",
    "Witness",
  ],
  Death: ["Deceased", "Father", "Mother", "Spouse"],
};
export function blank(kind: Kind): Write {
  const people = initialRoles[kind].map((role) =>
    person.parse({ id: uid(), role }),
  );
  return {
    id: kind[0] + "-" + uid(),
    state: "Indexed",
    revision: 0,
    note: "",
    body: recordBody.parse({ kind, people }),
  };
}
export function title(r: Body) {
  const main = r.people.filter((p) =>
    ["Groom", "Bride", "Child", "Deceased"].includes(p.role),
  );
  return (
    (main.length ? main : r.people.slice(0, 1)).map(fullName).join(" & ") ||
    "Unnamed"
  );
}
export function newTerm(kind: Term["kind"]): Term {
  return {
    id: uid(),
    kind,
    name: "",
    canonical: "",
    sex: "",
    coordinates: "",
    notes: "",
    archived: false,
  };
}
