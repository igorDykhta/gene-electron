import { useState } from "react";
import { type GraphNode, fullName, fold } from "./types/model";
import { useDesk, useLoad, Pop, api } from "./ui";
type Focus = { id: string; person: string };
type Relative = GraphNode["relations"][number] & { ref: string; year: string };
function group(rel: Relative) {
  const r = fold(rel.role);
  if (
    [
      "father",
      "mother",
      "parent",
      "subject is child of",
      "subject is son of",
      "subject is daughter of",
    ].includes(r)
  )
    return "Parents";
  if (
    [
      "child",
      "son",
      "daughter",
      "subject is father of",
      "subject is mother of",
      "subject is parent of",
    ].includes(r)
  )
    return "Children";
  if (
    [
      "spouse",
      "husband",
      "wife",
      "subject is spouse of",
      "subject is husband of",
      "subject is wife of",
    ].includes(r)
  )
    return "Partners";
  return "Other connections";
}
export function Family({ root, close }: { root: Focus; close: () => void }) {
  const { version, inspect } = useDesk();
  const [trail, follow] = useState([root]);
  const node = trail[trail.length - 1];
  const graph = useLoad(() => api("graph", node), [node, version]);
  const connections =
    graph?.nodes.flatMap((n) =>
      n.relations.map((r) => ({ ...r, ref: n.id, year: n.year })),
    ) || [];
  function row(label: string) {
    const data = connections.filter((r) => group(r) === label);
    if (!data.length) return null;
    return (
      <div className="branches">
        <div className="eyebrow">{label}</div>
        <div className="row">
          {data.map((r, i) => (
            <button
              key={i}
              onClick={() => follow([...trail, { id: r.ref, person: r.id }])}
            >
              <span>
                {r.name}
                <small>
                  {r.role.replace("subject is ", "I am ")} · {r.year} · {r.ref}
                </small>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <Pop label="Family tree" close={close}>
      <p className="muted">
        Each branch cites the entry that names the relative. Only confirmed
        identities combine appearances across entries.
      </p>
      <div className="row">
        <button
          disabled={trail.length === 1}
          onClick={() => follow(trail.slice(0, -1))}
        >
          Back
        </button>
        <button disabled={trail.length === 1} onClick={() => follow([root])}>
          Return to start
        </button>
      </div>
      {graph && (
        <div className="pedigree">
          {row("Parents")}
          <div className="focus-name">
            <h2>
              {fullName(
                graph.nodes.find(
                  (n) => n.id === node.id && n.person.id === node.person,
                )?.person || graph.nodes[0].person,
              )}
            </h2>
            <div className="row">
              {graph.nodes.map((n) => (
                <button
                  key={n.id + n.person.id}
                  className="tag"
                  onClick={() => {
                    close();
                    inspect(n.id);
                  }}
                >
                  {n.year} · {n.id} · {n.person.role}
                </button>
              ))}
            </div>
          </div>
          {row("Partners")}
          {row("Children")}
          {row("Other connections")}
          {!connections.length && (
            <p>No directed relationships recorded here.</p>
          )}
        </div>
      )}
    </Pop>
  );
}
