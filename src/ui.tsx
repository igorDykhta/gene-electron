import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
  type DependencyList,
} from "react";
import { Flower2, HeartHandshake, Baby, X, FileImage } from "lucide-react";
import {
  type Term,
  type Call,
  type Stats,
  type Write,
  type Entry,
  type Kind,
  type Scan,
  type Query,
  fold,
  display,
  loose,
} from "./types/model";
declare global {
  interface Window {
    register: { call: Call; onRefresh: (fn: () => void) => () => void };
  }
}
export const api = window.register.call;
export const fmt = (n = 0) => n.toLocaleString("en-US");
export const message = (error: unknown) =>
  String(error instanceof Error ? error.message : error)
    .replace(/^Error invoking remote method .*?Error: /, "")
    .slice(0, 800);
export interface Workspace {
  stats: Stats;
  terms: Term[];
  version: number;
  refresh: (terms?: boolean) => Promise<void>;
  toast: (v: string) => void;
  inspect: (id: string) => void;
  edit: (data: Write) => void;
  create: (kind: Kind, page?: Scan) => void;
  find: (q: Query) => void;
  manage: (t: Term) => void;
}
export const Context = createContext<Workspace>(null!);
export const useDesk = () => useContext(Context);
export function useLoad<T>(load: () => Promise<T>, deps: DependencyList) {
  const [data, set] = useState<T>();
  const { toast } = useDesk();
  useEffect(() => {
    let gone = false;
    load()
      .then((d) => {
        if (!gone) set(d);
      })
      .catch((e) => {
        if (!gone) toast(message(e));
      });
    return () => {
      gone = true;
    };
  }, deps);
  return data;
}
export function KindIcon({ kind, size = 16 }: { kind: Kind; size?: number }) {
  const Icon = { Birth: Baby, Marriage: HeartHandshake, Death: Flower2 }[kind];
  return (
    <span className={"seal " + kind}>
      <Icon size={size} />
    </span>
  );
}
export function Field({
  label,
  value = "",
  set,
  options,
  placeholder,
  wide = false,
  multi = false,
  readOnly = false,
  autoFocus = false,
}: {
  label: string;
  value?: string;
  set: (s: string) => void;
  options?: string[];
  placeholder?: string;
  wide?: boolean;
  multi?: boolean;
  readOnly?: boolean;
  autoFocus?: boolean;
}) {
  const [focus, activate] = useState(false);
  const selected =
    focus && value && options
      ? options
          .filter(
            (n) => loose(n).startsWith(loose(value)) && fold(n) !== fold(value),
          )
          .slice(0, 8)
      : [];
  return (
    <label className={wide ? "field wide" : "field"}>
      <span>{label}</span>
      {multi ? (
        <textarea
          rows={3}
          readOnly={readOnly}
          placeholder={placeholder}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      ) : (
        <input
          readOnly={readOnly}
          autoFocus={autoFocus}
          onFocus={() => activate(true)}
          onBlur={() => activate(false)}
          placeholder={placeholder}
          value={value}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (selected.length && e.key === "Enter") {
              e.preventDefault();
              set(selected[0]);
              activate(false);
            }
          }}
        />
      )}
      {!!selected.length && (
        <span className="suggest">
          {selected.map((s, i) => (
            <button
              type="button"
              key={i}
              onMouseDown={(e) => {
                e.preventDefault();
                set(s);
                activate(false);
              }}
            >
              {s}
            </button>
          ))}
        </span>
      )}
    </label>
  );
}
export function Pick({
  label,
  value,
  values,
  set,
}: {
  label: string;
  value: string;
  values: (string | [string, string])[];
  set: (v: string) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => set(e.target.value)}>
        {values.map((v, i) =>
          Array.isArray(v) ? (
            <option value={v[0]} key={i}>
              {v[1]}
            </option>
          ) : (
            <option key={i}>{v}</option>
          ),
        )}
      </select>
    </label>
  );
}
export function Pop({
  label,
  children,
  close,
}: {
  label: string;
  children: ReactNode;
  close: () => void;
}) {
  useEffect(() => {
    const fn = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, [close]);
  return (
    <div
      className="veil"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div role="dialog" aria-label={label} className="modal">
        <div className="row between">
          <h2>{label}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <FileImage size={32} />
      <h2>{title}</h2>
      {children}
    </div>
  );
}
export function fileLabel(p: Scan) {
  return (
    p.file +
    (p.pdfPage ? " · p. " + p.pdfPage : "") +
    (p.folio ? " · " + p.folio : "")
  );
}
export function pageOptions(
  books: Stats["books"],
  pages: Scan[],
): [string, string][] {
  return pages.map((p) => [
    p.id,
    (books.find((b) => b.id === p.book)?.name || "") + " / " + fileLabel(p),
  ]);
}
export function writeFrom(e: Entry): Write {
  return {
    id: e.id,
    state: e.state,
    body: e.body,
    revision: e.revision,
    note: "",
  };
}
export function SourceLine({ e }: { e: PickFields }) {
  return (
    <span className="sub">
      {[e.kind, e.year, e.number && "№ " + e.number, display(e.source), e.id]
        .filter(Boolean)
        .join("   ·   ")}
    </span>
  );
}
type PickFields = {
  kind: string;
  year: string;
  number: string;
  source: string;
  id: string;
};
