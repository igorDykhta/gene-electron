import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import {
  Plus,
  Search,
  Pencil,
  ArrowRight,
  ArrowUpRight,
  Save,
} from "lucide-react";
import {
  type Term,
  type Summary,
  dictionaries,
  newTerm,
  display,
  loose,
  fold,
} from "./types/model";
import {
  api,
  useDesk,
  Field,
  Pick,
  Pop,
  KindIcon,
  useLoad,
  fmt,
  Empty,
} from "./ui";

const translit: Record<string, string> = {
  а: "a",
  б: "b",
  в: "w",
  г: "g",
  д: "d",
  е: "e",
  ё: "jo",
  ж: "z",
  з: "z",
  и: "i",
  і: "i",
  й: "j",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "ch",
  ц: "c",
  ч: "cz",
  ш: "sz",
  щ: "szcz",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "ju",
  я: "ja",
};
const polish = (s: string) =>
  loose(s).replace(/[а-яёі]/gu, (c) => translit[c] ?? c);
function point(raw: string): [number, number] | undefined {
  const v = raw.split(",");
  if (
    v.length !== 2 ||
    v.some((n) => !n.trim() || !isFinite(Number(n))) ||
    Math.abs(+v[0]) > 90 ||
    Math.abs(+v[1]) > 180
  )
    return;
  return [+v[0], +v[1]];
}
type Marker = { coordinates: string; label: string; n: number; id: string };
function Plot({
  marks,
  pick,
  mark,
  online = false,
}: {
  marks: Marker[];
  pick?: (key: string) => void;
  mark?: (coords: string) => void;
  online?: boolean;
}) {
  const target = useRef<HTMLDivElement>(null);
  const click = useRef(pick);
  click.current = pick;
  const plot = useRef(mark);
  plot.current = mark;
  useEffect(() => {
    const map = L.map(target.current!, {
      attributionControl: online,
      preferCanvas: true,
      zoomSnap: 0.5,
    });
    if (online)
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap contributors",
      }).addTo(map);
    const bounds = L.latLngBounds([]);
    for (const m of marks) {
      const p = point(m.coordinates);
      if (!p) continue;
      bounds.extend(p);
      const circle = L.circleMarker(p, {
        radius: m.n ? 4 + Math.min(17, Math.sqrt(m.n) * 1.5) : 3.5,
        color: m.n ? "#126757" : "#7d8d88",
        weight: 1.3,
        fillOpacity: m.n ? 0.66 : 0.28,
      }).addTo(map);
      const text = document.createElement("span");
      text.textContent =
        display(m.label) + (m.n ? " · " + m.n + " mentions" : "");
      circle.bindTooltip(text);
      if (pick) circle.on("click", () => click.current?.(m.id));
    }
    if (bounds.isValid())
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 13 });
    else map.fitWorld();
    if (mark)
      map.on("click", (e) =>
        plot.current?.(
          e.latlng.lat.toFixed(6) + ", " + e.latlng.lng.toFixed(6),
        ),
      );
    const size = new ResizeObserver(() => map.invalidateSize());
    size.observe(target.current!);
    return () => {
      size.disconnect();
      map.remove();
    };
  }, [marks, online]);
  return <div className="plot" ref={target} />;
}
function Locator({
  current,
  onPick,
}: {
  current: Term;
  onPick: (c: string) => void;
}) {
  const { terms } = useDesk();
  const marks = useMemo(
    () =>
      point(current.coordinates)
        ? [
            {
              coordinates: current.coordinates,
              label: current.name,
              n: 4,
              id: current.id,
            },
          ]
        : terms
            .filter(
              (t) => t.kind === "Place" && !t.archived && point(t.coordinates),
            )
            .map((t) => ({
              coordinates: t.coordinates,
              id: t.id,
              label: t.name,
              n: 0,
            })),
    [current.coordinates, terms],
  );
  const [online, toggle] = useState(false);
  return (
    <>
      <Plot marks={marks} mark={onPick} online={online} />
      <label className="check">
        <input
          type="checkbox"
          checked={online}
          onChange={(e) => toggle(e.target.checked)}
        />{" "}
        Show online OpenStreetMap tiles
      </label>
      <small>
        Click to set latitude and longitude. Online tiles request the visible
        area from OpenStreetMap.
      </small>
    </>
  );
}
export function Dictionary({ initial }: { initial?: Term }) {
  const { terms, refresh, toast, find, inspect } = useDesk();
  const [kind, mode] = useState<Term["kind"]>(initial?.kind || "Name"),
    [q, search] = useState(""),
    [limit, more] = useState(90);
  const [archived, showArchived] = useState(false),
    [unmapped, missing] = useState(false);
  const [row, edit] = useState<Term | undefined>(initial),
    [confirm, preview] = useState<Summary[]>();
  const visible = terms.filter(
    (t) =>
      t.kind === kind &&
      t.archived === archived &&
      (!unmapped || kind !== "Place" || !point(t.coordinates)),
  );
  const filtered = visible
    .filter((t) =>
      [t.name, t.canonical].some(
        (v) => loose(v).includes(loose(q)) || polish(v).includes(polish(q)),
      ),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  const t = row || filtered[0];
  const old = terms.find((x) => x.id === t?.id);
  const group = visible.filter(
    (x) => fold(x.canonical) === fold(t?.canonical || ""),
  );
  const alike = t?.name
    ? visible
        .filter(
          (x) =>
            x.canonical !== t.canonical &&
            polish(x.name).startsWith(polish(t.name).slice(0, 4)),
        )
        .slice(0, 16)
    : [];
  const apply = async () => {
    const saved = await api("setTerm", {
      ...t,
      canonical: t.canonical.trim() || t.name,
    });
    await refresh(true);
    toast("Dictionary saved");
    preview(undefined);
    edit(saved.archived !== archived ? undefined : saved);
  };
  const patch = (o: Partial<Term>) => edit({ ...t, ...o });
  return (
    <div className="directory">
      <div className="results">
        <div className="result-top">
          <h2>Dictionaries</h2>
          <div className="segments">
            {dictionaries.map((k, i) => (
              <button
                className={k === kind ? "picked" : ""}
                key={k}
                onClick={() => {
                  mode(k);
                  edit(undefined);
                  search("");
                  more(90);
                }}
              >
                {["Names", "Surnames", "Places"][i]}
              </button>
            ))}
          </div>
          <div className="searchbox">
            <Search />
            <input
              placeholder={"Find a " + kind.toLowerCase()}
              value={q}
              onChange={(e) => {
                search(e.target.value);
                edit(undefined);
                more(90);
              }}
            />
          </div>
          <div className="row between">
            <small>{fmt(filtered.length)} spellings</small>
            <button
              onClick={() => {
                edit(newTerm(kind));
                showArchived(false);
              }}
            >
              <Plus /> New
            </button>
          </div>
          <div className="row">
            <label className="check">
              <input
                type="checkbox"
                checked={archived}
                onChange={(e) => {
                  showArchived(e.target.checked);
                  edit(undefined);
                }}
              />{" "}
              Archived
            </label>
            {kind === "Place" && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={unmapped}
                  onChange={(e) => {
                    missing(e.target.checked);
                    edit(undefined);
                  }}
                />{" "}
                No coordinates
              </label>
            )}
          </div>
        </div>
        <div className="scroll">
          {filtered.slice(0, limit).map((x) => (
            <button
              className={"word " + (t?.id === x.id ? "selected" : "")}
              key={x.id}
              onClick={() => edit(x)}
            >
              <span>{x.name}</span>
              <small>
                {x.canonical !== x.name ? "→ " + x.canonical : x.sex || ""}
              </small>
            </button>
          ))}
          {filtered.length > limit && (
            <button className="full" onClick={() => more(limit + 100)}>
              Show more
            </button>
          )}
        </div>
      </div>
      <div className="scroll detail">
        {t ? (
          <div className="reading">
            <div className="eyebrow">
              {kind} · {old ? "Spelling details" : "New spelling"}
            </div>
            <h1>{display(t.name) || "New " + kind.toLowerCase()}</h1>
            <div className="grid2">
              <Field
                label="Spelling"
                value={t.name}
                set={(name) => patch({ name })}
              />
              <Field
                label="Canonical group"
                value={t.canonical}
                placeholder={t.name}
                options={[...new Set(visible.map((x) => x.canonical))]}
                set={(canonical) => patch({ canonical })}
              />
            </div>
            {kind === "Name" && (
              <Pick
                label="Sex hint"
                value={t.sex}
                values={[
                  ["", "Unspecified"],
                  ["m", "Male"],
                  ["f", "Female"],
                  ["u", "Unknown"],
                ]}
                set={(sex) => patch({ sex })}
              />
            )}
            {kind === "Place" && (
              <>
                <Field
                  label="Coordinates"
                  placeholder="Latitude, longitude"
                  value={t.coordinates}
                  set={(coordinates) => patch({ coordinates })}
                />
                <Locator
                  current={t}
                  onPick={(coordinates) => patch({ coordinates })}
                />
              </>
            )}
            <Field
              multi
              label={
                kind === "Place"
                  ? "Historical names, dates, jurisdiction, precision and source"
                  : "Notes"
              }
              value={t.notes}
              set={(notes) => patch({ notes })}
            />
            <div className="row">
              <button
                disabled={!t.name.trim()}
                className="primary"
                onClick={async () =>
                  old ? preview(await api("impact", old.id)) : await apply()
                }
              >
                <Save /> {old ? "Review changes" : "Save"}
              </button>
              {old && (
                <>
                  <button onClick={() => edit(old)}>Revert edits</button>
                  <button
                    onClick={async () => {
                      patch({ archived: !old.archived });
                      preview(await api("impact", old.id));
                    }}
                  >
                    {old.archived ? "Restore" : "Archive"}
                  </button>
                  <button
                    onClick={() =>
                      find(
                        t.kind === "Place"
                          ? { place: t.name }
                          : t.kind === "Name"
                            ? { given: t.name }
                            : { surname: t.name },
                      )
                    }
                  >
                    Find records <ArrowRight />
                  </button>
                </>
              )}
            </div>
            <h3>Variants · {group.length}</h3>
            <div className="row">
              {group.map((x) => (
                <button key={x.id} onClick={() => edit(x)}>
                  {x.name}
                </button>
              ))}
            </div>
            {!!alike.length && (
              <>
                <h3>Suggested groups</h3>
                <small>Choose a spelling to preview its group.</small>
                <div className="row">
                  {alike.map((x) => (
                    <button
                      key={x.id}
                      onClick={() => patch({ canonical: x.canonical })}
                    >
                      {x.name} → {x.canonical}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <Empty title="No spelling found" />
        )}
      </div>
      {confirm && (
        <Pop label="Review dictionary change" close={() => preview(undefined)}>
          <p>
            {old?.name} → {t.name} ·{" "}
            {t.archived ? "Archive" : t.canonical || t.name}
          </p>
          <p>
            {confirm.length} entries use this spelling. Original text stays
            unchanged.
          </p>
          <button className="primary" onClick={apply}>
            Apply change
          </button>
          {confirm.map((x) => (
            <button key={x.id} className="match" onClick={() => inspect(x.id)}>
              <KindIcon kind={x.kind} />
              {x.year} · {x.title}
              <ArrowUpRight />
            </button>
          ))}
        </Pop>
      )}
    </div>
  );
}
export function Atlas() {
  const { terms, version, find, manage } = useDesk();
  const [surname, set] = useState(""),
    [name, query] = useState(""),
    [selected, pick] = useState(""),
    [online, toggle] = useState(false);
  const counts = useLoad(() => api("geography", surname), [version, surname]);
  const list = useMemo(() => {
    const by = new Map<string, Term>();
    for (const t of terms)
      if (
        t.kind === "Place" &&
        !t.archived &&
        point(t.coordinates) &&
        !by.has(fold(t.canonical))
      )
        by.set(fold(t.canonical), t);
    return [...by.entries()]
      .map(([id, t]) => {
        const v = counts?.find((x) => x.place === id);
        return {
          id,
          label: t.canonical,
          coordinates: t.coordinates,
          n: v?.n || 0,
          t,
          names: v?.surnames || [],
        };
      })
      .filter((m) => (!surname || m.n) && loose(m.label).includes(loose(name)))
      .sort((a, b) => b.n - a.n);
  }, [counts, terms, name, surname]);
  const current = list.find((x) => x.id === selected) || list[0];
  return (
    <div className="scroll content atlas">
      <div className="pagehead">
        <div>
          <div className="eyebrow">Gazetteer</div>
          <h1>Localities</h1>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={online}
            onChange={(e) => toggle(e.target.checked)}
          />{" "}
          Online OpenStreetMap tiles
        </label>
      </div>
      <div className="grid2">
        <Field
          label="Surname group"
          placeholder="All surnames"
          options={terms.filter((x) => x.kind === "Surname").map((x) => x.name)}
          value={surname}
          set={set}
        />
        <Field
          label="Locality"
          placeholder="All locations"
          value={name}
          set={query}
        />
      </div>
      <p className="muted">
        {list.length} mapped groups · Counts include personal localities and
        birth or death locations for children, parents and the deceased. Online
        tiles share the visible area.
      </p>
      <div className="map-layout">
        <Plot marks={list} pick={pick} online={online} />
        <div className="scroll">
          {list.map((m) => (
            <button
              className={"word " + (m === current ? "selected" : "")}
              key={m.id}
              onClick={() => pick(m.id)}
            >
              <span>{display(m.label)}</span>
              <small>{m.n}</small>
            </button>
          ))}
        </div>
      </div>
      {current && (
        <>
          <div className="row">
            <h2>{display(current.label)}</h2>
            <small>{current.coordinates}</small>
            <button onClick={() => manage(current.t)}>
              <Pencil />
              Edit
            </button>
            <button onClick={() => find({ place: current.label, surname })}>
              Find records
            </button>
          </div>
          <div className="row">
            {current.names.map(([s, n]) => (
              <button key={s} className="tag" onClick={() => set(s)}>
                {display(s)} · {n}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
