import { Suggestions, roleLinks } from "./suggestions";
import { useState, useEffect, useMemo, useRef } from "react";
import {
  X,
  Plus,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Trash2,
  ArrowDown,
  ArrowUp,
  Save,
  ArrowRight,
  ImagePlus,
} from "lucide-react";
import {
  type Body,
  type Write,
  type Person,
  type Scan,
  type Entry,
  uid,
  blank,
  person,
  roles,
  fullName,
  initialRoles,
  recordBody,
} from "./types/model";
import {
  api,
  useDesk,
  Field,
  Pick,
  KindIcon,
  fileLabel,
  pageOptions,
  message,
} from "./ui";
import { Viewer, BookForm } from "./Books";

type Props = {
  initial: Write;
  close: (id?: string, next?: Write) => Promise<void>;
};
type Lists = { Name: string[]; Surname: string[]; Place: string[] };
const hasInfo = (p: Person) =>
  Object.entries(p).some(([k, v]) => !["role", "id"].includes(k) && v);
function Participant({
  p,
  set,
  remove,
  move,
  opts,
}: {
  p: Person;
  set: (p: Person) => void;
  remove: () => void;
  move: (d: number) => void;
  opts: Lists;
}) {
  const [open, toggle] = useState(false);
  const field = (key: keyof Person, label: string, options?: string[]) => (
    <Field
      value={p[key]}
      label={label}
      options={options}
      set={(v) => set({ ...p, [key]: v })}
    />
  );
  return (
    <div className="participant">
      <div className="person-fields">
        {field("role", "Role", roles)}
        {field("given", "Given name", opts.Name)}
        {field("surname", "Surname", opts.Surname)}
        <button
          title={open ? "Hide details" : "More details"}
          className="icon"
          onClick={() => toggle(!open)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
        </button>
      </div>
      <div className="grid3">
        {field("place", "Locality", opts.Place)}
        {field("age", "Age and units")}
        {field("status", "Status", [
          "Widow",
          "Widower",
          "Married",
          "Single",
          "Unknown",
          "вдова",
          "вдовец",
          "жена",
          "девка",
        ])}
      </div>
      {open ? (
        <>
          <div className="grid3">
            {field("otherNames", "Other names")}
            {field("estate", "Estate or rank", [
              "кр.",
              "двор.",
              "солдат",
              "слав.",
            ])}
            {field("occupation", "Occupation")}
            {field("sex", "Sex as stated")}
            {field("original", "Original wording")}
            {field("notes", "Extra information")}
          </div>
          <div className="row end">
            <button title="Move up" onClick={() => move(-1)}>
              <ArrowUp />
            </button>
            <button title="Move down" onClick={() => move(1)}>
              <ArrowDown />
            </button>
            <button className="danger" onClick={remove}>
              <Trash2 /> Remove person
            </button>
          </div>
        </>
      ) : (
        <small>
          {[p.otherNames, p.estate, p.occupation, p.notes, p.original]
            .filter(Boolean)
            .join(" · ")}
        </small>
      )}
    </div>
  );
}
export function Editor({ initial, close }: Props) {
  const { stats, terms, toast, refresh } = useDesk(),
    [w, update] = useState(initial),
    [dirty, mark] = useState(false),
    [state, status] = useState(""),
    [busy, wait] = useState(false);
  const [legacy, original] = useState<Entry>();
  const [active, focus] = useState(initial.body.regions[0]?.id),
    [newBook, addBook] = useState(false);
  const [book, selectBook] = useState(stats.books[0]?.id || "");
  const [compare, second] = useState("");
  const proposed = roleLinks(w.body);
  const opts = useMemo(() => {
    const o: Lists = { Name: [], Surname: [], Place: [] };
    for (const t of terms) if (!t.archived) o[t.kind].push(t.name);
    return o;
  }, [terms]);
  const r = w.body,
    region = r.regions.find((b) => b.id === active) || r.regions[0];
  const page = stats.pages.find((p) => p.id === region?.page),
    other = stats.pages.find((p) => p.id === compare);
  const put = (v: Partial<Body>) => {
    mark(true);
    update((o) => ({ ...o, body: { ...o.body, ...v } }));
  };
  const setState = (state: Write["state"]) => {
    mark(true);
    update({ ...w, state });
  };
  const change = <
    K extends "people" | "events" | "relations" | "facts" | "regions",
  >(
    key: K,
    i: number,
    patch: Partial<Body[K][number]>,
  ) => {
    const list = r[key].slice();
    list[i] = { ...list[i], ...patch };
    put({ [key]: list });
  };
  const drop = (key: "events" | "relations" | "facts", i: number) => (
    <button
      className="icon danger"
      title="Remove"
      onClick={() => put({ [key]: r[key].filter((_, k) => k !== i) })}
    >
      <Trash2 />
    </button>
  );
  const personOptions: [string, string][] = r.people.map((p) => [
    p.id,
    p.role + " · " + fullName(p),
  ]);
  const line = (
    key:
      | "date"
      | "year"
      | "location"
      | "source"
      | "citation"
      | "number"
      | "notes"
      | "transcript"
      | "translation"
      | "cause"
      | "mode"
      | "burial"
      | "flags",
    label: string,
    multi = false,
    opts?: string[],
  ) => (
    <Field
      value={r[key]}
      label={label}
      multi={multi}
      options={opts}
      set={(v) => put({ [key]: v })}
    />
  );
  useEffect(() => {
    if (w.revision) api("entry", w.id).then(original);
  }, [w.id]);
  useEffect(() => {
    if (!dirty || busy) return;
    let live = true;
    api("saveDraft", w)
      .then(() => {
        if (live) status("Draft saved");
      })
      .catch(() => {
        if (live) status("Complete required fields for autosave");
      });
    return () => {
      live = false;
    };
  }, [w, dirty, busy]);
  const locked = useRef(false);
  async function finish(next: boolean) {
    if (locked.current) return;
    locked.current = true;
    try {
      const used = new Set([
        ...r.relations.flatMap((l) => [l.subject, l.object]),
        ...r.facts.map((f) => f.subject),
      ]);
      const people = r.people.filter(
        (p) =>
          w.revision ||
          hasInfo(p) ||
          used.has(p.id) ||
          !initialRoles[r.kind].includes(p.role),
      );
      if (
        !r.year &&
        !r.date &&
        !r.transcript &&
        !r.number &&
        !r.notes &&
        !people.length
      )
        throw Error("Enter a person, source text or record details first.");
      const body = recordBody.parse({ ...r, people });
      const duplicates =
        body.number && body.year
          ? await api("find", {
              q: body.number,
              kind: body.kind,
              year: body.year,
              to: body.year,
              source: body.source,
              limit: 200,
            })
          : null;
      if (
        !w.revision &&
        duplicates?.rows.some(
          (e) => e.number === r.number && e.source === r.source,
        ) &&
        !confirm(
          "This year and register number already exist. Save as a distinct entry?",
        )
      )
        return;
      wait(true);
      const result = await api("write", { ...w, body });
      const following = next ? blank(r.kind) : undefined;
      if (following)
        Object.assign(following.body, {
          source: r.source,
          citation: r.citation,
          year: r.year,
          number: /^\d+$/.test(r.number) ? String(Number(r.number) + 1) : "",
          regions: page ? [{ id: uid(), page: page.id, label: "" }] : [],
        });
      await close(result.id, following);
      toast("Saved " + result.id);
    } catch (e) {
      toast(message(e));
      wait(false);
      locked.current = false;
    }
  }
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "Enter" || e.key === "s")) {
        e.preventDefault();
        void finish(e.key === "Enter");
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  });
  async function leave(discard = false) {
    if (busy) return;
    if (discard) {
      if (!confirm("Discard the unfinished changes?")) return;
      await api("dropDraft", w.id);
    } else if (dirty) await api("saveDraft", w);
    await close();
  }
  function attach(p: Scan) {
    const id = uid(),
      b = stats.books.find((b) => b.id === p.book);
    focus(id);
    put({
      regions: [...r.regions, { id, page: p.id, label: "" }],
      source: r.source || b?.name || "",
    });
  }
  async function importNow() {
    const list = await api("addPages", { book, folder: false });
    await refresh();
    if (list[0]) {
      attach(list[0]);
      if (list[0].pdfPage) toast("Open Books to render all pages of the PDF.");
    }
  }
  return (
    <div className="editor">
      <div className="bar">
        <button
          className="icon"
          aria-label="Close editor"
          onClick={() => leave()}
        >
          <X />
        </button>
        <KindIcon kind={r.kind} />
        <h2>
          {w.revision ? "Edit" : "New"} {r.kind.toLowerCase()}
        </h2>
        <small>{state}</small>
        <div className="spacer" />
        <button className="ghost" onClick={() => leave(true)}>
          Discard edits
        </button>
        <select
          value={w.state}
          aria-label="Save as"
          onChange={(e) => setState(e.target.value as Write["state"])}
        >
          {["Draft", "Indexed", "Verified", "Archived"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button
          disabled={busy}
          onClick={() => finish(true)}
          title="Cmd + Enter"
        >
          Save & next <ArrowRight />
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => finish(false)}
        >
          <Save /> Save entry
        </button>
      </div>
      <div className="edit-grid">
        <div className="scroll evidence">
          <div className="row between">
            <h2>Evidence</h2>
            <button onClick={() => addBook(true)}>
              <Plus />
              Book
            </button>
          </div>
          {stats.books.length > 0 && (
            <div className="row">
              <select
                aria-label="Source book"
                value={book}
                className="grow"
                onChange={(e) => selectBook(e.target.value)}
              >
                {stats.books.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <button onClick={importNow}>
                <ImagePlus />
                Import scans
              </button>
            </div>
          )}
          {stats.pages.length > 0 && (
            <select
              className="full"
              aria-label="Attach scan"
              value=""
              onChange={(e) =>
                attach(stats.pages.find((p) => p.id === e.target.value)!)
              }
            >
              <option value="" disabled>
                Attach an existing page…
              </option>
              {pageOptions(stats.books, stats.pages).map(([id, s]) => (
                <option key={id} value={id}>
                  {s}
                </option>
              ))}
            </select>
          )}
          {region && page ? (
            <>
              <div className="row">
                {r.regions.map((b, i) => (
                  <button
                    className={b === region ? "active" : ""}
                    key={b.id}
                    onClick={() => focus(b.id)}
                  >
                    {b.label || "Area " + (i + 1)}
                  </button>
                ))}
                <button
                  className="icon"
                  title="Detach this region"
                  onClick={() => {
                    if (r.facts.some((x) => x.region === region.id))
                      return toast("Detach this area from its facts first.");
                    put({ regions: r.regions.filter((x) => x !== region) });
                  }}
                >
                  <X />
                </button>
              </div>
              <div className="row between">
                <small>{fileLabel(page)}</small>
                <button onClick={() => attach(page)}>
                  <Plus /> Area
                </button>
              </div>
              <Viewer
                key={page.id}
                page={page}
                region={region}
                draw={(box) =>
                  change("regions", r.regions.indexOf(region), { box })
                }
              />
              <Field
                label="Area label"
                value={region.label}
                set={(label) =>
                  change("regions", r.regions.indexOf(region), { label })
                }
              />
              <Pick
                label="Compare a second page"
                value={compare}
                set={second}
                values={[["", "Off"], ...pageOptions(stats.books, stats.pages)]}
              />
              {other && <Viewer page={other} key={other.id} />}
            </>
          ) : (
            <div className="scan-placeholder">
              <BookOpen />
              <strong>No scan attached</strong>
              <p>
                {stats.books.length
                  ? "Import or select a page above."
                  : "Add a source book to attach original pages."}
              </p>
            </div>
          )}
          {legacy?.legacy && (
            <details>
              <summary>Original database row</summary>
              <pre>{JSON.stringify(legacy.legacy, null, 2)}</pre>
            </details>
          )}
          <Suggestions body={r} id={w.id} />
          {line("transcript", "Literal transcription", true)}
          {line("translation", "Translation", true)}
          {line("notes", "Comments and marginal notes", true)}
          {line("flags", "Questions for review", true)}
        </div>
        <div className="scroll form">
          <h2>Record details</h2>
          <div className="grid3">
            {line("year", "Register year")}
            {line("number", "Entry №")}
            {line("date", "Event date as written")}
          </div>
          <div className="grid2">
            {line(
              "source",
              "Source",
              false,
              stats.books.map((b) => b.name),
            )}
            {line("location", "Event locality", false, opts.Place)}
          </div>
          {line("citation", "Archive, folio, link or citation")}
          {r.kind === "Death" && (
            <div className="grid3">
              {line("burial", "Gravesite", false, opts.Place)}
              {line("cause", "Cause of death")}
              {line("mode", "Legacy mode")}
            </div>
          )}
          <h3>People and roles</h3>
          {r.people.map((p, i) => (
            <Participant
              p={p}
              key={p.id}
              opts={opts}
              set={(data) => change("people", i, data)}
              move={(d) => {
                const a = [...r.people];
                if (i + d < 0 || i + d >= a.length) return;
                [a[i], a[i + d]] = [a[i + d], a[i]];
                put({ people: a });
              }}
              remove={() => {
                if (
                  r.relations.some(
                    (l) => l.subject === p.id || l.object === p.id,
                  ) ||
                  r.facts.some((f) => f.subject === p.id)
                )
                  return toast(
                    "Remove this person’s linked facts and relationships first.",
                  );
                if (!hasInfo(p) || confirm("Remove this participant?"))
                  put({ people: r.people.filter((x) => x !== p) });
              }}
            />
          ))}
          <div className="row">
            {[
              "Relative",
              "Witness",
              r.kind === "Birth"
                ? "Godparent"
                : r.kind === "Death"
                  ? "Surviving child"
                  : "Former spouse",
              "Other",
            ].map((role) => (
              <button
                key={role}
                onClick={() =>
                  put({
                    people: [...r.people, person.parse({ id: uid(), role })],
                  })
                }
              >
                <Plus />
                {role}
              </button>
            ))}
          </div>
          <h3>Relationships</h3>
          {!!proposed.length && (
            <div className="paper">
              <small>Suggested from participant roles</small>
              {proposed.map((rel) => (
                <p key={rel.subject + rel.object}>
                  {fullName(r.people.find((p) => p.id === rel.subject)!)} ·{" "}
                  {rel.predicate} of ·{" "}
                  {fullName(r.people.find((p) => p.id === rel.object)!)}
                </p>
              ))}
              <button
                onClick={() =>
                  put({ relations: [...r.relations, ...proposed] })
                }
              >
                Add suggested relationships
              </button>
            </div>
          )}
          {r.relations.map((l, i) => (
            <div className="paper" key={i}>
              <div className="grid3">
                <Pick
                  label="Person"
                  values={personOptions}
                  value={l.subject}
                  set={(subject) => change("relations", i, { subject })}
                />
                <Field
                  label="Relationship"
                  value={l.predicate}
                  options={[
                    "Father",
                    "Mother",
                    "Nephew",
                    "Niece",
                    "Spouse",
                    "Sibling",
                    "Widow",
                    "Child",
                    "Godparent",
                    "Uncle",
                    "Aunt",
                  ]}
                  set={(predicate) => change("relations", i, { predicate })}
                />
                <Pick
                  label="Of"
                  values={[
                    ["", "Unresolved"],
                    ...personOptions.filter(([k]) => k !== l.subject),
                  ]}
                  value={l.object || ""}
                  set={(object) =>
                    change("relations", i, { object: object || undefined })
                  }
                />
              </div>
              <div className="row">
                <Field
                  label="Exact wording"
                  value={l.quote}
                  set={(quote) => change("relations", i, { quote })}
                />
                <Field
                  label="Notes"
                  value={l.notes}
                  set={(notes) => change("relations", i, { notes })}
                />
                {drop("relations", i)}
              </div>
            </div>
          ))}
          <button
            disabled={!r.people.length}
            onClick={() =>
              put({
                relations: [
                  ...r.relations,
                  {
                    subject: r.people[0].id,
                    predicate: "Relative",
                    quote: "",
                    notes: "",
                  },
                ],
              })
            }
          >
            <Plus /> Relationship
          </button>
          <h3>Events and dates</h3>
          {r.events.map((a, i) => (
            <div className="paper" key={i}>
              <div className="grid3">
                <Field
                  label="Event"
                  value={a.type}
                  options={[
                    "Baptism",
                    "Banns",
                    "Burial",
                    "Registration",
                    "Death",
                    "Residence",
                  ]}
                  set={(type) => change("events", i, { type })}
                />
                <Field
                  label="Date or range"
                  value={a.date}
                  set={(date) => change("events", i, { date })}
                />
                <Field
                  label="Calendar"
                  value={a.calendar}
                  set={(calendar) => change("events", i, { calendar })}
                />
              </div>
              <div className="row">
                <Field
                  label="Locality"
                  value={a.place}
                  options={opts.Place}
                  set={(place) => change("events", i, { place })}
                />
                <Field
                  label="Notes"
                  value={a.notes}
                  set={(notes) => change("events", i, { notes })}
                />
                {drop("events", i)}
              </div>
            </div>
          ))}
          <button
            onClick={() =>
              put({
                events: [
                  ...r.events,
                  {
                    type:
                      r.kind === "Birth"
                        ? "Baptism"
                        : r.kind === "Death"
                          ? "Burial"
                          : "Banns",
                    date: "",
                    place: "",
                    calendar: "",
                    notes: "",
                  },
                ],
              })
            }
          >
            <Plus /> Event
          </button>
          <h3>Additional facts</h3>
          {r.facts.map((f, i) => (
            <div className="paper" key={i}>
              <div className="grid3">
                <Pick
                  label="About"
                  values={[["", "Entry"], ...personOptions]}
                  value={f.subject || ""}
                  set={(s) => change("facts", i, { subject: s || undefined })}
                />
                <Field
                  label="Field"
                  value={f.field}
                  set={(field) => change("facts", i, { field })}
                />
                <Field
                  label="Value"
                  value={f.value}
                  set={(value) => change("facts", i, { value })}
                />
                <Field
                  label="Source quote"
                  value={f.quote}
                  set={(quote) => change("facts", i, { quote })}
                />
                <Field
                  label="Notes"
                  value={f.notes}
                  set={(notes) => change("facts", i, { notes })}
                />
                <Pick
                  label="Evidence"
                  value={f.region || ""}
                  values={[
                    ["", "None"],
                    ...r.regions.map((a, j): [string, string] => [
                      a.id,
                      a.label || "Area " + (j + 1),
                    ]),
                  ]}
                  set={(v) => {
                    focus(v);
                    change("facts", i, { region: v || undefined });
                  }}
                />
              </div>
              {drop("facts", i)}
            </div>
          ))}
          <button
            onClick={() =>
              put({
                facts: [
                  ...r.facts,
                  {
                    field: "Note",
                    value: "",
                    quote: "",
                    notes: "",
                    region: region?.id,
                  },
                ],
              })
            }
          >
            <Plus />
            Fact or note
          </button>
          <hr />
          <Field
            label="Revision note"
            value={w.note}
            set={(note) => {
              mark(true);
              update({ ...w, note });
            }}
          />
        </div>
      </div>
      {newBook && (
        <BookForm
          done={async (b) => {
            addBook(false);
            if (b) {
              await refresh();
              selectBook(b.id);
            }
          }}
        />
      )}
    </div>
  );
}
