// Buat thumbnail sekali jalan untuk semua video lama yang belum punya thumbnail.
// Jalankan di server/PC yang punya ffmpeg dan bisa menjangkau Supabase:
//   SUPABASE_URL=http://192.168.19.111:8000 SERVICE_KEY=xxxx node backfill-thumbs.mjs
// ffmpeg hanya membaca bagian awal/akhir file (range request), bukan seluruh video.
import { createClient } from "@supabase/supabase-js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const run = promisify(execFile);
const URL_ = process.env.SUPABASE_URL, KEY = process.env.SERVICE_KEY;
if (!URL_ || !KEY) throw new Error("Isi SUPABASE_URL dan SERVICE_KEY");
const sb = createClient(URL_, KEY, { auth: { persistSession: false } });
const media = sb.storage.from("media"), thumbs = sb.storage.from("thumbs");
const isVideo = (n) => /\.(mp4|webm|mov|mkv|m4v)$/i.test(n);

async function walk(prefix = "") {
  const out = [];
  const { data, error } = await media.list(prefix, { limit: 1000 });
  if (error) throw error;
  for (const r of data) {
    const p = prefix ? `${prefix}/${r.name}` : r.name;
    if (r.id === null) out.push(...(await walk(p)));
    else if (isVideo(r.name)) out.push(p);
  }
  return out;
}

// Daftar thumbnail per folder, diambil sekali (lebih andal daripada search per file)
const cache = new Map();
async function thumbSet(dir) {
  if (cache.has(dir)) return cache.get(dir);
  const set = new Set();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await thumbs.list(dir, { limit: 1000, offset });
    if (error || !data?.length) break;
    data.forEach((x) => set.add(x.name));
    if (data.length < 1000) break;
  }
  cache.set(dir, set);
  return set;
}
async function exists(path) {
  const i = path.lastIndexOf("/");
  return (await thumbSet(path.slice(0, i))).has(path.slice(i + 1) + ".jpg");
}

const videos = await walk();
console.log(`${videos.length} video ditemukan`);
let ok = 0, skip = 0, fail = 0;
for (const path of videos) {
  if (await exists(path)) { skip++; console.log(`SKIP  ${path} (sudah ada thumbnail)`); continue; }
  const src = `${URL_}/storage/v1/object/public/media/${path.split("/").map(encodeURIComponent).join("/")}`;
  const tmp = join(tmpdir(), `th_${Date.now()}.jpg`);
  try {
    await run("ffmpeg", ["-y", "-ss", "1", "-i", src, "-frames:v", "1",
      "-vf", "scale='min(480,iw)':-2", "-q:v", "5", tmp]);
    const { error } = await thumbs.upload(`${path}.jpg`, await readFile(tmp),
      { contentType: "image/jpeg", cacheControl: "31536000" });
    if (error) { fail++; console.log(`GAGAL ${path}: ${error.message}`); } else { ok++; console.log(`OK    ${path}`); }
  } catch (e) {
    fail++; console.log(`GAGAL ${path}: ${e.message.split("\n")[0]}`);
  } finally {
    await rm(tmp, { force: true });
  }
}

console.log(`\nSelesai: ${ok} dibuat, ${skip} dilewati, ${fail} gagal dari ${videos.length} video`);
