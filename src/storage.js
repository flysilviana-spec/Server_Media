import * as tus from "tus-js-client";
import { supabase } from "./supabase";

export const BUCKET = "media";
const PLACEHOLDER = ".emptyFolderPlaceholder";
export const TRASH = ".trash"; // folder tersembunyi di root tiap akun (clean() tidak mengizinkan nama berawalan titik)
export const THUMB_BUCKET = "thumbs";
const bucket = () => supabase.storage.from(BUCKET);
const tbucket = () => supabase.storage.from(THUMB_BUCKET);

export const join = (...p) => p.filter(Boolean).join("/");
export const isVideo = (n) => /\.(mp4|webm|mov|mkv|m4v)$/i.test(n);
export const isImage = (n) => /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i.test(n);
export const isAudio = (n) => /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(n);
export const isPdf = (n) => /\.pdf$/i.test(n);
export const extOf = (n) => (n.includes(".") ? n.split(".").pop().slice(0, 5).toUpperCase() : "FILE");
// Jenis file untuk pratinjau: image | video | audio | pdf | other
export const kindOf = (n) =>
  isImage(n) ? "image" : isVideo(n) ? "video" : isAudio(n) ? "audio" : isPdf(n) ? "pdf" : "other";

// Nama aman untuk key storage: tanpa aksen/spasi/simbol aneh
export const clean = (n) =>
  n
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "_")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120);

export const fmtSize = (b) => {
  if (b == null) return "";
  if (b < 1024) return `${b} B`;
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(0)} KB`;
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`;
  return `${(b / 1024 ** 3).toFixed(2)} GB`;
};

export function uniqueName(name, taken) {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  while (taken.has(`${base}_${n}${ext}`)) n++;
  return `${base}_${n}${ext}`;
}

export async function rawList(prefix) {
  const { data, error } = await bucket().list(prefix, {
    limit: 1000,
    sortBy: { column: "name", order: "asc" },
  });
  if (error) throw error;
  return data;
}

export const thumbPath = (p) => `${p}.jpg`;
export const thumbUrl = (p) => tbucket().getPublicUrl(thumbPath(p)).data.publicUrl;
const hasThumbKind = (n) => isImage(n) || isVideo(n);

export async function listDir(prefix) {
  const [all, tr] = await Promise.all([
    rawList(prefix),
    tbucket().list(prefix, { limit: 1000 }).then((r) => r.data || [], () => []),
  ]);
  const th = new Set(tr.map((r) => r.name));
  const rows = all.filter((r) => r.name !== PLACEHOLDER && r.name !== TRASH);
  return {
    folders: rows.filter((r) => r.id === null).map((r) => r.name),
    files: rows
      .filter((r) => r.id !== null)
      .map((r) => ({ name: r.name, size: r.metadata?.size, thumb: th.has(`${r.name}.jpg`) })),
  };
}

const THUMB_MAX = 480;

export function makeThumb(src, kind, cors) {
  let el;
  const p = new Promise((resolve, reject) => {
    el = document.createElement(kind === "video" ? "video" : "img");
    if (cors) el.crossOrigin = "anonymous";
    const done = () => {
      try {
        const w = el.videoWidth || el.naturalWidth, h = el.videoHeight || el.naturalHeight;
        if (!w || !h) throw new Error("ukuran kosong");
        const k = Math.min(1, THUMB_MAX / Math.max(w, h));
        const c = document.createElement("canvas");
        c.width = Math.round(w * k);
        c.height = Math.round(h * k);
        const x = c.getContext("2d");
        x.fillStyle = "#fff";
        x.fillRect(0, 0, c.width, c.height);
        x.drawImage(el, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("blob"))), "image/jpeg", 0.72);
      } catch (e) {
        reject(e);
      }
    };
    el.onerror = () => reject(new Error("gagal memuat"));
    if (kind === "video") {
      el.muted = true;
      el.playsInline = true;
      el.preload = "metadata";
      el.onloadeddata = done;
      el.src = `${src}#t=0.001`;
    } else {
      el.onload = done;
      el.src = src;
    }
  });
  p.cancel = () => {
    if (!el) return;
    el.removeAttribute("src");
    el.load?.();
  };
  return p;
}

