import { z } from "zod";
import {
  box,
  key,
  search,
  submit,
  link,
  type Scan,
  type Write,
} from "../src/types/model.js";
import { find, aliases } from "./search.js";
import { Store } from "./store.js";
export const tools = {
  list_assigned_pages: {
    description:
      "List pages specifically assigned for indexing in this session.",
    schema: z.object({}),
  },
  get_region: {
    description:
      "Read an assigned page or a crop. Coordinates are fractions of original width and height from top left.",
    schema: z.object({ page: key, box: box.optional() }),
  },
  search_entries: {
    description:
      "Search indexed entries. Use the given and surname filters together to match one participant.",
    schema: search,
  },
  get_entry: {
    description:
      "Read an indexed interpretation with participants. This never confirms identity.",
    schema: z.object({ id: key }),
  },
  lookup_variants: {
    description:
      "Look up spelling groups. Preserve the original transcription separately.",
    schema: z.object({
      kind: z.enum(["Name", "Surname", "Place"]),
      value: z.string().max(300),
    }),
  },
  submit_draft: {
    description:
      "Submit a new draft for one entry from assigned pages. Use stable jobId per entry. Include a transcript and assigned regions or a source with a citation, participant IDs, roles, directed relations and evidence quotes. Flag uncertainty. Never infer identity.",
    schema: submit,
  },
  propose_link: {
    description:
      "Suggest an identity lead between two participants. Give supporting evidence and conflicts.",
    schema: link
      .omit({ decision: true })
      .extend({ notes: z.string().trim().min(1).max(10000) }),
  },
  flag_issue: {
    description:
      "Flag a potential issue on an unreviewed agent draft. Does not alter indexed records.",
    schema: z.object({
      id: key,
      revision: z.number().int(),
      issue: z.string().trim().min(1).max(1000),
    }),
  },
};
export type Crop = z.infer<typeof box>;
export function invokeAgent(
  db: Store,
  name: string,
  input: unknown,
  read: (p: Scan, crop?: Crop) => string,
) {
  const page = (id: string) => {
    const p = db.data<Scan>("pages", id);
    if (!p?.assigned) throw Error("Page is not assigned");
    return p;
  };
  switch (name) {
    case "list_assigned_pages":
      return db
        .list<Scan>("pages")
        .filter((p) => p.assigned)
        .map(({ id, file, book, folio, pdfPage, notes, status }) => ({
          id,
          file,
          book: db.data("books", book),
          folio,
          pdfPage,
          notes,
          status,
        }));
    case "get_region": {
      const a = tools.get_region.schema.parse(input);
      return { image: read(page(a.page), a.box) };
    }
    case "lookup_variants": {
      const a = tools.lookup_variants.schema.parse(input);
      return aliases(db)(a.kind, a.value);
    }
    case "search_entries": {
      const q = search.parse(input);
      if (q.state === "Archived") throw Error("Archived entries unavailable");
      return find(db, { ...q, limit: Math.min(q.limit, 40) });
    }
    case "get_entry": {
      const { id } = tools.get_entry.schema.parse(input);
      const r = db.entry(id);
      if (r.state === "Archived") throw Error("Archived entry");
      return { id, state: r.state, revision: r.revision, body: r.body };
    }
    case "submit_draft": {
      const d = submit.parse(input);
      if (
        !d.entry.transcript.trim() ||
        (!d.entry.regions.length &&
          (!d.entry.source.trim() || !d.entry.citation.trim()))
      )
        throw Error(
          "Include a literal transcript with an assigned region or a source and citation",
        );
      for (const r of d.entry.regions) page(r.page);
      const saved = db.one<{ entry: string; payload: string }>(
        "SELECT entry,payload FROM submissions WHERE job=?",
        d.jobId,
      );
      if (saved) {
        if (saved.payload !== JSON.stringify(d))
          throw Error(
            "This job already exists with different content. Request human review.",
          );
        return { id: saved.entry, repeat: true };
      }
      const b = d.entry;
      const duplicates = db.all<{ id: string }>(
        "SELECT id FROM entries WHERE kind=? AND source=? AND year=? AND number=? AND number!=''",
        b.kind,
        b.source,
        b.year,
        b.number,
      );
      const w: Write = {
        id: "AI-" + crypto.randomUUID(),
        revision: 0,
        body: {
          ...b,
          flags: [
            b.flags,
            duplicates.length ? "Possible duplicate" : "",
            "Check against scan",
          ]
            .filter(Boolean)
            .join(" · "),
        },
        state: "Draft",
        note: d.model + " · " + d.version + " · " + d.jobId,
      };
      db.transaction(() => {
        db.index(w, "Agent");
        db.run(
          "INSERT INTO submissions VALUES(?,?,?)",
          d.jobId,
          w.id,
          JSON.stringify(d),
        );
      });
      return { id: w.id, revision: 1, duplicates };
    }
    case "propose_link":
      return db.setLink(
        { ...tools.propose_link.schema.parse(input), decision: "Lead" },
        "Agent",
      );
    case "flag_issue": {
      const a = tools.flag_issue.schema.parse(input),
        r = db.entry(a.id);
      if (
        r.state !== "Draft" ||
        r.history[0].actor !== "Agent" ||
        db.data("drafts", a.id)
      )
        throw Error("Requires a pending unedited agent draft");
      for (const region of r.body.regions) page(region.page);
      const saved = db.write(
        {
          id: r.id,
          revision: a.revision,
          state: "Draft",
          note: "Flagged for review",
          body: { ...r.body, flags: r.body.flags + " · " + a.issue },
        },
        "Agent",
      );
      return { id: r.id, revision: saved.revision };
    }
    default:
      throw Error("Unsupported tool");
  }
}
