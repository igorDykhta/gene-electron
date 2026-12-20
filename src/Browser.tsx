import { Family } from "./Family";
import { useState, useEffect, useRef } from "react";
import {
  Bookmark,
  Check,
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Filter,
  Flag,
  History,
  Image,
  Link2,
  Pencil,
  Search,
  X,
  FileText,
  GitFork,
  Undo2,
  Archive,
  CheckCheck,
} from "lucide-react";
import {
  type Query,
  type Entry,
  type Body,
  type Person,
  type Link,
  type Index,
  type Write,
  kinds,
  states,
  roles,
  fullName,
  display,
} from "./types/model";
import {
  api,
  useDesk,
  Field,
  Pick,
  Empty,
  Pop,
  SourceLine,
  fmt,
  KindIcon,
  useLoad,
  writeFrom,
  message,
} from "./ui";
import { Viewer } from "./Books";
type Props = {
  id: string;
  select: (id: string) => void;
  query: Query;
  filter: (q: Query) => void;
  review: boolean;
};

function FilterForm({
  value,
  apply,
  close,
}: {
  value: Query;
  apply: (q: Query) => void;
  close: () => void;
}) {
  const [q, set] = useState(value);
  const { terms, stats } = useDesk();
  const field = (
    name:
      | "given"
      | "surname"
      | "status"
      | "role"
      | "other"
      | "place"
      | "relationship"
      | "year"
      | "to"
      | "source",
    label: string,
    options?: string[],
  ) => (
    <Field
      label={label}
      value={q[name]}
      set={(v) => set({ ...q, [name]: v })}
      options={options}
    />
  );
  const opts = (kind: string) =>
    terms.filter((t) => t.kind === kind && !t.archived).map((t) => t.name);
  return (
    <Pop label="Find records" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply(q);
          close();
        }}
      >
        <h3>In the same person</h3>
        <div className="grid3">
          {field("given", "Given name", opts("Name"))}
          {field("surname", "Surname", opts("Surname"))}
          {field("role", "Role", roles)}
          {field("status", "Status")}
          {field("relationship", "Relationship")}
          {field("other", "With someone else")}
        </div>
        <h3>In the entry</h3>
        <div className="grid3">
          {field("place", "Any locality", opts("Place"))}
          {field("year", "From year")}
          {field("to", "Through year")}
          {field(
            "source",
            "Source",
            stats.books.map((b) => b.name),
          )}
          <Pick
            label="Record type"
            value={q.kind || ""}
            values={[["", "All types"], ...kinds]}
            set={(v) => set({ ...q, kind: (v as Query["kind"]) || undefined })}
          />
          <Pick
            label="Review status"
            value={q.state || ""}
            values={[["", "All active"], ...states]}
            set={(v) =>
              set({ ...q, state: (v as Query["state"]) || undefined })
            }
          />
          <Pick
            label="Spelling"
            value={q.mode || "Variants"}
            values={["Variants", "Exact", "Wildcard", "Fuzzy"]}
            set={(v) => set({ ...q, mode: v as Query["mode"] })}
          />
          <Pick
            label="Sort by"
            value={q.order || "Newest"}
            values={["Newest", "Oldest", "Recent"]}
            set={(v) => set({ ...q, order: v as Query["order"] })}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={!!q.flagged}
              onChange={(e) => set({ ...q, flagged: e.target.checked })}
            />{" "}
            Flagged only
          </label>
        </div>
        <p className="muted">
          Use * for several letters or ? for one in wildcard mode. Exact text
          keeps punctuation literal.
        </p>
        <div className="row end">
          <button type="button" onClick={() => set({})}>
            Clear
          </button>
          <button className="primary">Apply filters</button>
        </div>
      </form>
    </Pop>
  );
}
function SavedSearch({
  query,
  set,
}: {
  query: Query;
  set: (q: Query) => void;
}) {
  const [saved, save] = useState<{ name: string; q: Query }[]>(() =>
    JSON.parse(localStorage.getItem("queries") || "[]"),
  );
  const [open, show] = useState(false),
    [name, rename] = useState("");
  function update(next: typeof saved) {
    save(next);
    localStorage.setItem("queries", JSON.stringify(next));
  }
  return (
    <>
      <button
        className="icon"
        title="Saved searches"
        onClick={() => show(true)}
      >
        <Bookmark />
      </button>
      {open && (
        <Pop label="Saved searches" close={() => show(false)}>
          <div className="row">
            <input
              className="grow"
              placeholder="Name this search"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <button
              disabled={!name.trim()}
              onClick={() => {
                update([...saved, { name, q: query }]);
                rename("");
              }}
            >
              Save current
            </button>
          </div>
          {saved.map((item, i) => (
            <div className="row between" key={i}>
              <button
                className="ghost"
                onClick={() => {
                  set(item.q);
                  show(false);
                }}
              >
                {item.name}
              </button>
              <button
                className="icon"
                aria-label="Remove search"
                onClick={() => update(saved.filter((_, n) => i !== n))}
              >
                <X />
              </button>
            </div>
          ))}
        </Pop>
      )}
    </>
  );
}
export function Browser({ id, select, query, filter, review }: Props) {
  const { version, toast } = useDesk();
  const [text, type] = useState(query.q || ""),
    [offset, move] = useState(0),
    [results, set] = useState<Index>(),
    [filters, show] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const key = JSON.stringify(query);
  const apply = (q: Query) => {
    filter(q);
    if (JSON.stringify(q) !== key || offset !== 0) select("");
    move(0);
    type(q.q || "");
  };
  useEffect(() => {
    type(query.q || "");
    move(0);
  }, [key]);
  useEffect(() => {
    if (text === (query.q || "") || review) return;
    const timer = setTimeout(() => apply({ ...query, q: text }), 200);
    return () => clearTimeout(timer);
  }, [text, key]);
  useEffect(() => {
    let done = false;
    api("find", { ...query, offset })
      .then((index) => {
        if (done) return;
        set(index);
        if (
          index.rows.length &&
          (!id || (review && !index.rows.some((r) => r.id === id)))
        )
          select(index.rows[0].id);
        if (!index.total && review) select("");
        if (offset > 0 && !index.rows.length) move(0);
        list.current?.scrollTo(0, 0);
      })
      .catch((e) => toast(message(e)));
    return () => {
      done = true;
    };
  }, [key, version, offset]);
  const current = id || results?.rows[0]?.id;
  const next = (n: number) => {
    select("");
    move(n);
  };
  const restricted = Object.entries(query).some(
    ([k, v]) => !["q", "kind"].includes(k) && v,
  );
  return (
    <div className="browser">
      <div className="results">
        <div className="result-top">
          <div className="row between">
            <h2>{review ? "Review queue" : "Register"}</h2>
            <span className="sub">{fmt(results?.total)} entries</span>
          </div>
          {!review && (
            <>
              <div className="row compact-row">
                <div className="searchbox">
                  <Search />
                  <input
                    placeholder="Search names, places, notes…"
                    value={text}
                    onChange={(e) => type(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") apply({ ...query, q: text });
                    }}
                  />
                  {!!text && (
                    <button
                      aria-label="Clear search"
                      className="icon"
                      onClick={() => apply({ ...query, q: "" })}
                    >
                      <X />
                    </button>
                  )}
                </div>
                <button
                  className={"icon " + (restricted ? "active" : "")}
                  title="Search filters"
                  onClick={() => show(true)}
                >
                  <Filter />
                </button>
                <SavedSearch query={query} set={apply} />
              </div>
              <div className="segments">
                {["All", ...kinds].map((k) => (
                  <button
                    key={k}
                    className={(query.kind || "All") === k ? "picked" : ""}
                    onClick={() =>
                      apply({
                        ...query,
                        kind: k === "All" ? undefined : (k as Body["kind"]),
                      })
                    }
                  >
                    {k}
                  </button>
                ))}
              </div>
              {restricted && (
                <button
                  className="tag"
                  onClick={() => apply({ q: text, kind: query.kind })}
                >
                  Clear filters <X />
                </button>
              )}
            </>
          )}
        </div>
        <div className="scroll grow" ref={list}>
          {results?.rows.map((row) => (
            <button
              className={"record-row " + (current === row.id ? "selected" : "")}
              key={row.id}
              onClick={() => select(row.id)}
            >
              <KindIcon kind={row.kind} />
              <span>
                <strong>{row.title}</strong>
                <small>
                  {[
                    row.kind,
                    display(row.location) ||
                      display(row.source) ||
                      "No locality",
                    row.number && "№ " + row.number,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              <span className="year">
                {row.year || "—"}
                {row.flags ? (
                  <Flag size={12} />
                ) : row.state === "Verified" ? (
                  <Check size={14} />
                ) : null}
              </span>
            </button>
          ))}
          {results && !results.total && (
            <p className="empty">
              {review ? "No entries waiting here." : "No records found."}
            </p>
          )}
        </div>
        {results && results.total > 60 && (
          <div className="pager">
            <button
              className="icon"
              aria-label="First"
              disabled={!offset}
              onClick={() => next(0)}
            >
              <ChevronsLeft />
            </button>
            <button
              className="icon"
              aria-label="Previous"
              disabled={!offset}
              onClick={() => next(Math.max(0, offset - 60))}
            >
              <ChevronLeft />
            </button>
            <span>
              {fmt(offset + 1)}–{fmt(offset + results.rows.length)} of{" "}
              {fmt(results.total)}
            </span>
            <button
              className="icon"
              aria-label="Next"
              disabled={offset + 60 >= results.total}
              onClick={() => next(offset + 60)}
            >
              <ChevronRight />
            </button>
            <button
              className="icon"
              aria-label="Last"
              disabled={offset + 60 >= results.total}
              onClick={() => next(Math.floor((results.total - 1) / 60) * 60)}
            >
              <ChevronsRight />
            </button>
          </div>
        )}
      </div>
      {current ? (
        <Detail id={current} key={current} />
      ) : (
        <Empty title={review ? "Queue clear" : "Select an entry"}>
          {review
            ? "Drafts and flagged readings are reviewed separately."
            : "Adjust your search or add a new record."}
        </Empty>
      )}
      {filters && (
        <FilterForm value={query} apply={apply} close={() => show(false)} />
      )}
    </div>
  );
}
export function RecordBody({
  r,
  onPerson,
}: {
  r: Body;
  onPerson?: (p: string) => void;
}) {
  const { stats } = useDesk(),
    [region, setRegion] = useState(r.regions[0]);
  const scan = stats.pages.find((x) => x.id === region?.page);
  const label = (id?: string) => {
    const p = r.people.find((p) => p.id === id);
    return p ? fullName(p) : "Unresolved";
  };
  return (
    <>
      {r.flags && (
        <div className="warning">
          <Flag /> {r.flags}
        </div>
      )}
      {r.notes && (
        <div className="quote">
          <div className="eyebrow">Comment</div>
          <p>{r.notes}</p>
        </div>
      )}
      {scan && (
        <>
          <div className="row">
            {r.regions.map((clip, i) => (
              <button
                key={clip.id}
                className={clip.id === region.id ? "active" : ""}
                onClick={() => setRegion(clip)}
              >
                {clip.label || "Scan " + (i + 1)}
              </button>
            ))}
          </div>
          <Viewer key={scan.id} page={scan} region={region} />
        </>
      )}
      <div className="metadata">
        {[
          ["Date", r.date || r.year],
          ["Locality", display(r.location)],
          ["Source", r.source || "Unattributed"],
          ["Citation", r.citation],
          ["Burial", r.burial],
          ["Cause of death", r.cause],
          ["Legacy mode", r.mode],
        ]
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
      </div>
      <h3>
        People <small>{r.people.length}</small>
      </h3>
      <div className="people">
        {r.people.map((p) => (
          <button
            className="person-row"
            key={p.id}
            onClick={() => onPerson?.(p.id)}
            disabled={!onPerson}
          >
            <span className="role">{p.role}</span>
            <span>
              <strong>{fullName(p)}</strong>
              {(p.place || p.notes || p.original || p.occupation || p.sex) && (
                <small>
                  {[display(p.place), p.occupation, p.sex, p.notes, p.original]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              )}
            </span>
            <span className="chips">
              {p.age && <small>Age {p.age}</small>}
              {p.estate && <span>{p.estate}</span>}
              {p.status && <span>{p.status}</span>}
              {onPerson && <ChevronRight />}
            </span>
          </button>
        ))}
      </div>
      {!!r.relations.length && (
        <>
          <h3>Relationships</h3>
          {r.relations.map((l, i) => (
            <p key={i} className="line">
              <b>{label(l.subject)}</b>{" "}
              <span className="muted"> · {l.predicate} of · </span>{" "}
              {label(l.object)} {l.quote && "“" + l.quote + "”"} {l.notes}
            </p>
          ))}
        </>
      )}
      {r.events.map((e, i) => (
        <p className="line" key={i}>
          {[e.type, e.date, e.calendar, e.place, e.notes]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ))}
      {!!r.facts.length && <h3>Additional facts</h3>}
      {r.facts.map((f, i) => (
        <div className="line" key={i}>
          <b>
            {f.subject ? label(f.subject) + " · " : ""}
            {f.field}
          </b>{" "}
          {f.value} {f.quote && "“" + f.quote + "”"} {f.notes}
          {f.region && (
            <button
              onClick={() => {
                setRegion(r.regions.find((x) => x.id === f.region)!);
                document.querySelector(".detail .viewer")?.scrollIntoView();
              }}
            >
              View evidence
            </button>
          )}
        </div>
      ))}
      {r.transcript && (
        <>
          <h3>Transcription</h3>
          <p className="verbatim">{r.transcript}</p>
        </>
      )}
      {r.translation && (
        <>
          <h3>Translation</h3>
          <p className="verbatim">{r.translation}</p>
        </>
      )}
    </>
  );
}
function Detail({ id }: { id: string }) {
  const { version, edit, refresh, toast, stats } = useDesk();
  const e = useLoad(() => api("entry", id), [id, version]);
  const [tab, change] = useState("Entry"),
    [pid, choose] = useState(""),
    [preview, previewVersion] = useState<number>();
  if (!e) return <div />;
  const save = async (w: Write) => {
    if (stats.scratch.some((s) => s.id === id))
      return toast("Resume your unfinished edit first.");
    await api("write", w);
    await refresh(true);
    toast("Revision saved");
    change("Entry");
  };
  const r = e.body;
  const chosen =
    r.people.find((p) => p.id === pid) ||
    r.people.find((p) => p.status === "Widow") ||
    r.people[0];
  const metadata = e.history.find((v) => v.revision === preview);
  return (
    <div className="detail scroll">
      <div className="reading">
        <div className="row between">
          <div className="row">
            <KindIcon kind={e.kind} />
            <SourceLine e={e} />
          </div>
          <div className="row">
            <span className="tag">{e.state}</span>
            <button onClick={() => edit(writeFrom(e))}>
              <Pencil />
              Edit
            </button>
          </div>
        </div>
        <h1>{e.title}</h1>
        <div className="tabs">
          {["Entry", "Research", "History"].map((t) => (
            <button
              key={t}
              className={t === tab ? "current" : ""}
              onClick={() => change(t)}
            >
              {t === "Entry" ? (
                <FileText />
              ) : t === "Research" ? (
                <GitFork />
              ) : (
                <History />
              )}
              {t}
              {t === "History" ? " · " + e.revision : ""}
            </button>
          ))}
        </div>
        {tab === "Entry" ? (
          <>
            <RecordBody
              r={r}
              onPerson={(id) => {
                choose(id);
                change("Research");
              }}
            />
            <div className="row bottom">
              {e.state !== "Archived" && e.state !== "Verified" && (
                <button
                  className="primary"
                  onClick={() =>
                    save({
                      ...writeFrom(e),
                      state: "Verified",
                      note: "Reviewed",
                    })
                  }
                >
                  <CheckCheck />
                  {e.state === "Draft" ? "Approve draft" : "Mark verified"}
                </button>
              )}
              <button onClick={() => edit(writeFrom(e))}>
                <Image /> Attach scan
              </button>
              <button
                className="ghost"
                onClick={() => {
                  if (
                    confirm(
                      e.state === "Archived"
                        ? "Restore this entry?"
                        : "Archive this entry? You can restore it using the Archived filter.",
                    )
                  )
                    save({
                      ...writeFrom(e),
                      state:
                        e.state === "Archived"
                          ? e.history.find((x) => x.state !== "Archived")
                              ?.state || "Indexed"
                          : "Archived",
                      note: e.state === "Archived" ? "Restored" : "Archived",
                    });
                }}
              >
                <Archive />
                {e.state === "Archived" ? "Restore" : "Archive"}
              </button>
            </div>
          </>
        ) : tab === "History" ? (
          <>
            {e.history.map((v) => (
              <div key={v.revision} className="paper">
                <div className="row between">
                  <b>
                    Revision {v.revision} · {v.state}
                  </b>
                  <small>{v.created} UTC</small>
                </div>
                <p>
                  {v.actor} · {v.note}
                </p>
                <div className="row">
                  <button onClick={() => previewVersion(v.revision)}>
                    View
                  </button>
                  {v.revision !== e.revision && (
                    <button
                      onClick={() => {
                        if (confirm("Restore this revision as a new version?"))
                          save({
                            ...writeFrom(e),
                            body: v.body,
                            state: v.state,
                            note: "Restored revision " + v.revision,
                          });
                      }}
                    >
                      <Undo2 />
                      Restore
                    </button>
                  )}
                </div>
              </div>
            ))}
            {e.legacy && (
              <details open>
                <summary>Original database row</summary>
                <pre>{JSON.stringify(e.legacy, null, 2)}</pre>
              </details>
            )}
            {metadata && (
              <Pop
                label={"Revision " + preview}
                close={() => previewVersion(undefined)}
              >
                <RecordBody r={metadata.body} />
              </Pop>
            )}
          </>
        ) : chosen ? (
          <Research key={chosen.id} e={e} p={chosen} choose={choose} />
        ) : (
          <p>Add a participant to research this entry.</p>
        )}
      </div>
    </div>
  );
}
function Research({
  e,
  p,
  choose,
}: {
  e: Entry;
  p: Person;
  choose: (pid: string) => void;
}) {
  const { version, inspect } = useDesk();
  const request = { id: e.id, person: p.id };
  const results = useLoad(() => api("candidates", request), [version]),
    graph = useLoad(() => api("graph", request), [version]);
  const [family, showFamily] = useState(false);
  const [target, focus] = useState<{ id: string; pid: string }>(),
    [manual, manualId] = useState("");
  const links = e.links.filter((l) =>
    l.a === e.id ? l.personA === p.id : l.personB === p.id,
  );
  return (
    <>
      <Pick
        label="Research this participant"
        value={p.id}
        set={choose}
        values={e.body.people.map((a) => [a.id, a.role + " · " + fullName(a)])}
      />
      {e.body.notes && <p className="quote">{e.body.notes}</p>}
      <div className="row between">
        <h3>Family and timeline</h3>
        <button onClick={() => showFamily(true)}>
          <GitFork />
          Family tree
        </button>
      </div>
      {family && <Family root={request} close={() => showFamily(false)} />}
      {graph?.nodes.map((n) => (
        <div key={n.id + n.person.id} className="tree">
          <button className="ghost" onClick={() => inspect(n.id)}>
            {n.year} · {fullName(n.person)} · {n.person.role} · {n.id}
          </button>
          <div className="row">
            {n.relations.map((r, i) => (
              <button
                key={i}
                className="tag"
                onClick={() => {
                  if (n.id === e.id) choose(r.id);
                  else inspect(n.id);
                }}
              >
                {r.role} · {r.name}
              </button>
            ))}
          </div>
        </div>
      ))}
      {links.map((l) => {
        const [id, pid] = l.a === e.id ? [l.b, l.personB] : [l.a, l.personA];
        return (
          <button
            key={id + pid}
            className="line link"
            onClick={() => focus({ id, pid })}
          >
            <Link2 />
            {l.decision} · {id} · {l.notes || pid}
          </button>
        );
      })}
      <h3>Compare entries</h3>
      <form
        className="row"
        onSubmit={(ev) => {
          ev.preventDefault();
          if (manual.trim()) focus({ id: manual.trim(), pid: "" });
        }}
      >
        <input
          className="grow"
          placeholder="Compare by entry ID, e.g. M1"
          value={manual}
          onChange={(e) => manualId(e.target.value)}
        />
        <button>Compare</button>
      </form>
      {results?.map((row) => (
        <button
          key={row.id + row.person}
          className="match"
          onClick={() => focus({ id: row.id, pid: row.person })}
        >
          <KindIcon kind={row.kind} />
          <span>
            <b>{row.title}</b>
            <small>
              <SourceLine e={row} />
            </small>
            <small className="positive">{row.reason.join(" · ")}</small>
            {row.conflicts.map((c) => (
              <small className="negative" key={c}>
                {c}
              </small>
            ))}
          </span>
          <ChevronRight />
        </button>
      ))}
      {results && !results.length && (
        <p>There are no close matches in the index.</p>
      )}
      {target && (
        <Comparison
          e={e}
          p={p}
          target={target}
          close={() => focus(undefined)}
        />
      )}
    </>
  );
}
function Comparison({
  e,
  p,
  target,
  close,
}: {
  e: Entry;
  p: Person;
  target: { id: string; pid: string };
  close: () => void;
}) {
  const { refresh, toast, inspect } = useDesk();
  const [other, set] = useState<Entry>(),
    [id, choose] = useState(target.pid),
    [reason, note] = useState("");
  useEffect(() => {
    api("entry", target.id)
      .then((o) => {
        set(o);
        choose(target.pid || o.body.people[0]?.id || "");
      })
      .catch((err) => {
        toast(message(err));
        close();
      });
  }, []);
  const existing = e.links.find((l) =>
    l.a === e.id
      ? l.personA === p.id && l.b === target.id && l.personB === id
      : l.personB === p.id && l.a === target.id && l.personA === id,
  );
  useEffect(() => note(existing?.notes || ""), [id, existing]);
  if (!other) return null;
  async function decide(decision: Link["decision"]) {
    if (
      decision === "Confirmed" &&
      !confirm(
        "Link these two appearances as one research identity? The underlying entries will be preserved.",
      )
    )
      return;
    await api("setLink", {
      a: e.id,
      personA: p.id,
      b: target.id,
      personB: id,
      decision,
      notes: reason,
    });
    await refresh();
    close();
  }
  return (
    <Pop label={fullName(p) + " · " + e.year} close={close}>
      <div className="row between">
        <SourceLine e={other} />
        <button onClick={() => inspect(other.id)}>Open entry</button>
      </div>
      <div className="paper">
        <strong>
          {p.role} · {fullName(p)}
        </strong>
        <small>
          {[p.place, p.age, p.status, e.body.notes].filter(Boolean).join(" · ")}
        </small>
        {e.body.relations
          .filter((l) => l.object === p.id)
          .map((l) => (
            <small key={l.subject + l.predicate}>
              {l.predicate} ·{" "}
              {fullName(e.body.people.find((x) => x.id === l.subject)!)}
            </small>
          ))}
      </div>
      <Pick
        label="Candidate"
        value={id}
        values={other.body.people.map((m) => [
          m.id,
          fullName(m) + " · " + m.role,
        ])}
        set={choose}
      />
      <Field label="Evidence and conflicts" value={reason} set={note} />
      <div className="row">
        {(["Lead", "Confirmed", "Rejected", "Removed"] as const).map((d, i) =>
          d === "Removed" && !existing ? null : (
            <button
              key={d}
              disabled={!id || (!reason.trim() && d === "Confirmed")}
              className={existing?.decision === d ? "active" : ""}
              onClick={() => decide(d)}
            >
              {["Save lead", "Confirm identity", "Dismiss", "Unlink"][i]}
            </button>
          ),
        )}
      </div>
      <RecordBody r={other.body} />
    </Pop>
  );
}