export async function saveThumb(path, blob) {
  let last;
  for (let i = 0; i < 2; i++) {
    try {
      const { error } = await tbucket().upload(thumbPath(path), blob, {
        contentType: "image/jpeg",
        cacheControl: "31536000",
      });
      if (!error || /exist|duplicate/i.test(error.message || "")) return null;
      last = error;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error("saveThumb gagal:", thumbPath(path), last);
  return new Error(`${last?.statusCode || last?.status || ""} ${last?.message || last}`.trim());
}

export async function testThumbBucket(root) {
  const path = `${root}/_uji.jpg`;
  await tbucket().remove([path]);
  const { error } = await tbucket().upload(path, new Blob([new Uint8Array([255, 216, 255, 217])], { type: "image/jpeg" }), {
    contentType: "image/jpeg",
  });
  if (error) return `${error.statusCode || ""} ${error.message}`.trim();
  await tbucket().remove([path]);
  return "";
}

let thumbErr = "";
export const popThumbErr = () => {
  const e = thumbErr;
  thumbErr = "";
  return e;
};

async function thumbFromFile(path, file, name) {
  if (!hasThumbKind(name)) return;
  const u = URL.createObjectURL(file);
  try {
    const blob = await makeThumb(u, isVideo(name) ? "video" : "image", false);
    const e = await saveThumb(path, blob);
    if (e) thumbErr = e.message;
  } catch {
  } finally {
    URL.revokeObjectURL(u);
  }
}

export const fileUrl = (path) => bucket().getPublicUrl(path).data.publicUrl;

export async function downloadFile(path, name) {
  const { data, error } = await bucket().createSignedUrl(path, 300, { download: name });
  if (error) throw error;
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

const ZIP_FROM = 5;

export async function downloadMany(paths, zipName) {
  if (paths.length <= ZIP_FROM) {
    for (const p of paths) await downloadFile(p, p.split("/").pop());
    return;
  }
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const p of paths) {
    const { data, error } = await bucket().download(p);
    if (error) throw error;
    zip.file(p.split("/").pop(), data, { compression: "STORE" });
  }
  const url = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${zipName}.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// File di atas ambang ini memakai upload resumable (TUS): dipecah per 6 MB,
// otomatis mengulang potongan yang gagal, dan bisa dilanjutkan kalau terputus.
// Upload biasa sekali kirim sering gagal untuk file besar (timeout / koneksi putus).
const RESUMABLE_FROM = 6 * 1024 * 1024;
const CHUNK = 6 * 1024 * 1024; // Supabase mewajibkan tepat 6 MB

export const cancelError = () => Object.assign(new Error("Dibatalkan"), { name: "UploadCancelled" });

async function accessToken() {
  const { data } = await supabase.auth.getSession(); // otomatis refresh bila hampir habis
  return data.session?.access_token;
}

function uploadResumable(path, file, onProgress, ctl) {
  return new Promise((resolve, reject) => {
    const up = new tus.Upload(file, {
      endpoint: `${import.meta.env.VITE_STORAGE_URL || `${import.meta.env.VITE_SUPABASE_URL}/storage/v1`}/upload/resumable`,
      headers: { apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, "x-upsert": "false" },
      metadata: {
        bucketName: BUCKET,
        objectName: path,
        contentType: file.type || "application/octet-stream",
        cacheControl: "3600",
      },
      chunkSize: CHUNK,
      // POST pembuka dikirim kosong; data baru dikirim lewat PATCH per potongan.
      // Lebih aman untuk proxy/Kong yang memutus koneksi pada POST berbadan besar.
      uploadDataDuringCreation: false,
      removeFingerprintOnSuccess: true,
      retryDelays: [0, 2000, 5000, 10000, 20000, 30000, 60000, 60000],
      onShouldRetry: (err) => {
        const c = err.originalResponse?.getStatus();
        return !c || c >= 500 || [408, 409, 423, 429].includes(c);
      },
      // token selalu dibaca ulang supaya upload panjang (>1 jam) tidak kedaluwarsa
      onBeforeRequest: async (req) => {
        const t = await accessToken();
        if (t) req.setHeader("Authorization", `Bearer ${t}`);
      },
      onProgress: (sent, total) => onProgress?.(Math.round((sent / total) * 100)),
      onError: (err) => {
        const res = err.originalResponse;
        const detail = res ? ` (HTTP ${res.getStatus()}${res.getBody() ? `: ${res.getBody()}` : ""})` : "";
        reject(new Error(`${err.message.split("\n")[0]}${detail}`));
      },
      onSuccess: () => resolve(),
    });
    // Pembatalan: hentikan transfer dan hapus potongan yang sudah terkirim di server
    if (ctl) {
      ctl.abort = () => {
        up.abort(true).catch(() => {}).finally(() => reject(cancelError()));
      };
    }
    // lanjutkan upload sebelumnya untuk file yang sama bila ada
    up.findPreviousUploads().then((prev) => {
      if (ctl?.cancelled) return reject(cancelError());
      if (prev.length) up.resumeFromPreviousUpload(prev[0]);
      up.start();
    });
  });
}

export async function upload(prefix, file, taken, onProgress, ctl) {
  const name = uniqueName(clean(file.name) || "file", taken);
  const path = join(prefix, name);
  if (file.size > RESUMABLE_FROM) {
    await uploadResumable(path, file, onProgress, ctl);
  } else {
    const { error } = await bucket().upload(path, file, {
      contentType: file.type || "application/octet-stream",
    });
    if (error) throw error;
    onProgress?.(100);
  }
  await thumbFromFile(path, file, name);
  taken.add(name);
}

export async function createFolder(prefix, name) {
  const { error } = await bucket().upload(
    join(prefix, name, PLACEHOLDER),
    new Blob([""], { type: "text/plain" }),
    { contentType: "text/plain" }
  );
  if (error) throw error;
}

async function collectAll(prefix) {
  const out = [];
  for (const r of await rawList(prefix)) {
    if (r.id === null) out.push(...(await collectAll(join(prefix, r.name))));
    else out.push(join(prefix, r.name));
  }
  return out;
}

async function rm(b, paths) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await b.remove(paths.slice(i, i + 100));
    if (error) throw error;
  }
}

export async function removePaths(paths) {
  await rm(bucket(), paths);
  await rm(tbucket(), paths.filter(hasThumbKind).map(thumbPath)).catch(() => {});
}

export async function removeFolder(prefix) {
  await removePaths(await collectAll(prefix));
}

export async function listUsers(selfId) {
  const { data, error } = await supabase.from("profiles").select("id, username").neq("id", selfId).order("username");
  if (error) throw error;
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function sizeOf(path) {
  const i = path.lastIndexOf("/");
  const name = path.slice(i + 1);
  const r = (await rawList(i < 0 ? "" : path.slice(0, i))).find((x) => x.name === name);
  return r?.metadata?.size;
}

async function copyFile(from, to) {
  const { error } = await bucket().copy(from, to);
  if (!error) return null;
  const src = await sizeOf(from).catch(() => null);
  for (let i = 0; i < 12; i++) {
    if (src != null && (await sizeOf(to).catch(() => null)) === src) return null;
    await sleep(5000);
  }
  return error;
}

export async function transfer(paths, dest, mode) {
  const taken = new Set((await rawList(dest)).map((r) => r.name));
  let ok = 0, fail = 0, same = 0, lastErr = "";
  for (const from of paths) {
    const name = from.split("/").pop();
    if (mode === "move" && from === join(dest, name)) { same++; continue; }
    const newName = uniqueName(name, taken);
    taken.add(newName);
    const to = join(dest, newName);
    // Pindah = salin lalu hapus asal. Hanya butuh policy insert/select/delete,
    // jadi tidak bergantung pada endpoint /object/move yang butuh policy update.
    let error = await copyFile(from, to);
    if (!error && mode === "move") {
      try { await removePaths([from]); } catch (e) { error = e; }
    }
    if (error) { fail++; lastErr = error.message; } else ok++;
  }
  return { ok, fail, same, lastErr };
}

// Ganti nama = salin ke nama baru lalu hapus yang lama (sama seperti Pindahkan,
// jadi tidak butuh endpoint /object/move).
export async function renameFile(dir, oldName, newName) {
  const from = join(dir, oldName);
  const to = join(dir, newName);
  let error = await copyFile(from, to);
  if (error) throw error;
  await removePaths([from]);
}

// "Folder" hanyalah awalan nama file, jadi semua isinya disalin ke awalan baru.
// Kalau ada yang gagal, salinan yang sudah terbuat dibersihkan dan folder lama tetap utuh.
export async function renameFolder(dir, oldName, newName) {
  const from = join(dir, oldName);
  const to = join(dir, newName);
  const all = await collectAll(from);
  const done = [];
  for (const p of all) {
    const dest = to + p.slice(from.length);
    const error = await copyFile(p, dest);
    if (error) {
      await removePaths(done).catch(() => {});
      throw error;
    }
    done.push(dest);
  }
  await removePaths(all);
}

// ---------------------------------------------------------------------------
// TEMPAT SAMPAH
// File yang "dihapus" dipindah ke  <root>/.trash/<waktu-hapus>/<path-asal>.
// Waktu hapus (ms) jadi nama folder batch, path asal dipertahankan untuk Pulihkan.
// Thumbnail ikut dipindah ke path yang sama di bucket "thumbs".
// ---------------------------------------------------------------------------

async function moveFile(from, to) {
  const { error } = await bucket().move(from, to); // instan, tapi butuh policy update
  if (!error) return null;
  // cadangan: salin lalu hapus asal (tidak butuh policy update)
  const e2 = await copyFile(from, to);
  if (e2) return e2;
  try { await rm(bucket(), [from]); } catch (e) { return e; }
  return null;
}

// Thumbnail tidak kritis: kegagalan diabaikan (nanti dibuat ulang bila perlu)
async function moveThumb(from, to) {
  if (!hasThumbKind(from)) return;
  const a = thumbPath(from), b = thumbPath(to);
  const { error } = await tbucket().move(a, b);
  if (!error) return;
  const c = await tbucket().copy(a, b);
  if (!c.error) await tbucket().remove([a]).catch(() => {});
}

export async function moveToTrash(root, paths) {
  const id = String(Date.now());
  const prefix = `${root}/`;
  let ok = 0, fail = 0, lastErr = "";
  for (const from of paths) {
    // placeholder folder kosong tidak berguna di sampah: hapus langsung
    if (from.endsWith(`/${PLACEHOLDER}`)) { await rm(bucket(), [from]).catch(() => {}); continue; }
    if (!from.startsWith(prefix)) { fail++; lastErr = "path tidak valid"; continue; }
    const to = join(root, TRASH, id, from.slice(prefix.length));
    const err = await moveFile(from, to);
    if (err) { fail++; lastErr = err.message || String(err); continue; }
    ok++;
    await moveThumb(from, to);
  }
  return { ok, fail, lastErr };
}

export async function moveFolderToTrash(root, prefix) {
  return moveToTrash(root, await collectAll(prefix));
}

async function collectMeta(prefix) {
  const out = [];
  for (const r of await rawList(prefix)) {
    if (r.id === null) out.push(...(await collectMeta(join(prefix, r.name))));
    else out.push({ path: join(prefix, r.name), name: r.name, size: r.metadata?.size });
  }
  return out;
}

export async function listTrash(root) {
  const base = join(root, TRASH);
  const all = await collectMeta(base);
  return all
    .filter((f) => f.name !== PLACEHOLDER)
    .map((f) => {
      const rest = f.path.slice(base.length + 1); // "<id>/<path-asal>"
      const i = rest.indexOf("/");
      const rel = rest.slice(i + 1);
      const j = rel.lastIndexOf("/");
      return { path: f.path, name: f.name, size: f.size, rel, dir: j < 0 ? "" : rel.slice(0, j), deletedAt: Number(rest.slice(0, i)) || 0 };
    })
    .sort((a, b) => b.deletedAt - a.deletedAt || a.name.localeCompare(b.name));
}

export async function restoreFromTrash(root, items) {
  const takenByDir = new Map();
  let ok = 0, fail = 0, lastErr = "";
  for (const it of items) {
    const dir = it.dir ? join(root, it.dir) : root;
    if (!takenByDir.has(dir)) takenByDir.set(dir, new Set((await rawList(dir)).map((r) => r.name)));
    const taken = takenByDir.get(dir);
    const name = uniqueName(it.name, taken); // kalau namanya sudah dipakai: tambah _2, _3, ...
    taken.add(name);
    const to = join(dir, name);
    const err = await moveFile(it.path, to);
    if (err) { fail++; lastErr = err.message || String(err); continue; }
    ok++;
    await moveThumb(it.path, to);
  }
  return { ok, fail, lastErr };
}

export async function deleteForever(paths) {
  await removePaths(paths);
}

export async function emptyTrash(root) {
  const all = await collectMeta(join(root, TRASH));
  await removePaths(all.map((f) => f.path));
  return all.length;
}
