import { useState, useRef, useEffect } from "react";
import {
  Plus,
  ImagePlus,
  FolderPlus,
  BookOpen,
  ZoomIn,
  ZoomOut,
  RotateCw,
  ScanLine,
  Edit3,
  FileImage,
  ArrowRight,
} from "lucide-react";
import {
  type Body,
  type Book,
  type Scan as Page,
  uid,
  kinds,
} from "./types/model";
import {
  api,
  useDesk,
  Field,
  Pick,
  Empty,
  Pop,
  fileLabel,
  KindIcon,
  useLoad,
  message,
} from "./ui";
import workerURL from "pdfjs-dist/build/pdf.worker.min.mjs?url";

type Region = Body["regions"][number];
type Rect = Region["box"];
export function Viewer({
  page,
  region,
  draw,
}: {
  page: Page;
  region?: Region;
  draw?: (rect: Rect) => void;
}) {
  const [scale, zoom] = useState(1),
    [angle, rotate] = useState(0),
    [contrast, adjust] = useState(1);
  const [broken, fail] = useState(false),
    [drawing, arm] = useState(false),
    [current, preview] = useState<Rect>();
  const start = useRef<[number, number] | null>(null),
    img = useRef<HTMLDivElement>(null),
    pan = useRef<HTMLDivElement>(null);
  const box = current || region?.box;
  function locate() {
    if (!region?.box) return;
    rotate(0);
    zoom(Math.max(1, Math.min(5, 0.85 / region.box.w)));
    const r = region.box;
    requestAnimationFrame(() => {
      if (!pan.current || !img.current) return;
      pan.current.scrollTo({
        left:
          (r.x + r.w / 2) * img.current.clientWidth -
          pan.current.clientWidth / 2,
        top:
          (r.y + r.h / 2) * img.current.clientHeight -
          pan.current.clientHeight / 2,
      });
    });
  }
  useEffect(locate, [region?.id]);
  function xy(e: React.PointerEvent) {
    const rect = img.current!.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    ] as [number, number];
  }
  return (
    <div className="viewer">
      <div className="tools row">
        <button
          title="Zoom out"
          className="icon"
          onClick={() => zoom(Math.max(0.5, scale - 0.25))}
        >
          <ZoomOut />
        </button>
        <button
          className="icon"
          title="Fit width"
          onClick={() => {
            zoom(1);
            rotate(0);
          }}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          className="icon"
          title="Zoom in"
          onClick={() => zoom(Math.min(6, scale + 0.25))}
        >
          <ZoomIn />
        </button>
        <button
          className="icon"
          title="Rotate"
          onClick={() => {
            arm(false);
            rotate((angle + 90) % 360);
          }}
        >
          <RotateCw />
        </button>
        <input
          aria-label="Contrast"
          title="Contrast"
          type="range"
          min=".6"
          max="2.5"
          step=".05"
          value={contrast}
          onChange={(e) => adjust(+e.target.value)}
        />
        {draw && (
          <button
            className={drawing ? "primary" : ""}
            onClick={() => {
              rotate(0);
              arm(!drawing);
            }}
          >
            <ScanLine />
            {drawing ? "Draw a box" : "Select area"}
          </button>
        )}
        {box && <button onClick={locate}>Focus</button>}
        {box && draw && <button onClick={() => draw(undefined)}>Clear</button>}
      </div>
      <div className="pan" ref={pan}>
        {broken ? (
          <p>
            Preview unavailable. Open the original in Books and render the PDF
            if needed.
          </p>
        ) : (
          <div
            ref={img}
            style={{
              width: scale * 100 + "%",
              transform:
                "rotate(" +
                angle +
                "deg) " +
                (angle === 90
                  ? "translateY(-100%)"
                  : angle === 180
                    ? "translate(-100%, -100%)"
                    : angle === 270
                      ? "translateX(-100%)"
                      : ""),
              transformOrigin: "0 0",
              cursor: drawing ? "crosshair" : "auto",
            }}
            onPointerDown={(e) => {
              if (!drawing) return;
              start.current = xy(e);
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!start.current) return;
              const [x, y] = xy(e),
                [a, b] = start.current;
              preview({
                x: Math.min(a, x),
                y: Math.min(b, y),
                w: Math.abs(a - x),
                h: Math.abs(b - y),
              });
            }}
            onPointerCancel={() => {
              start.current = null;
              preview(undefined);
              arm(false);
            }}
            onPointerUp={() => {
              if (
                start.current &&
                current &&
                current.w > 0.001 &&
                current.h > 0.001
              )
                draw?.(current);
              start.current = null;
              preview(undefined);
              arm(false);
            }}
          >
            <img
              draggable={false}
              alt={fileLabel(page)}
              src={"register-media://page/" + page.id}
              onLoad={locate}
              onError={() => fail(true)}
              style={{ filter: "contrast(" + contrast + ")" }}
            />
            {box && (
              <div
                className="region"
                style={{
                  left: box.x * 100 + "%",
                  top: box.y * 100 + "%",
                  width: box.w * 100 + "%",
                  height: box.h * 100 + "%",
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
async function renderPdf(page: Page, tell: (s: string) => void) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = workerURL;
  const bytes = await api("pdf", page.id);
  const doc = await pdf.getDocument({
    data: new Uint8Array(bytes),
    useSystemFonts: true,
  }).promise;
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      tell("Rendering " + i + " of " + doc.numPages);
      const pg = await doc.getPage(i);
      const view = pg.getViewport({ scale: 1 });
      const viewport = pg.getViewport({
        scale: Math.min(4, 3200 / Math.max(view.width, view.height)),
      });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await pg.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) =>
          b ? resolve(b) : reject(Error("Could not render this page")),
        ),
      );
      await api("renderPage", {
        id: page.id,
        page: i,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
      pg.cleanup();
    }
  } finally {
    await doc.destroy();
  }
}
export function BookForm({
  initial,
  done,
}: {
  initial?: Book;
  done: (b?: Book) => void;
}) {
  const [b, set] = useState<Book>(
    initial || {
      id: uid(),
      name: "",
      archive: "",
      parish: "",
      years: "",
      url: "",
      notes: "",
    },
  );
  const f = (name: keyof Book, label: string) => (
    <Field
      label={label}
      value={b[name]}
      set={(v) => set({ ...b, [name]: v })}
    />
  );
  return (
    <Pop
      label={initial ? "Book details" : "New source book"}
      close={() => done()}
    >
      <div className="grid2">
        {f("name", "Book or volume name")}
        {f("archive", "Archive and collection")}
        {f("parish", "Parish and confession")}
        {f("years", "Years")}
        {f("url", "Source URL")}
        {f("notes", "Citation and notes")}
      </div>
      <button
        className="primary"
        disabled={!b.name.trim()}
        onClick={async () => done(await api("setBook", b))}
      >
        Save book
      </button>
    </Pop>
  );
}
function PagePanel({
  p,
  render,
  busy,
}: {
  p: Page;
  render: () => void;
  busy: string;
}) {
  const { version, refresh, create, inspect, toast } = useDesk(),
    [page, change] = useState(p);
  const entries = useLoad(
    () => api("find", { page: p.id, limit: 200 }),
    [p.id, version],
  );
  return (
    <div className="page-panel">
      <div className="row between">
        <h2>{fileLabel(p)}</h2>
        {p.pdfPage === 1 && (
          <button disabled={!!busy} onClick={render}>
            Render PDF
          </button>
        )}
      </div>
      <Viewer page={p} key={version} />
      <div className="grid3">
        <Field
          label="Folio"
          value={page.folio}
          set={(v) => change({ ...page, folio: v })}
        />
        <Field
          label="Order"
          value={String(page.position)}
          set={(v) => change({ ...page, position: Number(v) || 0 })}
        />
        <Pick
          label="Page status"
          value={page.status}
          values={["Open", "Complete", "Damaged", "Skipped"]}
          set={(v) => change({ ...page, status: v as Page["status"] })}
        />
      </div>
      <Field
        label="Notes, missing sections or damage"
        value={page.notes}
        set={(v) => change({ ...page, notes: v })}
      />
      <div className="row between">
        <label className="check">
          <input
            type="checkbox"
            checked={page.assigned}
            onChange={(e) => change({ ...page, assigned: e.target.checked })}
          />{" "}
          Assign this page to the agent
        </label>
        <button
          disabled={!!busy}
          onClick={async () => {
            await api("setPage", page);
            await refresh();
            toast("Page saved");
          }}
        >
          Save page
        </button>
      </div>
      <h3>Entries on this page · {entries?.total || 0}</h3>
      <div className="row">
        {kinds.map((k) => (
          <button key={k} onClick={() => create(k, p)}>
            <Plus />
            {k}
          </button>
        ))}
      </div>
      {entries?.rows.map((r) => (
        <button className="match" key={r.id} onClick={() => inspect(r.id)}>
          <KindIcon kind={r.kind} />
          {r.title} · {r.year} · № {r.number} <ArrowRight />
        </button>
      ))}
    </div>
  );
}
export function Books() {
  const { stats, refresh, toast, find } = useDesk(),
    { books } = stats;
  const [book, pick] = useState(localStorage.getItem("book") || ""),
    [id, select] = useState(localStorage.getItem("page") || "");
  const b = books.find((b) => b.id === book) || books[0];
  const pages = stats.pages.filter((p) => p.book === b?.id);
  const page = pages.find((p) => p.id === id) || pages[0];
  const [dialog, show] = useState<"new" | "edit">(),
    [busy, progress] = useState("");
  function open(book: string, id = "") {
    pick(book);
    select(id);
    localStorage.setItem("book", book);
    localStorage.setItem("page", id);
  }
  async function load(folder: boolean, rerender = false) {
    progress("Importing originals…");
    try {
      const list = rerender
        ? [page]
        : await api("addPages", { book: b.id, folder });
      if (list.length) open(b.id, list[0].id);
      for (const file of list)
        if (file.pdfPage === 1) await renderPdf(file, progress);
    } catch (e) {
      toast(message(e));
    } finally {
      progress("");
      await refresh();
    }
  }
  return (
    <div className="scroll content">
      <div className="pagehead">
        <div>
          <div className="eyebrow">Sources and images</div>
          <h1>Books</h1>
        </div>
        <button className="primary" onClick={() => show("new")}>
          <Plus /> New book
        </button>
      </div>
      {b ? (
        <div className="book-layout">
          <div className="book-side">
            <div className="row">
              <select
                aria-label="Book"
                className="grow"
                value={b.id}
                onChange={(e) => open(e.target.value)}
              >
                {books.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <button
                className="icon"
                title="Edit book"
                onClick={() => show("edit")}
              >
                <Edit3 />
              </button>
            </div>
            <p>
              {[b.parish, b.years, b.archive, b.notes, b.url]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <div className="row">
              <button disabled={!!busy} onClick={() => load(false)}>
                <ImagePlus />
                Files
              </button>
              <button disabled={!!busy} onClick={() => load(true)}>
                <FolderPlus />
                Folder
              </button>
            </div>
            <p className="muted">
              {busy || "JPEG, PNG or PDF · Originals kept locally"}
            </p>
            <div className="row between">
              <small>
                {pages.filter((p) => p.status !== "Open").length} /{" "}
                {pages.length} assessed
              </small>
              <button
                className="ghost"
                onClick={() => find({ source: b.name })}
              >
                Find by label
              </button>
            </div>
            <div className="scroll pages">
              {pages.map((p) => (
                <button
                  className={p.id === page?.id ? "active" : ""}
                  key={p.id}
                  onClick={() => open(b.id, p.id)}
                >
                  <FileImage />
                  <span>
                    {fileLabel(p)}
                    <small>
                      {p.status}
                      {p.assigned ? " · Assigned" : ""}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </div>
          {page ? (
            <PagePanel
              key={page.id}
              p={page}
              render={() => load(false, true)}
              busy={busy}
            />
          ) : (
            <Empty title="Add register pages">
              Select files or import a folder. You can also cite this book
              without an image.
            </Empty>
          )}
        </div>
      ) : (
        <Empty title="Your source books">
          <p>
            Add a parish volume, then import its scans. Each page can support
            several entries.
          </p>
          <button onClick={() => show("new")}>
            <BookOpen /> Add your first book
          </button>
        </Empty>
      )}
      {dialog && (
        <BookForm
          initial={dialog === "edit" ? b : undefined}
          done={async (b) => {
            show(undefined);
            if (b) {
              await refresh();
              open(b.id);
            }
          }}
        />
      )}
    </div>
  );
}
