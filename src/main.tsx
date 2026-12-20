import { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Button } from "@sqlrooms/ui";
import {
  BookOpen,
  Library,
  MapPin,
  NotebookTabs,
  BookA,
  ClipboardCheck,
  Plus,
  Archive,
  ArrowRight,
  PanelLeftClose,
  PanelLeftOpen,
  Server,
  FileDown,
  ShieldCheck,
  RotateCcw,
  DatabaseBackup,
} from "lucide-react";
import {
  type Stats,
  type Term,
  type Write,
  type Kind,
  kinds,
  type Scan,
  type Query,
  blank,
  uid,
} from "./types/model";
import { api, message, Context, fmt, useDesk, KindIcon, Pop } from "./ui";
import { Browser } from "./Browser";
import { Editor } from "./Editor";
import { Books } from "./Books";
import { Dictionary, Atlas } from "./Dictionary";
import "./style.css";

function LibrarySettings({ query }: { query: Query }) {
  const { stats: s, refresh, toast } = useDesk();
  const [busy, wait] = useState(false);
  const [result, setResult] = useState("");
  async function run(fn: () => Promise<string>) {
    wait(true);
    try {
      const out = await fn();
      if (out) setResult(out);
      await refresh();
    } catch (e) {
      toast(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="scroll content">
      <div className="pagehead">
        <div>
          <div className="eyebrow">Data & access</div>
          <h1>Library</h1>
        </div>
      </div>
      <div className="settings">
        <section>
          <ShieldCheck />
          <div>
            <h2>Local database</h2>
            <p className="path">{s.folder}</p>
            <p>
              {s.sourceHash
                ? "Original snapshot preserved · SHA-256"
                : "Started as an empty library"}
            </p>
            <code>{s.sourceHash}</code>
            <p>
              {fmt(s.counts.Birth)} births · {fmt(s.counts.Marriage)} marriages
              · {fmt(s.counts.Death)} deaths
            </p>
          </div>
        </section>
        <section>
          <DatabaseBackup />
          <div>
            <h2>Backup and recovery</h2>
            <p>
              Include all originals, images, drafts and revision history.
              Restore opens a verified copy and retains the previous library.
            </p>
            <div className="row">
              <button
                disabled={busy}
                onClick={() => run(() => api("backup", null))}
              >
                Back up library
              </button>
              <button
                disabled={busy}
                onClick={() => run(() => api("restore", null))}
              >
                <RotateCcw /> Restore backup
              </button>
            </div>
          </div>
        </section>
        <section>
          <FileDown />
          <div>
            <h2>Export</h2>
            <p>
              CSV follows the current register filters. JSON includes the entire
              archive and media. GEDCOM exports confirmed people with names and
              selected life events.
            </p>
            <div className="row">
              {(["CSV", "JSON", "GEDCOM"] as const).map((kind) => (
                <button
                  disabled={busy}
                  key={kind}
                  onClick={() => run(() => api("exportData", { kind, query }))}
                >
                  {kind}
                </button>
              ))}
            </div>
          </div>
        </section>
        <section>
          <Server />
          <div>
            <h2>AI agent · {s.agent ? "Enabled" : "Off"}</h2>
            <p>
              Enable MCP for this session to allow searches and draft
              submissions. Only assigned pages can be read. Your agent may use a
              cloud model.
            </p>
            <p>
              {s.pages.filter((p) => p.assigned).length} pages assigned in Books
            </p>
            <button
              onClick={() =>
                run(async () => {
                  await api("agent", !s.agent);
                  return "";
                })
              }
            >
              {s.agent ? "Disable" : "Enable"} local agent
            </button>
          </div>
        </section>
        {busy && <p>Working…</p>}
        {result && <p className="notice path">Saved in {result}</p>}
      </div>
    </div>
  );
}
const nav = [
  ["Register", NotebookTabs],
  ["Review", ClipboardCheck],
  ["Books", Library],
  ["Dictionaries", BookA],
  ["Map", MapPin],
  ["Library", Archive],
] as const;
type Section = (typeof nav)[number][0];
function App() {
  const [stats, setStats] = useState<Stats>(),
    [terms, setTerms] = useState<Term[]>([]),
    [version, tick] = useState(0);
  const [error, toast] = useState(""),
    [section, setSection] = useState<Section>("Register"),
    [adding, add] = useState(false),
    [compact, collapse] = useState(false);
  const [entry, select] = useState(""),
    [work, setWork] = useState<Write>(),
    [query, filter] = useState<Query>({}),
    [term, setTerm] = useState<Term>();
  const [review, reviewMode] = useState<"Agent" | "Checks" | "Unsaved">(
    "Agent",
  );
  const timer = useRef(0);
  async function refresh(loadTerms = false) {
    const [s, t] = await Promise.all([
      api("stats", null),
      loadTerms ? api("terms", null) : undefined,
    ]);
    setStats(s);
    if (t) setTerms(t);
    tick((x) => x + 1);
  }
  useEffect(() => {
    const fail = (e: PromiseRejectionEvent) => {
      toast(message(e.reason));
      e.preventDefault();
    };
    window.addEventListener("unhandledrejection", fail);
    const off = window.register.onRefresh(() => void refresh());
    refresh(true).catch((e) => toast(message(e)));
    return () => {
      off();
      window.removeEventListener("unhandledrejection", fail);
    };
  }, []);
  useEffect(() => {
    clearTimeout(timer.current);
    if (error) timer.current = window.setTimeout(() => toast(""), 7500);
  }, [error]);
  function find(q: Query) {
    setWork(undefined);
    filter(q);
    select("");
    setSection("Register");
  }
  function inspect(id: string) {
    setWork(undefined);
    select(id);
    if (section !== "Register") {
      filter({});
      setSection("Register");
    }
  }
  async function edit(w: Write) {
    const pending = await api("draft", w.id);
    if (pending && pending.revision === w.revision) {
      toast("Resumed your local draft");
      setWork(pending);
    } else setWork(w);
  }
  function create(kind: Kind, page?: Scan) {
    const w = blank(kind);
    if (page) {
      w.body.source = stats?.books.find((b) => b.id === page.book)?.name || "";
      w.body.regions = [{ page: page.id, id: uid(), label: "" }];
    }
    setWork(w);
    add(false);
  }
  if (!stats)
    return <div className="empty">{error || "Opening your register…"}</div>;
  const count =
    (stats.counts.Birth || 0) +
    (stats.counts.Marriage || 0) +
    (stats.counts.Death || 0);
  const reviewQuery: Query =
    review === "Agent"
      ? { state: "Draft", order: "Recent" }
      : { flagged: true };
  const manage = (t: Term) => {
    setTerm(t);
    setSection("Dictionaries");
  };
  return (
    <Context.Provider
      value={{
        stats,
        terms,
        version,
        refresh,
        toast,
        inspect,
        edit,
        create,
        find,
        manage,
      }}
    >
      {work ? (
        <Editor
          key={work.id}
          initial={work}
          close={async (id, next) => {
            setWork(next);
            await refresh(!!id);
            if (id && !next) {
              setSection("Register");
              select(id);
              filter({ order: "Recent" });
            }
          }}
        />
      ) : (
        <div className={"shell" + (compact ? " compact" : "")}>
          <aside>
            <div className="brand">
              <BookOpen size={26} />
              <strong>Register</strong>
            </div>
            <Button
              aria-label="New entry"
              className="primary new"
              onClick={() => add(true)}
            >
              <Plus />
              <span>New entry</span>
            </Button>
            <nav>
              {nav.map(([name, Icon]) => (
                <button
                  key={name}
                  title={name}
                  aria-label={name}
                  className={name === section ? "active" : ""}
                  onClick={() => {
                    if (name === "Register") {
                      if (section === "Register") find({});
                      else select("");
                    }
                    if (name === "Dictionaries") setTerm(undefined);
                    setSection(name);
                    if (name === "Review") select("");
                  }}
                >
                  <Icon />
                  <span>{name}</span>
                  {name === "Review" && !!stats.counts.Draft && (
                    <i>{stats.counts.Draft}</i>
                  )}
                </button>
              ))}
            </nav>
            {!compact && (
              <div className="side-count">
                <div className="eyebrow">Collection</div>
                {kinds.map((k) => (
                  <button key={k} onClick={() => find({ kind: k })}>
                    <KindIcon kind={k} />
                    {k === "Birth"
                      ? "Births"
                      : k === "Death"
                        ? "Deaths"
                        : "Marriages"}
                    <small>{fmt(stats.counts[k])}</small>
                  </button>
                ))}
              </div>
            )}
            <div className="side-foot">
              {!compact && (
                <div>
                  <b>{fmt(count)} entries</b>
                  <p>{stats.years}</p>
                  <small>
                    <em className="led" />{" "}
                    {stats.agent ? "Agent enabled" : "Local library"}
                  </small>
                </div>
              )}
              <button
                className="icon"
                title="Toggle sidebar"
                onClick={() => collapse(!compact)}
              >
                {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
              </button>
            </div>
          </aside>
          <main>
            {(section === "Register" || section === "Review") && (
              <>
                {section === "Review" && (
                  <div className="bar">
                    <h2>Review</h2>
                    {(["Agent", "Checks", "Unsaved"] as const).map((v, i) => (
                      <button
                        key={v}
                        className={review === v ? "active" : "ghost"}
                        onClick={() => {
                          reviewMode(v);
                          select("");
                        }}
                      >
                        {["AI drafts", "Check details", "Local drafts"][i]} ·{" "}
                        {fmt(
                          [
                            stats.counts.Draft,
                            stats.flagged,
                            stats.scratch.length,
                          ][i],
                        )}
                      </button>
                    ))}
                  </div>
                )}
                {section === "Review" && review === "Unsaved" ? (
                  <div className="scroll content">
                    <h2>Unfinished edits</h2>
                    {stats.scratch.length === 0 && <p>No unfinished edits.</p>}
                    {stats.scratch.map((w) => (
                      <div className="row paper between" key={w.id}>
                        <span>{w.title}</span>
                        <div className="row">
                          <button
                            onClick={async () => {
                              const draft = await api("draft", w.id);
                              if (draft) setWork(draft);
                            }}
                          >
                            Resume <ArrowRight />
                          </button>
                          <button
                            onClick={async () => {
                              if (
                                confirm("Discard these unfinished changes?")
                              ) {
                                await api("dropDraft", w.id);
                                await refresh();
                              }
                            }}
                          >
                            Discard
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <Browser
                    key={section + review}
                    id={entry}
                    select={select}
                    query={section === "Review" ? reviewQuery : query}
                    filter={filter}
                    review={section === "Review"}
                  />
                )}
              </>
            )}
            {section === "Books" && <Books />}
            {section === "Dictionaries" && <Dictionary initial={term} />}
            {section === "Map" && <Atlas />}
            {section === "Library" && <LibrarySettings query={query} />}
          </main>
        </div>
      )}
      {adding && (
        <Pop close={() => add(false)} label="New register entry">
          <div className="choices">
            {kinds.map((k) => (
              <button key={k} onClick={() => create(k)}>
                <KindIcon kind={k} size={22} />
                {k}
                <ArrowRight />
              </button>
            ))}
          </div>
        </Pop>
      )}
      {error && (
        <button className="toast" role="alert" onClick={() => toast("")}>
          {error}
        </button>
      )}
    </Context.Provider>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
