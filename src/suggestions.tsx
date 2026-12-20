import { useState, useEffect } from "react";
import {
  type Body,
  type Entry,
  type Relation,
  type Summary,
  fullName,
} from "./types/model";
import { api, Pick, useDesk, Pop, SourceLine, message } from "./ui";
import { RecordBody } from "./Browser";

export function roleLinks(r: Body): Relation[] {
  const active = r.people.filter(
    (p) => p.given || p.surname || p.otherNames || p.original || p.notes,
  );
  const proposals: Relation[] = [];
  function pair(a: string, relation: string, b: string) {
    const to = active.filter((p) => p.role === b);
    if (to.length !== 1) return;
    for (const from of active.filter((p) => p.role === a)) {
      const subject = from.id,
        object = to[0].id;
      if (
        r.relations.some(
          (l) =>
            (l.subject === subject && l.object === object) ||
            (l.subject === object && l.object === subject),
        )
      )
        continue;
      proposals.push({
        subject,
        object,
        predicate: relation,
        quote: "",
        notes: "",
      });
    }
  }
  if (r.kind === "Marriage") {
    pair("Groom", "Spouse", "Bride");
    for (const role of ["Groom", "Bride"]) {
      pair(role + "’s father", "Father", role);
      pair(role + "’s mother", "Mother", role);
    }
  } else {
    const target = r.kind === "Birth" ? "Child" : "Deceased";
    pair("Father", "Father", target);
    pair("Mother", "Mother", target);
    if (r.kind === "Birth") pair("Godparent", "Godparent", target);
    else {
      pair("Spouse", "Spouse", target);
      pair("Surviving child", "Child", target);
    }
  }
  return proposals;
}
export function Suggestions({ body, id }: { body: Body; id: string }) {
  const { toast } = useDesk();
  const [selected, pick] = useState(""),
    [matches, show] = useState<Summary[]>([]),
    [entry, open] = useState<Entry>();
  const people = body.people.filter((p) => p.given || p.surname);
  const p = people.find((p) => p.id === selected) || people[0];
  useEffect(() => {
    if (!p) {
      show([]);
      return;
    }
    let stale = false;
    const timer = setTimeout(async () => {
      try {
        const out = await api("find", {
          given: p.given,
          surname: p.surname,
          limit: 9,
        });
        if (!stale) show(out.rows.filter((e) => e.id !== id).slice(0, 8));
      } catch (e) {
        toast(message(e));
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id, p?.id, p?.given, p?.surname]);
  if (!p) return null;
  return (
    <details open={!body.regions.length} className="live">
      <summary>Possible matches in the register</summary>
      <Pick
        label="Match by name"
        value={p.id}
        values={people.map((a) => [a.id, a.role + " · " + fullName(a)])}
        set={pick}
      />
      {matches.map((m) => (
        <button key={m.id} onClick={async () => open(await api("entry", m.id))}>
          <span>
            {m.title}
            <small>
              <SourceLine e={m} />
            </small>
          </span>
        </button>
      ))}
      {!matches.length && <small>No matches for these names.</small>}
      {entry && (
        <Pop close={() => open(undefined)} label={entry.title}>
          <SourceLine e={entry} />
          <RecordBody r={entry.body} />
        </Pop>
      )}
    </details>
  );
}
