import { useCallback, useEffect, useState } from "react";
import * as st from "./storage";
import Modal from "./Modal";
import Icon from "./Icons";

const fmtDate = (t) =>
  t ? new Date(t).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }) : "";

// Thumbnail ikut dipindah ke sampah; kalau tidak ada, tampil ikon (tidak membuat ulang di sini)
function TrashThumb({ item }) {
  const kind = st.kindOf(item.name);
  const [bad, setBad] = useState(false);
  if ((kind === "image" || kind === "video") && !bad) {
    return <img className="thumb" src={st.thumbUrl(item.path)} alt={item.name} loading="lazy" decoding="async" onError={() => setBad(true)} />;
  }
  return (
    <div className="thumb generic">
      <Icon name={kind === "video" ? "play" : "file"} size={36} />
      {kind !== "video" && <span className="ext">{st.extOf(item.name)}</span>}
    </div>
  );
}

export default function Trash({ root, onClose, onChanged }) {
  const [items, setItems] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [confirm, setConfirm] = useState(null);

  const load = useCallback(async () => {
    try {
      setItems(await st.listTrash(root));
    } catch (e) {
      setToast({ type: "error", text: e.message });
      setItems([]);
    }
  }, [root]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !confirm && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, confirm]);

  async function act(fn) {
    setBusy(true);
    try { await fn(); } catch (e) { setToast({ type: "error", text: e.message || String(e) }); }
    setBusy(false);
    setSelected(new Set());
    await load();
    onChanged?.();
  }

  const pick = (list) => (list || items.filter((i) => selected.has(i.path)));

  const restore = (list) =>
    act(async () => {
      const r = await st.restoreFromTrash(root, pick(list));
      if (r.fail) setToast({ type: "error", text: `${r.fail} file gagal dipulihkan: ${r.lastErr}` });
      else setToast({ type: "ok", text: `${r.ok} file dipulihkan.` });
    });

  const askForever = (list) => {
    const paths = pick(list).map((i) => i.path);
    setConfirm({
      title: `Hapus permanen ${paths.length} file?`,
      text: "File dihapus selamanya dan tidak bisa dikembalikan.",
      ok: () => act(async () => {
        await st.deleteForever(paths);
        setToast({ type: "ok", text: `${paths.length} file dihapus permanen.` });
      }),
    });
  };

  const askEmpty = () =>
    setConfirm({
      title: "Kosongkan tempat sampah?",
      text: `Semua ${items.length} file di sini dihapus selamanya dan tidak bisa dikembalikan.`,
      ok: () => act(async () => {
        const n = await st.emptyTrash(root);
        setToast({ type: "ok", text: `${n} file dihapus permanen.` });
      }),
    });

  const toggle = (path) =>
    setSelected((s) => {
      const n = new Set(s);
      n.has(path) ? n.delete(path) : n.add(path);
      return n;
    });

  return (
    <div className="trash-page" role="dialog" aria-label="Tempat sampah">
      <header className="bar">
        <button className="ghost" onClick={onClose}>← Kembali</button>
        <strong className="brand">Tempat sampah</strong>
      </header>

      <main className="main">
        <div className="toolbar">
          <h2 className="trash-title"><Icon name="trash" size={22} /> Tempat sampah</h2>
          <div className="tools">
            <button className="danger" onClick={askEmpty} disabled={busy || !items?.length}>
              Kosongkan sampah
            </button>
          </div>
        </div>
        <p className="muted trash-note">
          File yang dihapus disimpan di sini. Pulihkan untuk mengembalikannya ke folder asal.
        </p>

        {selected.size > 0 && (
          <div className="selbar" role="region" aria-label="Aksi file terpilih">
            <strong>{selected.size} dipilih</strong>
            <button className="link" onClick={() => setSelected(new Set(items.map((i) => i.path)))}>Pilih semua</button>
            <span className="grow" />
            <button onClick={() => restore()} disabled={busy}><Icon name="restore" /> Pulihkan</button>
            <button className="danger" onClick={() => askForever()} disabled={busy}><Icon name="trash" /> Hapus permanen</button>
            <button className="icon" aria-label="Batal pilih" onClick={() => setSelected(new Set())}><Icon name="x" /></button>
          </div>
        )}

        {items === null && <p className="muted pad">Memuat...</p>}

        {items?.length === 0 && (
          <div className="empty">
            <p><strong>Tempat sampah kosong.</strong></p>
            <p className="muted">File yang kamu hapus akan muncul di sini.</p>
          </div>
        )}

        {items?.length > 0 && (
          <div className="files">
            {items.map((f) => {
              const isSel = selected.has(f.path);
              return (
                <div key={f.path} className={`file${isSel ? " sel" : ""}`}>
                  <div className="thumb-wrap" style={{ cursor: "default" }}>
                    <TrashThumb item={f} />
                    <input type="checkbox" className="check" checked={isSel}
                      onChange={() => toggle(f.path)} aria-label={`Pilih ${f.name}`} />
                  </div>
                  <div className="meta">
                    <span className="name" title={f.name}>{f.name}</span>
                    <span className="muted size">{st.fmtSize(f.size)} · {fmtDate(f.deletedAt)}</span>
                    <span className="muted trash-where" title={f.dir || "Semua file"}>
                      Dari: {f.dir || "Semua file"}
                    </span>
                    <div className="actions">
                      <button className="icon" title="Pulihkan" aria-label={`Pulihkan ${f.name}`}
                        disabled={busy} onClick={() => restore([f])}>
                        <Icon name="restore" size={16} />
                      </button>
                      <button className="icon danger" title="Hapus permanen" aria-label={`Hapus permanen ${f.name}`}
                        disabled={busy} onClick={() => askForever([f])}>
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {toast && <div className={`toast ${toast.type}`} role="status">{toast.text}</div>}

      {confirm && (
        <Modal
          title={confirm.title}
          onClose={() => setConfirm(null)}
          footer={
            <>
              <button onClick={() => setConfirm(null)}>Batal</button>
              <button className="primary danger-fill" onClick={() => { const ok = confirm.ok; setConfirm(null); ok(); }}>
                Hapus permanen
              </button>
            </>
          }
        >
          <p className="muted">{confirm.text}</p>
        </Modal>
      )}
    </div>
  );
}
