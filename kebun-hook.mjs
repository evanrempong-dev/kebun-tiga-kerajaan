// kebun-hook.mjs — Modul Kebun Tiga Kerajaan untuk bot The Dynasty (yang lama).
// Dipasang ke bot Dynasty yang SUDAH jalan (satu proses, satu nomor, tanpa
// pairing baru). Cara pasang: jalankan pasang-kebun.cjs — ia menyisipkan
//   import { handleKebunMessage } from './kebun-hook.mjs';
//   if (await handleKebunMessage(sock, msg)) return;
// ke dalam handler pesan Bot PC, TEPAT SEBELUM handleGameMessage dipanggil.
//
// Perintah Kebun (chat pribadi saja; grup Dynasty tidak disentuh):
//   sambung <kode>            — hubungkan akun (kode dari dalam game)
//   kebun                     — menu Kebun
//   kebun profil | saldo | tas | kebun | tanam <nama> | siram | panen
//   kebun tambang | pakan | ambil | empang | upeti | mancing | tarik
//   kebun kultivasi | klaim | online | peringkat | acara | cuaca
//   kebun transfer            — cek status transfer progres Dynasty -> Kebun
//   kebun transfer klaim      — klaim transfer Dynasty dari WA (v15)
//   kebun tower               — rekor Tower Langit; tower naik = ekspedisi (v15)
//   tarik                     — (saat sesi mancing aktif) tarik kail
//
// ATURAN KEAMANAN: modul ini tidak pernah menulis node profiles, dan
// tidak pernah menulis save secara utuh. Satu-satunya pengecualian (v12):
// eksekutor langsung menulis CABANG save tertentu (coins/bag/seeds/stats/
// xp/level/tourW/warung115/g100.bank/g100.p35) untuk 8 aksi beraturan
// sederhana saat pemain offline — selalu PUT per cabang dari save segar.
// Selebihnya menulis hanya ke waLinks, waInbox, waActions (+ hapus
// waLinkCodes), claims35 (penjaga klaim harian) & tournament (cermin skor).

const BASE = 'https://kebun-3-kerajaan-default-rtdb.asia-southeast1.firebasedatabase.app';

function url(path) {
  const clean = String(path || '').replace(/^\/+|\/+$/g, '');
  return `${BASE}/${clean}.json`;
}
async function req(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url(path), opts);
  if (!res.ok) throw new Error(`RTDB ${method} ${path} gagal (${res.status})`);
  const teks = await res.text();
  if (!teks) return null;
  try { return JSON.parse(teks); } catch (_) { return teks; }
}
const get = (p) => req('GET', p);
const put = (p, d) => req('PUT', p, d);
const post = (p, d) => req('POST', p, d);
const del = (p) => req('DELETE', p);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ===== v11: PENGAWAS AKSI (hasil dikabarin proaktif, tahan restart) =====
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const FILE_WATCH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kebun-wa-watch.json');
let SOCK_WA = null;
const WATCH = new Map(); // `${playerId}/${key}` -> {playerId, key, jid, label, status, ts}
function simpanWatch() {
  try { fs.writeFileSync(FILE_WATCH, JSON.stringify([...WATCH.values()])); } catch (_) {}
}
function muatWatch() {
  try {
    const arr = JSON.parse(fs.readFileSync(FILE_WATCH, 'utf8'));
    for (const w of arr || []) if (w && w.playerId && w.key) WATCH.set(`${w.playerId}/${w.key}`, w);
  } catch (_) {}
}
muatWatch();
async function kabariAksi(w, entri) {
  const hasil = entri.result || (entri.status === 'done' ? 'Berhasil! ✅' : 'Gagal dilakukan. ❌');
  const teks = entri.status === 'done' ? `✅ *${w.label}* selesai: ${hasil}` : `❌ *${w.label}* gagal: ${hasil}`;
  if (SOCK_WA && w.jid) { try { await SOCK_WA.sendMessage(w.jid, { text: teks }); } catch (_) {} }
  await del(`waActions/${w.playerId}/${w.key}`).catch(() => {});
  WATCH.delete(`${w.playerId}/${w.key}`);
  simpanWatch();
}
let pengawasJalan = false;
function mulaiPengawas() {
  if (pengawasJalan) return;
  pengawasJalan = true;
  setInterval(async () => {
    try {
      // adopsi antrean pemain terhubung yang belum diawasi (termasuk sisa lama)
      const links = await get('waLinks').catch(() => null);
      if (links) {
        for (const [nomorWa, link] of Object.entries(links)) {
          if (!link || !link.playerId) continue;
          const semua = await get(`waActions/${link.playerId}`).catch(() => null);
          if (!semua) continue;
          for (const [key, entri] of Object.entries(semua)) {
            const idw = `${link.playerId}/${key}`;
            if (!WATCH.has(idw) && entri && entri.ts && Date.now() - entri.ts < 24 * 3600000) {
              WATCH.set(idw, { playerId: link.playerId, key, jid: `${nomorWa}@s.whatsapp.net`, label: entri.type || 'Aksi', status: entri.status || 'pending', ts: entri.ts });
              simpanWatch();
            }
          }
        }
      }
      // periksa yang diawasi
      for (const w of [...WATCH.values()]) {
        if (Date.now() - w.ts > 24 * 3600000) { WATCH.delete(`${w.playerId}/${w.key}`); simpanWatch(); continue; }
        let entri = await get(`waActions/${w.playerId}/${w.key}`).catch(() => null);
        if (!entri) { WATCH.delete(`${w.playerId}/${w.key}`); simpanWatch(); continue; }
        // v12: entri pending beraturan sederhana dieksekusi langsung bila pemain offline
        if (entri.status === 'pending' && WA12_INSTAN[entri.type]) {
          await wa12CobaEksekusi(w.playerId, w.key).catch(() => false);
          entri = await get(`waActions/${w.playerId}/${w.key}`).catch(() => entri);
        }
        if (entri && (entri.status === 'done' || entri.status === 'fail')) await kabariAksi(w, entri);
      }
    } catch (_) {}
  }, 25000);
}
const acak = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const fmt = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('id-ID') : '-';
};
const ambil = (obj, keys, def) => {
  if (!obj || typeof obj !== 'object') return def;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return def;
};

const sesiMancing = new Map();
const cooldownKultivasi = new Map();

const IKAN = [
  { nama: 'Ikan Mas', min: 0.3, max: 2.5, hargaKg: 60 },
  { nama: 'Lele', min: 0.2, max: 1.8, hargaKg: 45 },
  { nama: 'Nila', min: 0.2, max: 1.5, hargaKg: 50 },
  { nama: 'Mujair', min: 0.2, max: 1.2, hargaKg: 40 },
  { nama: 'Patin', min: 0.5, max: 4.0, hargaKg: 70 },
  { nama: 'Gurame', min: 0.4, max: 3.0, hargaKg: 90 },
  { nama: 'Gabus', min: 0.3, max: 2.0, hargaKg: 80 },
  { nama: 'Bawal', min: 0.3, max: 1.6, hargaKg: 55 },
  { nama: 'Koi Cantik', min: 0.2, max: 1.0, hargaKg: 150 },
  { nama: 'Arwana Muda', min: 0.5, max: 2.2, hargaKg: 400 },
];

const MENU = `🌾 *KEBUN TIGA KERAJAAN* 🌾
_main dari WA, progres sama dengan versi web — total 160 perintah!_

Ketik *kebun menu <halaman>*:
📱 *akun* — sambung, profil, saldo, tas, rumah, dll.
🌱 *tani* — tanam, siram, panen, empang, ternak, dll.
🛒 *pasar* — jual, beli, trade, pasar pemain, bank, dll.
⚔️ *aksi* — dungeon, tower, perang, ekspedisi, dll.
👥 *sosial* — kado, surat, lamar, serikat, dll.
🎲 *mini* — dadu, slot, kuis, hoki, dll.
📖 *semua* — daftar lengkap 160 perintah

Atau langsung ketik perintahnya, contoh: *kebun profil*`;

const MENU_HAL = {
akun: `📱 *MENU AKUN*
• *sambung <kode>* / *kebun sambung <kode>* — hubungkan akun
• *kebun putus* — putuskan sambungan
• *kebun profil* • *kebun profilku* • *kebun lihat <pemain>*
• *kebun saldo* • *kebun energi* • *kebun level* • *kebun qi*
• *kebun gelar* • *kebun faksi* • *kebun statistik* • *kebun rekor*
• *kebun tas* • *kebun benih* • *kebun barang*
• *kebun rumah* • *kebun lokasi* • *kebun peta*
• *kebun transfer* • *kebun transfer klaim*
• *kebun absen* • *kebun hadiah* • *kebun simpanan*
• *kebun versi* • *kebun tentang* • *kebun ping* • *kebun waktu*`,
tani: `🌱 *MENU TANI & DUNIA*
• *kebun* — status ladang • *kebun tanam <nama>* • *kebun siram* • *kebun panen*
• *kebun tambang* • *kebun pakan* • *kebun empang* • *kebun ambil*
• *kebun ternak* • *kebun bisnis* • *kebun gudang* • *kebun upeti*
• *kebun mancing* • *tarik* • *kebun auto* • *kebun auto beli*
• *kebun cuaca* • *kebun musim* • *kebun acara* • *kebun npc*
• *kebun teleport <tujuan>* • *kebun pulang*`,
pasar: `🛒 *MENU PASAR & UANG*
• *kebun jual <nama> [jml]* • *kebun jual semua* • *kebun beli <nama> [jml]*
• *kebun bank* • *kebun bank nabung <jml>* • *kebun bank tarik <jml>*
• *kebun investasi* • *kebun investasi beli <jml>* • *kebun investasi jual <jml>*
• *kebun warung* • *kebun warung buka* • *kebun warung tutup*
• *kebun trade* • *kebun trade buat* • *kebun trade terima* • *kebun trade tolak*
• *kebun pasar* • *kebun pasar beli <barang>*
• *kebun kos* • *kebun kos ambil* • *kebun harian*
• *kebun harga* — panduan harga jual`,
aksi: `⚔️ *MENU AKSI*
• *kebun dungeon* • *kebun tower* • *kebun tower naik*
• *kebun perang benteng* • *kebun perang duel*
• *kebun ganti kostum <nama>* • *kebun ganti topi <nama>*
• *kebun ekspedisi* • *kebun ekspedisi dungeon* • *kebun ekspedisi kapal* • *kebun ekspedisi ambil*
• *kebun denah <1/2/3>* • *kebun antrian* • *kebun batal <id>* • *kebun riwayat*
• *kebun craft <resep> [jml]* • *kebun resep* • *kebun masak <resep> [jml]*
• *kebun pil [jml]* • *kebun kultivasi*
• *kebun misi* • *kebun misi klaim* • *kebun misi harian* • *kebun misi harian klaim*
• *kebun kontes* • *kebun kontes <tanaman>* • *kebun kasus* • *kebun kasus <nama>*
• *kebun pencapaian* • *kebun klaim*`,
sosial: `👥 *MENU SOSIAL*
• *kebun serikat* • *kebun anggota* • *kebun keluarga*
• *kebun kado <pemain> <barang> [jml]* • *kebun surat <pemain> <pesan>*
• *kebun lamar <nama>* • *kebun cerai*
• *kebun online* • *kebun warga* • *kebun teman*
• *kebun peringkat* • *kebun top koin* • *kebun top level* • *kebun top tower*
• *kebun cari <pemain>* • *kebun pamer* • *kebun undang* • *kebun grup*
• *kebun saran <teks>* • *kebun lapor <teks>*`,
mini: `🎲 *MENU MINI & SERU*
• *kebun dadu* — lempar dadu (hadiah harian)
• *kebun koin <kepala/ekor>* — tebak lemparan koin
• *kebun tebak <1-10>* — tebak angka
• *kebun bgt <batu/gunting/kertas>* — lawan bot
• *kebun slot* — mesin slot emoji
• *kebun roda* — roda keberuntungan harian
• *kebun hoki* — ramalan hoki hari ini
• *kebun kuis* — kuis Tiga Kerajaan • *kebun jawab <jawaban>*
• *kebun tantangan* — tantangan harian berhadiah
• *kebun kata* — kata mutiara pendekar
• *kebun doa* • *kebun pantun* • *kebun fakta* • *kebun motivasi*
• *kebun hitung <soal>* • *kebun acak <a-b>* • *kebun pilih <a>/<b>* • *kebun nama*
• *kebun jamrame* • *kebun kalender*`,
semua: `📖 *SEMUA PERINTAH (160)*
Lihat per halaman: *kebun menu akun/tani/pasar/aksi/sosial/mini*
Bantuan per topik: *kebun bantuan sambung/tanam/jual/bank/misi/perang/mancing/trade/kos/tower*`
};

const BANTUAN_TOPIK = {
  sambung: '📱 *SAMBUNG*\n1) Buka game → menu Sambung WhatsApp → dapat kode 6 karakter (berlaku 10 menit).\n2) Kirim ke bot: *sambung <kode>* atau *kebun sambung <kode>*.\n3) Putuskan: *kebun putus*. Nomor pindah akun akan diumumkan bot.',
  tanam: '🌱 *TANAM*\n*kebun tanam <nama benih>* menanam di petak kosong. Siram: *kebun siram*. Panen: *kebun panen*. Status: *kebun*.',
  jual: '🛒 *JUAL*\n*kebun jual <nama> [jumlah]* jual dari tas. *kebun jual semua* jual semua hasil tani & ikan. Harga mengikuti game.',
  bank: '🏦 *BANK*\n*kebun bank* cek saldo. *kebun bank nabung <jml>* & *kebun bank tarik <jml>*. Saat kamu offline >3 menit, bot mengeksekusi langsung; selain itu antre ke game.',
  misi: '📜 *MISI*\n*kebun misi* misi cerita. *kebun misi klaim* klaim hadiahnya. *kebun misi harian* & *kebun misi harian klaim* buat misi harian.',
  perang: '⚔️ *PERANG*\n*kebun perang benteng* serang benteng serikat lawan. *kebun perang duel* duel pemain. Jadwal & aturan mengikuti web.',
  mancing: '🎣 *MANCING*\n*kebun mancing* lempar kail, balas *tarik* pas ikan menggigit. Ikan ASLI game masuk tas. *kebun auto beli* = Auto Fishing permanen 750 koin (syarat misi nelayan).',
  trade: '🤝 *TRADE*\n*kebun trade* lihat tawaran masuk & petunjuk buat/terima/tolak — semua lewat escrow aman game.',
  kos: '🏠 *KOS*\n*kebun kos* info kos. *kebun kos ambil* ambil sewa (harus sudah punya Rumah Kos; bangunnya dari game).',
  tower: '🗼 *TOWER LANGIT*\nDi game: Balai Desa → Gerbang Dungeon → Tower Langit (99 lantai). Dari WA: *kebun tower* rekor, *kebun tower naik* ekspedisi otomatis.'
};

async function akunSaya(nomor) {
  const link = await get(`waLinks/${nomor}`);
  if (!link || !link.playerId) return null;
  return link;
}
async function bacaProfil(playerId) {
  const [profil, save] = await Promise.all([
    get(`profiles/${playerId}`).catch(() => null),
    get(`saves/${playerId}`).catch(() => null),
  ]);
  return { profil: profil || {}, save: save || {} };
}
async function setorInbox(playerId, entri) {
  await post(`waInbox/${playerId}`, Object.assign({ src: 'wa', ts: Date.now() }, entri));
}

// ===== v12: EKSEKUTOR LANGSUNG (aksi instan saat pemain offline) =====
// Delapan type beraturan sederhana dieksekusi bot LANGSUNG ke save —
// hanya bila pemain TIDAK sedang main (profiles.lastSeen > 3 menit);
// bila online, antrean dibiarkan untuk game (persis seperti sebelumnya).
// Semua rumus/tabel di bawah DISALIN PERSIS dari file game PATCH 160
// (blok PATCH 157: wa157Jual/wa157JualSemua/wa157Beli/wa157KlaimHarian/
// wa157Bank/wa157Warung + priceOf/sellMult/bankAccrue/p35 di file game).
// Tulis save HANYA per cabang yang berubah (PUT per cabang) — tidak
// pernah PUT seluruh save. Struktur save tak sesuai dugaan = batalkan
// & kembalikan entri ke pending untuk game.
const WA12_INSTAN = { bank_nabung: 1, bank_tarik: 1, jual: 1, jual_semua: 1, beli: 1, klaim_harian: 1, warung_buka: 1, warung_tutup: 1 };
const WA12_ANCHOR = 1767225600000; // GAME_ANCHOR game: 2026-01-01T00:00:00Z
function wa12GameDayNum() { return Math.floor(((Date.now() - WA12_ANCHOR) * 4) / 86400000); } // gameElapsed=(now-ANCHOR)*4
function wa12SeasonNow() { var s = Math.floor(wa12GameDayNum() / 14) % 4; if (s < 0) s += 4; return ['Semi', 'Panas', 'Gugur', 'Dingin'][s]; }
function wa12Fmt(n) { try { return Number(n || 0).toLocaleString('id-ID'); } catch (e) { return String(Math.floor(n || 0)); } }
const WA12_CROPS = {"lobak": {"name": "Lobak", "icon": "🥕", "buy": 10, "sell": 28, "season": "Semi"}, "padi": {"name": "Padi", "icon": "🌾", "buy": 15, "sell": 46, "season": "Panas"}, "jahe": {"name": "Jahe", "icon": "🫚", "buy": 22, "sell": 72, "season": "Panas"}, "teh": {"name": "Daun Teh", "icon": "🍃", "buy": 30, "sell": 98, "season": "Semi"}, "semangka": {"name": "Semangka", "icon": "🍉", "buy": 45, "sell": 155, "season": "Panas"}, "labu": {"name": "Labu", "icon": "🎃", "buy": 38, "sell": 122, "season": "Gugur"}, "terong": {"name": "Terong", "icon": "🍆", "buy": 32, "sell": 104, "season": "Panas"}, "apel": {"name": "Apel (Pohon)", "icon": "🍎", "buy": 60, "sell": 95, "season": "Gugur"}, "persik": {"name": "Persik (Pohon)", "icon": "🍑", "buy": 55, "sell": 88, "season": "Panas", "onlySeason25": true}, "pir": {"name": "Pir (Pohon)", "icon": "🍐", "buy": 55, "sell": 86, "season": "Semi", "onlySeason25": true}, "teratai": {"name": "Teratai", "icon": "🪷", "buy": 40, "sell": 90, "season": "Panas"}};
const WA12_GOODS = {"susu": {"name": "Susu Segar", "icon": "🥛", "price": 15}, "telur": {"name": "Telur Ayam", "icon": "🥚", "price": 10}, "madu": {"name": "Madu Hutan", "icon": "🍯", "price": 25}, "umpan": {"name": "Umpan Siap Pakai", "icon": "🪱", "price": 12}, "serat": {"name": "Serat Rami", "icon": "🧵", "price": 20}};
const WA12_FISH = [{"name": "Ikan Mas Kecil", "sell": 15}, {"name": "Lele Sungai", "sell": 24}, {"name": "Ikan Gurame", "sell": 55}, {"name": "Ikan Pike Yangtze", "sell": 140}, {"name": "Koi Emas Kekaisaran", "sell": 320}];
const WA12_FOODS = {"m_supsayur": {"name": "Sup Sayur", "icon": "🍲", "sell": 20}, "m_ikanbakar": {"name": "Ikan Bakar", "icon": "🐟", "sell": 26}, "m_supikan": {"name": "Sup Ikan Asam", "icon": "🍜", "sell": 30}, "m_tehherbal": {"name": "Teh Herbal", "icon": "🍵", "sell": 22}, "m_buburlabu": {"name": "Bubur Labu", "icon": "🥣", "sell": 38}, "m_buburgandum": {"name": "Bubur Gandum", "icon": "🥣", "sell": 26}, "m_tumisjamur": {"name": "Tumis Jamur", "icon": "🍄", "sell": 34}, "m_supjamur": {"name": "Sup Jamur", "icon": "🍄", "sell": 28}, "m_satesayur": {"name": "Sate Sayur", "icon": "🍢", "sell": 26}, "m_susumadu": {"name": "Susu Madu", "icon": "🥛", "sell": 30}, "m_jusbuah": {"name": "Jus Buah", "icon": "🧃", "sell": 22}, "m_saladkebun": {"name": "Salad Kebun", "icon": "🥗", "sell": 20}, "m_terongbakar": {"name": "Terong Bakar", "icon": "🍆", "sell": 28}, "m_telurceplok": {"name": "Telur Ceplok Salad", "icon": "🍳", "sell": 18}, "keju": {"name": "Keju Kambing", "icon": "🧀", "sell": 120}, "m_kariikan": {"name": "Kari Ikan Sungai", "icon": "🍛", "sell": 34}, "m_rotigandum": {"name": "Roti Gandum", "icon": "🍞", "sell": 30}, "m_rotimadu": {"name": "Roti Madu", "icon": "🍯", "sell": 32}, "m_saladberi": {"name": "Salad Beri Liar", "icon": "🥗", "sell": 24}, "m_sirupberi": {"name": "Sirup Beri", "icon": "🍶", "sell": 26}, "m_supkrim": {"name": "Sup Krim Padi", "icon": "🥣", "sell": 32}, "m_tehmawar": {"name": "Teh Bunga Mawar", "icon": "🌹", "sell": 24}, "m_tehjahesusu": {"name": "Teh Jahe Susu", "icon": "🍵", "sell": 24}, "m_tehtimi": {"name": "Teh Timi Pelindung", "icon": "🍵", "sell": 26}, "m_terongjahe": {"name": "Terong Panggang Jahe", "icon": "🍆", "sell": 30}, "m_ikangoreng": {"name": "Ikan Goreng Tepung", "icon": "🐟", "sell": 32}, "m_labukeju": {"name": "Labu Panggang Keju", "icon": "🎃", "sell": 40}, "m_jahebakar": {"name": "Jahe Bakar Madu", "icon": "🫚", "sell": 28}, "m_labutumbuk": {"name": "Labu Tumbuk Susu", "icon": "🥔", "sell": 30}, "m_pailabu": {"name": "Pai Labu Kekaisaran", "icon": "🥧", "sell": 48}, "m_pizza": {"name": "Roti Pizza Sayur", "icon": "🍕", "sell": 38}, "m_kuetelur": {"name": "Kue Telur Susu", "icon": "🍰", "sell": 30}, "m_rotiikan": {"name": "Roti Isi Ikan", "icon": "🥖", "sell": 32}, "m_rotilapis": {"name": "Roti Lapis Sayur", "icon": "🥪", "sell": 36}, "m_rotihitam": {"name": "Roti Hitam Jahe", "icon": "🍞", "sell": 36}, "m_pangsit": {"name": "Pangsit Goreng Sayur", "icon": "🥟", "sell": 30}, "m_smoothie": {"name": "Smoothie Beri Susu", "icon": "🥤", "sell": 28}, "m_supkrimikan": {"name": "Sup Krim Ikan", "icon": "🍲", "sell": 36}, "m_takoyaki": {"name": "Bola Ikan Bakar", "icon": "🍡", "sell": 38}, "kuepanen": {"name": "Kue Panen", "icon": "🥮", "sell": 45}, "tangyuan": {"name": "Tangyuan Lentera", "icon": "🍡", "sell": 36}, "pilqi": {"name": "Pil Qi", "icon": "💊", "sell": 60}, "pilkuat": {"name": "Pil Kekuatan", "icon": "🔴", "sell": 80}, "pilangin": {"name": "Pil Langkah Angin", "icon": "🌀", "sell": 70}, "pilpersik": {"name": "Pil Persik Abadi", "icon": "🍑", "sell": 300}, "mentega": {"name": "Mentega", "icon": "🧈", "sell": 42}, "ramuanMerah": {"name": "Ramuan Merah", "icon": "🧪", "sell": 55}, "pilexp": {"name": "Pil Pengalaman", "icon": "💠", "sell": 120}, "arakBeras": {"name": "Arak Beras Hangat", "icon": "🍶", "sell": 42}, "kacangRebus": {"name": "Kacang Rebus Jahe", "icon": "🥜", "sell": 13}, "supArak": {"name": "Sup Ayam Arak", "icon": "🍲", "sell": 44}, "tehsusu": {"name": "Teh Susu Kambing", "icon": "🧋", "sell": 95}, "arakpersik": {"name": "Arak Persik", "icon": "🍶", "sell": 400}, "pakanFerm78": {"name": "Pakan Fermentasi", "icon": "🫙", "sell": 45}, "pilreso98": {"name": "Pil Resonansi", "icon": "🔆", "sell": 150}};
const WA12_KNOWN = ["kayu", "batu", "mantou", "bijih", "emas", "susu", "telur", "madu", "jamur", "herba", "bunga", "beri", "umpan", "umpanPro", "pakanPro", "persik", "tepung", "arang", "serat", "kainsutra", "ikanbulan", "belutlentera", "fosil", "kristal", "permatam", "papan", "meja", "bangku", "daging", "pagarBambu", "lesung", "buket", "pilqi", "pilpersik", "beras"];
const WA12_PRICE_BASE = { kayu: 18, batu: 8, bijih: 45, emas: 160, fosil: 60, kristal: 120, permatam: 300, susu: 8, telur: 6, daging: 40, madu: 15, jamur: 12, herba: 10, bunga: 8, beri: 12, papan: 20, meja: 44, bangku: 42, pagarBambu: 58, lesung: 30, buket: 50, tepung: 130, arang: 90, serat: 14, kainsutra: 150, ikanbulan: 180, belutlentera: 95, persik: 250 };
const WA12_NAMES = { kayu: '🪵 Kayu', batu: '🪨 Batu', mantou: '🥟 Mantou Zhuge Liang', bijih: '⛏️ Bijih Besi', emas: '🌟 Emas Puncak', susu: '🥛 Susu Segar', telur: '🥚 Telur Ayam', madu: '🍯 Madu Hutan', jamur: '🍄 Jamur Liar', herba: '🌿 Herba Liar', bunga: '🌸 Bunga Liar', beri: '🫐 Beri Liar', umpan: '🪱 Umpan', persik: '🍑 Persik Abadi', tepung: '🌾 Tepung Gandum', arang: '⬛ Arang Bakau', serat: '🧵 Serat Rami', kainsutra: '👘 Kain Sutra', ikanbulan: '🌙 Ikan Bulan Perak', belutlentera: '🏮 Belut Lentera', fosil: '🦴 Fosil Kuno', kristal: '🔮 Kristal', permatam: '💎 Permata Monster', papan: '🟫 Papan Kayu', meja: '🪑 Meja Kayu Kecil', bangku: '🛋️ Bangku Bambu', daging: '🍖 Daging Babi', pagarBambu: '🎋 Pagar Bambu', lesung: '🗿 Lesung Batu', buket: '💐 Buket Bunga' };
const WA12_LOGIN_RW = [{ c: 50, xp: 0 }, { c: 75, xp: 5 }, { c: 100, xp: 10 }, { c: 150, xp: 15 }, { c: 200, xp: 20 }, { c: 300, xp: 30 }, { c: 500, xp: 50, item: 'umpan', n: 3 }]; // LOGIN_RW35 game
function wa12Name(id) {
  if (WA12_NAMES[id]) return WA12_NAMES[id];
  if (WA12_FOODS[id]) return WA12_FOODS[id].icon + ' ' + WA12_FOODS[id].name;
  if (String(id).indexOf('ikan') === 0 && WA12_FISH[+String(id).slice(4)]) return '🐟 ' + WA12_FISH[+String(id).slice(4)].name;
  if (WA12_CROPS[id]) return WA12_CROPS[id].icon + ' ' + WA12_CROPS[id].name;
  return String(id);
}
function wa12PriceOf(id) {
  if (WA12_PRICE_BASE[id] !== undefined) return WA12_PRICE_BASE[id];
  if (WA12_FOODS[id]) return WA12_FOODS[id].sell;
  if (String(id).indexOf('ikan') === 0) { const f = WA12_FISH[+String(id).slice(4)]; return f ? f.sell : 0; }
  if (WA12_CROPS[id]) return WA12_CROPS[id].sell;
  return 0;
}
function wa12Norm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, ''); }
function wa12ResolveItem(S, raw) {
  var q = wa12Norm(raw);
  if (!q) return null;
  if (q.indexOf('benih') === 0 && q.length > 5) q = q.slice(5);
  var cands = [], seen = {};
  function add(id) { if (id && !seen[id]) { seen[id] = 1; cands.push(id); } }
  Object.keys(S.bag || {}).forEach(add);
  Object.keys(WA12_CROPS).forEach(add);
  Object.keys(WA12_GOODS).forEach(add);
  add('mantou');
  WA12_KNOWN.forEach(add);
  Object.keys(WA12_FOODS).forEach(add);
  for (var i = 0; i < WA12_FISH.length; i++) add('ikan' + i);
  var j, id;
  for (j = 0; j < cands.length; j++) if (cands[j] === raw) return cands[j];
  for (j = 0; j < cands.length; j++) { id = cands[j]; if (wa12Norm(id) === q) return id; }
  for (j = 0; j < cands.length; j++) {
    id = cands[j];
    if (wa12Norm(wa12Name(id)) === q) return id;
    if (WA12_CROPS[id] && wa12Norm(WA12_CROPS[id].name) === q) return id;
    if (WA12_GOODS[id] && wa12Norm(WA12_GOODS[id].name) === q) return id;
    if (WA12_FOODS[id] && wa12Norm(WA12_FOODS[id].name) === q) return id;
    if (/^ikan\d+$/.test(id) && WA12_FISH[+id.slice(4)] && wa12Norm(WA12_FISH[+id.slice(4)].name) === q) return id;
  }
  return null;
}
function wa12Price(id) {
  if (/^ikan\d+$/.test(id) && !WA12_FISH[+id.slice(4)]) return 0;
  var p = wa12PriceOf(id);
  return (typeof p === 'number' && isFinite(p) && p > 0) ? p : 0;
}
function wa12UnsellableWhy(S, id) {
  if (id === 'mantou' || id === 'umpan') return 'itu bekalmu (mantou/umpan tidak dijual di Pasar NPC)';
  if (WA12_FOODS[id]) return 'masakan tidak dijual di Pasar NPC — itu bekalmu';
  const pins = (S.g100 && S.g100.p36 && Array.isArray(S.g100.p36.pins)) ? S.g100.p36.pins : [];
  if (pins.indexOf(id) >= 0) return 'barang itu ter-pin di tasmu — lepas pin-nya dulu di web bila mau dijual';
  if (wa12Price(id) <= 0) return 'Pasar NPC tidak membeli barang itu';
  return null;
}
function wa12Qty(args) {
  var raw = (args.qty !== undefined) ? args.qty : ((args.jumlah !== undefined) ? args.jumlah : args.n);
  if (raw === undefined || raw === null || raw === '') return { qty: 1 };
  if (typeof raw === 'string' && /^(all|semua)$/i.test(raw.trim())) return { all: true };
  var n = Math.floor(+raw);
  if (!(n > 0)) return { err: 'Jumlah harus angka positif (atau "all" untuk semua stok).' };
  return { qty: n };
}
function wa12AddBag(S, id, n) { if (!S.bag[id]) S.bag[id] = 0; S.bag[id] += n; if (S.bag[id] <= 0) delete S.bag[id]; }
function wa12BagCount(S) { var n = 0, k; for (k in S.bag) if (S.bag[k] > 0) n++; return n; }
async function wa12SellMult(S) {
  var m = S.faction === 'Shu' ? 1.1 : 1;
  try {
    const wk = Math.floor(wa12GameDayNum() / 7); // tourWeek game
    const res = await get(`tournament/${wk - 1}/result`).catch(() => null);
    const champ = (res && res.winner) ? res.winner : ''; // CHAMP game dibaca dari node ini
    if (champ && champ === S.faction) m += 0.05;
  } catch (_) {}
  return m;
}
function wa12GainXp(S, n) { // gainXp game, tanpa efek visual; buff exp dari S.buffs
  if (Array.isArray(S.buffs)) { const t = Date.now(); for (var i = 0; i < S.buffs.length; i++) if (S.buffs[i] && S.buffs[i].type === 'exp' && S.buffs[i].until > t) { n = Math.round(n * 1.05); break; } }
  S.xp = (typeof S.xp === 'number' ? S.xp : 0) + n;
  if (typeof S.level !== 'number' || !(S.level >= 1)) S.level = 1;
  while (S.xp >= S.level * 100) { S.xp -= S.level * 100; S.level++; }
}
function wa12TourEnsure(S) {
  var wk = Math.floor(wa12GameDayNum() / 7);
  if (!S.tourW || typeof S.tourW !== 'object') S.tourW = { week: -1, sell: 0, fish: 0, floor0: 1 };
  if (S.tourW.week !== wk) S.tourW = { week: wk, sell: 0, fish: 0, floor0: (S.dun && S.dun.maxFloor) || 1 };
}
function wa12CreditSale(S, total, soldN) { // wa157CreditSale game (koin, statistik, EXP, hook turnamen)
  S.coins += total;
  if (S.stats) { S.stats.earned = (S.stats.earned || 0) + total; S.stats.sold = (S.stats.sold || 0) + soldN; }
  wa12GainXp(S, Math.min(30, Math.floor(total / 20)));
  wa12TourEnsure(S); S.tourW.sell = (S.tourW.sell || 0) + total;
}
async function wa12TourPush(playerId, S) { // tourPush game: cermin skor ke node tournament/{pekan}/{pid}
  if (!S.name) return;
  var wk = Math.floor(wa12GameDayNum() / 7);
  await put(`tournament/${wk}/${playerId}`, { f: S.faction, name: S.name, sell: Math.round(S.tourW.sell || 0), fish: S.tourW.fish || 0, floor: Math.max(0, ((S.dun && S.dun.maxFloor) || 1) - (S.tourW.floor0 || 1)) }).catch(() => {});
}
function wa12Jual(S, args, mult) {
  var raw = args.item || args.barang || args.nama || '';
  var id = wa12ResolveItem(S, raw);
  if (!id) return { ok: false, result: '❓ Barang tidak dikenal: ' + String(raw || '(kosong)') + '. Contoh: jual lobak 5, atau jual ikan0 all.' };
  var why = wa12UnsellableWhy(S, id);
  if (why) return { ok: false, result: '🚫 Barang tidak bisa dijual: ' + wa12Name(id) + ' — ' + why + '.' };
  var stock = (S.bag && S.bag[id]) || 0;
  if (stock <= 0) return { ok: false, result: '🎒 Kamu tidak punya ' + wa12Name(id) + ' di tas.' };
  var q = wa12Qty(args);
  if (q.err) return { ok: false, result: '❓ ' + q.err };
  var qty = q.all ? stock : q.qty;
  if (qty > stock) return { ok: false, result: '🎒 Stok ' + wa12Name(id) + ' di tas hanya ×' + stock + ', tidak bisa jual ×' + qty + '.' };
  var total = Math.round(wa12Price(id) * qty * mult);
  wa12AddBag(S, id, -qty);
  wa12CreditSale(S, total, qty);
  return { ok: true, tourPush: true, result: '💰 Terjual ' + wa12Name(id) + ' ×' + qty + ' ke Pasar NPC: +' + wa12Fmt(total) + ' 🪙 (harga satuan ±' + wa12Fmt(Math.round(wa12Price(id) * mult)) + ' 🪙). Saldo koin sekarang ' + wa12Fmt(S.coins) + ' 🪙' + (stock - qty > 0 ? (', sisa ' + wa12Name(id) + ' di tas ×' + (stock - qty)) : '') + '.' };
}
function wa12IsCropOrFish(id) {
  if (WA12_CROPS[id]) return true;
  if (/^ikan\d+$/.test(id)) return !!WA12_FISH[+id.slice(4)];
  return id === 'ikanbulan' || id === 'belutlentera';
}
function wa12JualSemua(S, mult) {
  var total = 0, soldN = 0, kinds = [], skipped = [];
  Object.keys(S.bag || {}).forEach(function (id) {
    var n = S.bag[id] || 0;
    if (n <= 0) return;
    if (wa12IsCropOrFish(id) && !wa12UnsellableWhy(S, id)) {
      var sub = Math.round(wa12Price(id) * n * mult);
      total += sub; soldN += n;
      kinds.push(wa12Name(id) + ' ×' + n + ' (' + wa12Fmt(sub) + ' 🪙)');
    } else {
      skipped.push(wa12Name(id) + ' ×' + n);
    }
  });
  if (!kinds.length)
    return { ok: false, result: '🌾 Tidak ada hasil tani/ikan yang bisa dijual di tasmu.' + (skipped.length ? (' Isi tas saat ini dilewati semua: ' + skipped.join(', ') + '.') : ' Tasmu kosong — panen/mancing dulu ya.') };
  Object.keys(S.bag || {}).forEach(function (id) {
    if ((S.bag[id] || 0) > 0 && wa12IsCropOrFish(id) && !wa12UnsellableWhy(S, id)) delete S.bag[id];
  });
  wa12CreditSale(S, total, soldN);
  return { ok: true, tourPush: true, result: '💰 Jual semua hasil tani & ikan: +' + wa12Fmt(total) + ' 🪙 dari ' + kinds.length + ' jenis item — ' + kinds.join(' · ') + '.' + (skipped.length ? (' Dilewati (tidak ikut terjual): ' + skipped.join(', ') + '.') : '') + ' Saldo koin sekarang ' + wa12Fmt(S.coins) + ' 🪙.' };
}
function wa12Beli(S, args) {
  var raw = args.item || args.barang || args.nama || '';
  var id = wa12ResolveItem(S, raw);
  var q = wa12Qty(args);
  if (q.err) return { ok: false, result: '❓ ' + q.err };
  if (q.all) return { ok: false, result: '❓ Jumlah beli harus angka, misalnya: beli lobak 5.' };
  var qty = q.qty;
  if (qty > 999) return { ok: false, result: '❓ Jumlah beli kebanyakan (maks 999 sekali perintah).' };
  var isSeed = false, price = 0, label = '';
  if (id && WA12_CROPS[id]) {
    var c = WA12_CROPS[id];
    if (c.onlySeason25 && c.season !== wa12SeasonNow())
      return { ok: false, result: '🍂 Benih ' + c.name + ' itu MUSIMAN — hanya dijual di Musim ' + c.season + '. Sekarang Musim ' + wa12SeasonNow() + '.' };
    isSeed = true; price = c.buy; label = c.icon + ' Benih ' + c.name;
  }
  if (!isSeed && id === 'mantou') { price = 30; label = wa12Name(id); }
  if (!isSeed && price <= 0) {
    if (id && WA12_GOODS[id]) { price = WA12_GOODS[id].price; label = WA12_GOODS[id].icon + ' ' + WA12_GOODS[id].name; }
  }
  if (!id || price <= 0)
    return { ok: false, result: '🛒 Barang tidak ada di katalog toko NPC: ' + String(raw || '(kosong)') + '. Yang dijual: benih tanaman (lobak, padi, jahe, teh, semangka, labu, terong, dst.), susu, telur, madu, umpan, serat & mantou.' };
  var total = price * qty;
  if (S.coins < total)
    return { ok: false, result: '🪙 Koin tidak cukup: ' + label + ' ×' + qty + ' butuh ' + wa12Fmt(total) + ' 🪙, koinmu ' + wa12Fmt(S.coins) + ' 🪙.' };
  if (!isSeed && wa12BagCount(S) >= 12 && !(S.bag && S.bag[id]))
    return { ok: false, result: '🎒 Tas penuh (12 slot) — jual dulu sebagian isi tasmu, baru beli ' + label + '.' };
  S.coins -= total;
  if (isSeed) { if (!S.seeds) S.seeds = {}; S.seeds[id] = (S.seeds[id] || 0) + qty; }
  else wa12AddBag(S, id, qty);
  return { ok: true, result: '🛒 Beli ' + label + ' ×' + qty + ' seharga ' + wa12Fmt(total) + ' 🪙 (satuan ' + wa12Fmt(price) + ' 🪙). ' + (isSeed ? ('Benihmu sekarang ×' + (S.seeds[id] || 0) + '.') : ('Di tas sekarang ×' + ((S.bag && S.bag[id]) || 0) + '.')) + ' Sisa koin ' + wa12Fmt(S.coins) + ' 🪙.' };
}
function wa12DateStr(d) { function z(n) { return (n < 10 ? '0' : '') + n; } return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()); }
function wa12TodayStr() { return wa12DateStr(new Date()); }
function wa12YesterdayStr() { var d = new Date(); d.setDate(d.getDate() - 1); return wa12DateStr(d); }
function wa12P35(S) { // p35() game: state di g100.p35
  if (!S.g100 || typeof S.g100 !== 'object') return null;
  if (!S.g100.p35) S.g100.p35 = {};
  var p = S.g100.p35;
  if (!p.onb) p.onb = { step: 0, done: 0, skip: 0, started: 0, baseH: 0, baseS: 0 };
  if (!p.daily) p.daily = { day: -1, list: [] };
  if (!p.login) p.login = { last: '', streak: 0, claimed: '' };
  return p;
}
function wa12LoginTouch(p) { // p35LoginTouch game
  var today = wa12TodayStr();
  if (p.login.last !== today) {
    var last = p.login.last, streak = p.login.streak || 0, yesterday = wa12YesterdayStr();
    p.login.streak = (last === today) ? Math.max(1, streak || 1) : ((last === yesterday) ? (streak || 0) + 1 : 1);
    p.login.last = today;
  }
  return p.login;
}
async function wa12ClaimGuard(playerId, key) { // p35ClaimGuard game via transaksi claims35 — di sini transaksi ETag REST
  const pth = `claims35/${playerId}/${key}`;
  try {
    const res = await fetch(url(pth), { headers: { 'X-Firebase-ETag': 'true' } });
    if (!res.ok) return true; // jaringan gagal → toleransi yang sama seperti game
    const etag = res.headers.get('etag');
    const cur = await res.json().catch(() => null);
    if (cur) return false;
    if (!etag) return true;
    const r2 = await fetch(url(pth), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'if-match': etag }, body: JSON.stringify({ ts: Date.now() }) });
    if (r2.status === 412) return false;
    return true;
  } catch (_) { return true; }
}
async function wa12KlaimHarian(playerId, S) {
  var p = wa12P35(S);
  if (!p) return { ok: false, result: '🎁 Hadiah harian belum tersedia untuk akun ini.' };
  wa12LoginTouch(p);
  var today = wa12TodayStr();
  if (p.login.claimed === today)
    return { ok: false, result: '🎁 Hadiah harian sudah diklaim hari ini (streak ' + (p.login.streak || 1) + ' hari) — kembali besok untuk streak berikutnya!' };
  var idx = ((Math.max(1, p.login.streak || 1) - 1) % 7), rw = WA12_LOGIN_RW[idx], streak = p.login.streak || 1;
  const boleh = await wa12ClaimGuard(playerId, 'login_' + today);
  if (!boleh)
    return { ok: false, result: '🎁 Hadiah harian sudah diklaim hari ini (mungkin dari perangkat lain) — kembali besok ya.' };
  p.login.claimed = today;
  S.coins += rw.c; if (S.stats) S.stats.earned = (S.stats.earned || 0) + rw.c;
  if (rw.item && WA12_GOODS[rw.item]) wa12AddBag(S, rw.item, rw.n || 1);
  if (rw.xp) wa12GainXp(S, rw.xp);
  return { ok: true, result: '🎁 Hadiah Login Beruntun hari ke-' + (idx + 1) + ' (streak ' + streak + ' hari) diklaim: +' + wa12Fmt(rw.c) + ' 🪙' + (rw.xp ? (' · +' + rw.xp + ' EXP') : '') + (rw.item ? (' · +' + (rw.n || 1) + ' ' + wa12Name(rw.item)) : '') + '. Saldo koin sekarang ' + wa12Fmt(S.coins) + ' 🪙.' };
}
function wa12BankAccrue(S) { // bankAccrue game persis
  var g = S.g100;
  if (!g.bank || typeof g.bank !== 'object') g.bank = { bal: 0, day: wa12GameDayNum() };
  var d = wa12GameDayNum() - g.bank.day;
  if (d > 0 && g.bank.bal > 0) {
    var bunga = Math.min(Math.floor(g.bank.bal * 0.01 * Math.min(d, 30)), 500 * Math.min(d, 30));
    if (bunga > 0) g.bank.bal += bunga;
    g.bank.day = wa12GameDayNum();
  }
}
function wa12Bank(S, args, deposit) {
  if (!S.g100 || typeof S.g100 !== 'object') S.g100 = {}; // gNorm game
  var raw = (args.amount !== undefined) ? args.amount : ((args.jumlah !== undefined) ? args.jumlah : args.n);
  var all = (typeof raw === 'string' && /^(all|semua)$/i.test(raw.trim()));
  var amt = all ? null : Math.floor(+raw);
  if (!all && !(amt > 0))
    return { ok: false, result: '🏦 Jumlah harus angka positif, misalnya: ' + (deposit ? 'nabung 500' : 'tarik 500') + '.' };
  wa12BankAccrue(S);
  var g = S.g100;
  if (!g.bank || typeof g.bank !== 'object') g.bank = { bal: 0, day: wa12GameDayNum() };
  if (deposit) {
    if (all) amt = S.coins;
    if (amt <= 0) return { ok: false, result: '🏦 Tidak ada koin untuk ditabung — koin di tanganmu 0 🪙.' };
    if (amt > S.coins)
      return { ok: false, result: '🪙 Koin tidak cukup untuk ditabung: mau nabung ' + wa12Fmt(amt) + ' 🪙, koin di tanganmu ' + wa12Fmt(S.coins) + ' 🪙.' };
    g.bank.bal += amt; S.coins -= amt;
    return { ok: true, result: '🏦 Nabung ' + wa12Fmt(amt) + ' 🪙 ke Bank Desa. Saldo tabungan sekarang ' + wa12Fmt(g.bank.bal) + ' 🪙, koin di tangan ' + wa12Fmt(S.coins) + ' 🪙. Bunga 1% per hari game tetap berjalan.' };
  }
  if (all) amt = g.bank.bal;
  if (amt <= 0) return { ok: false, result: '🏦 Saldo tabunganmu kosong — belum ada yang bisa ditarik.' };
  if (amt > g.bank.bal)
    return { ok: false, result: '🏦 Saldo tabungan tidak cukup: mau tarik ' + wa12Fmt(amt) + ' 🪙, saldo tabunganmu ' + wa12Fmt(g.bank.bal) + ' 🪙.' };
  g.bank.bal -= amt; S.coins += amt;
  return { ok: true, result: '🏦 Tarik ' + wa12Fmt(amt) + ' 🪙 dari Bank Desa. Koin di tangan sekarang ' + wa12Fmt(S.coins) + ' 🪙, sisa tabungan ' + wa12Fmt(g.bank.bal) + ' 🪙.' };
}
function wa12WarungSt(S) { // warung115St game
  if (!S.warung115 || typeof S.warung115 !== 'object') S.warung115 = { built: 0, open: false, lv: 1, xp: 0, rating: 4, stock: {}, served: 0, earned: 0, lost: 0 };
  var w = S.warung115;
  if (!w.stock || typeof w.stock !== 'object') w.stock = {};
  if (!(w.lv >= 1)) w.lv = 1;
  if (!(w.rating >= 1)) w.rating = 4; if (w.rating > 5) w.rating = 5;
  if (!(w.xp >= 0)) w.xp = 0;
  if (!(w.served >= 0)) w.served = 0;
  if (!(w.earned >= 0)) w.earned = 0;
  if (!(w.lost >= 0)) w.lost = 0;
  return w;
}
function wa12Warung(S, openIt) {
  var w = wa12WarungSt(S);
  if (!w || !w.built)
    return { ok: false, result: '🍜 Kamu belum memiliki warung — bangun dulu warungmu di kavling lewat web, baru bisa dibuka/ditutup dari WA.' };
  if (!!w.open === !!openIt)
    return { ok: true, result: openIt ? '🍜 Warungmu sudah dalam keadaan BUKA — pelanggan datang selama kamu berada di sekitar kavling.' : '🌙 Warungmu sudah dalam keadaan TUTUP.' };
  w.open = !!openIt; // warung115Toggle game (cermin kavling diselaraskan game saat sesi berikutnya)
  var stock = 0;
  Object.keys(w.stock || {}).forEach(function (k) { stock += w.stock[k] || 0; });
  return { ok: true, result: openIt
    ? ('🍜 Warung BUKA! Stok hidanganmu ' + stock + ' porsi — pelanggan akan datang selama kamu berada di sekitar kavling.' + (stock <= 0 ? ' Masak dulu menu dari panel Warung di web biar ada yang bisa dilayani.' : ''))
    : '🌙 Warung TUTUP. Stok hidanganmu (' + stock + ' porsi) tersimpan aman untuk sesi buka berikutnya.' };
}
async function wa12KlaimEntri(playerId, key) { // klaim entri seperti transaksi game: pending -> processing (ETag)
  try {
    const res = await fetch(url(`waActions/${playerId}/${key}`), { headers: { 'X-Firebase-ETag': 'true' } });
    if (!res.ok) return null;
    const etag = res.headers.get('etag');
    const entri = await res.json().catch(() => null);
    if (!entri || entri.status !== 'pending' || !etag) return null;
    entri.status = 'processing'; entri.at = Date.now(); entri.by = 'bot-wa';
    const r2 = await fetch(url(`waActions/${playerId}/${key}`), { method: 'PUT', headers: { 'Content-Type': 'application/json', 'if-match': etag }, body: JSON.stringify(entri) });
    if (!r2.ok) return null;
    return entri;
  } catch (_) { return null; }
}
async function wa12Jalankan(playerId, entri) {
  const S = await get(`saves/${playerId}`).catch(() => null);
  if (!S || typeof S !== 'object' || Array.isArray(S)) return null;
  if (typeof S.coins !== 'number' || !isFinite(S.coins)) return null;
  if (!S.bag || typeof S.bag !== 'object' || Array.isArray(S.bag)) return null;
  if (S.seeds !== undefined && (typeof S.seeds !== 'object' || Array.isArray(S.seeds))) return null;
  if (!S.seeds) S.seeds = {};
  if (entri.type === 'klaim_harian' && !S.stats) return null; // game membaca stats.earned langsung
  const args = (entri.args && typeof entri.args === 'object') ? entri.args : {};
  const cabang = ['coins', 'bag', 'seeds', 'stats', 'xp', 'level', 'tourW', 'warung115'];
  const sblm = {};
  for (const c of cabang) sblm[c] = JSON.stringify(S[c] === undefined ? null : S[c]);
  const sblmBank = JSON.stringify((S.g100 && S.g100.bank) === undefined ? null : S.g100.bank);
  const sblmP35 = JSON.stringify((S.g100 && S.g100.p35) === undefined ? null : S.g100.p35);
  let out = null;
  if (entri.type === 'bank_nabung') out = wa12Bank(S, args, true);
  else if (entri.type === 'bank_tarik') out = wa12Bank(S, args, false);
  else if (entri.type === 'jual') out = wa12Jual(S, args, await wa12SellMult(S));
  else if (entri.type === 'jual_semua') out = wa12JualSemua(S, await wa12SellMult(S));
  else if (entri.type === 'beli') out = wa12Beli(S, args);
  else if (entri.type === 'klaim_harian') out = await wa12KlaimHarian(playerId, S);
  else if (entri.type === 'warung_buka') out = wa12Warung(S, true);
  else if (entri.type === 'warung_tutup') out = wa12Warung(S, false);
  if (!out) return null;
  const tulis = [];
  for (const c of cabang) if (JSON.stringify(S[c] === undefined ? null : S[c]) !== sblm[c]) tulis.push(put(`saves/${playerId}/${c}`, S[c]));
  if (JSON.stringify((S.g100 && S.g100.bank) === undefined ? null : S.g100.bank) !== sblmBank) tulis.push(put(`saves/${playerId}/g100/bank`, S.g100.bank));
  if (JSON.stringify((S.g100 && S.g100.p35) === undefined ? null : S.g100.p35) !== sblmP35) tulis.push(put(`saves/${playerId}/g100/p35`, S.g100.p35));
  await Promise.all(tulis);
  if (out.tourPush) await wa12TourPush(playerId, S);
  return out;
}
// Coba eksekusi langsung satu entri. true = selesai dieksekusi bot
// (status done/fail sudah ditulis); false = biarkan untuk game.
async function wa12CobaEksekusi(playerId, key) {
  const awal = await get(`waActions/${playerId}/${key}`).catch(() => null);
  if (!awal || awal.status !== 'pending' || !WA12_INSTAN[awal.type]) return false;
  const profil = await get(`profiles/${playerId}`).catch(() => null);
  const lastSeen = profil ? Number(profil.lastSeen) || 0 : 0;
  if (lastSeen && Date.now() - lastSeen <= 180000) return false; // sedang online — game memproses ±10 dtk
  const entri = await wa12KlaimEntri(playerId, key);
  if (!entri) return false;
  let out = null;
  try { out = await wa12Jalankan(playerId, entri); } catch (_) { out = null; }
  if (!out) { // struktur tak sesuai dugaaan — kembalikan ke pending untuk game
    await req('PATCH', `waActions/${playerId}/${key}`, { status: 'pending' }).catch(() => {});
    return false;
  }
  await req('PATCH', `waActions/${playerId}/${key}`, { status: out.ok ? 'done' : 'fail', result: out.result, doneAt: Date.now() }).catch(() => {});
  return true;
}

async function antreAksi(kirim, playerId, type, args, label) {
  const res = await post(`waActions/${playerId}`, { type, args: args || {}, ts: Date.now(), status: 'pending' });
  const key = res && res.name;
  if (!key) throw new Error('Gagal membuat antrean aksi.');
  if (kirim.jid) {
    WATCH.set(`${playerId}/${key}`, { playerId, key, jid: kirim.jid, label, status: 'pending', ts: Date.now() });
    simpanWatch();
  }
  // v12: aksi beraturan sederhana dieksekusi LANGSUNG bila pemain offline
  if (WA12_INSTAN[type]) {
    const beres = await wa12CobaEksekusi(playerId, key).catch(() => false);
    if (beres) {
      const w = WATCH.get(`${playerId}/${key}`);
      const akhir = await get(`waActions/${playerId}/${key}`).catch(() => null);
      if (w && akhir && (akhir.status === 'done' || akhir.status === 'fail')) { await kabariAksi(w, akhir); return; }
    }
  }
  await kirim(`⏳ *${label}* udah masuk antrean!\nBuka game-nya bentar (pastikan login akunmu) biar diterapkan — hasilnya gw kabarin di sini, nggak usah ditungguin.`);
}

function bersihkanSesiMancing(nomor) {
  const s = sesiMancing.get(nomor);
  if (s) {
    if (s.timer1) clearTimeout(s.timer1);
    if (s.timer2) clearTimeout(s.timer2);
    sesiMancing.delete(nomor);
  }
}
async function mulaiMancing(kirim, nomor, playerId) {
  if (sesiMancing.has(nomor)) {
    await kirim('🎣 Kamu lagi mancing! Tunggu ikannya menggigit, lalu balas *tarik*.');
    return;
  }
  const sesi = { tahap: 'lempar', timer1: null, timer2: null };
  sesiMancing.set(nomor, sesi);
  await kirim('🎣 Kamu melempar kail ke sungai... tunggu sampai ikan menggigit, lalu balas *tarik*!');
  sesi.timer1 = setTimeout(async () => {
    const s = sesiMancing.get(nomor);
    if (!s || s.tahap !== 'lempar') return;
    s.tahap = 'gigit';
    try { await kirim('🐟 *IKAN MENGGIGIT!* Cepat balas *tarik* sekarang!'); } catch (_) {}
    s.timer2 = setTimeout(async () => {
      const s2 = sesiMancing.get(nomor);
      if (!s2 || s2.tahap !== 'gigit') return;
      bersihkanSesiMancing(nomor);
      try { await kirim('💨 Yah, telat — ikannya lepas! Coba *kebun mancing* lagi ya.'); } catch (_) {}
    }, 10000);
  }, acak(3000, 8000));
}
async function tarikMancing(kirim, nomor, playerId) {
  const s = sesiMancing.get(nomor);
  if (!s) {
    await kirim('🎣 Kamu belum mancing. Ketik *kebun mancing* dulu buat melempar kail.');
    return;
  }
  if (s.tahap === 'lempar') {
    bersihkanSesiMancing(nomor);
    await kirim('😱 Terlalu cepat! Ikan kaget dan kabur. Ketik *kebun mancing* lagi ya.');
    return;
  }
  bersihkanSesiMancing(nomor);
  // v13: tangkapan = IKAN ASLI game (ikan0..ikan4) & masuk TAS sebagai barang
  // lewat waInbox — bukan lagi ditukar koin otomatis.
  const FISH_WA = [
    { id: 'ikan0', nama: 'Ikan Mas Kecil', bobot: 40 },
    { id: 'ikan1', nama: 'Lele Sungai', bobot: 30 },
    { id: 'ikan2', nama: 'Ikan Gurame', bobot: 18 },
    { id: 'ikan3', nama: 'Ikan Pike Yangtze', bobot: 9 },
    { id: 'ikan4', nama: 'Koi Emas Kekaisaran', bobot: 3 },
  ];
  let gulung = Math.random() * 100, ikan = FISH_WA[0];
  for (const f of FISH_WA) { if (gulung < f.bobot) { ikan = f; break; } gulung -= f.bobot; }
  await setorInbox(playerId, { kind: 'item', itemId: ikan.id, qty: 1 });
  await kirim(
    `🎉 *DAPAT!* Kamu menangkap *${ikan.nama}*!\n` +
    `🎒 Ikannya masuk kotak hadiah WA — otomatis masuk *tas* pas kamu buka game. Bisa dijual, dimasak, atau disetor ke empang dari dalam game.`
  );
}

// v16: logika sambung dipakai DUA jalur — "sambung <kode>" polos dan
// "kebun sambung <kode>". Perbaikan: kode dicoba apa adanya, HURUF BESAR,
// dan huruf kecil (pemain sering salah kapital); bila nomor sudah tersambung
// ke akun LAIN, perpindahannya diumumkan (tidak diam-diam ditimpa).
async function lakukanSambung(kirim, nomor, kodeMentah) {
  const kodeAsli = String(kodeMentah || '').trim();
  if (!kodeAsli) {
    await kirim('📱 Cara sambung: buka game → menu *Sambung WhatsApp* → dapat kode 6 karakter. Lalu kirim ke sini: *sambung <kode>* (atau *kebun sambung <kode>*)');
    return;
  }
  const varian = [...new Set([kodeAsli, kodeAsli.toUpperCase(), kodeAsli.toLowerCase()])];
  let data = null, ketemu = null;
  for (const v of varian) {
    const d = await get(`waLinkCodes/${encodeURIComponent(v)}`);
    if (d && d.playerId) { data = d; ketemu = v; break; }
  }
  if (!data) {
    await kirim('❌ Kode tidak ditemukan. Cek lagi kodenya di dalam game ya — kode cuma berlaku 10 menit dan langsung hangus sekali pakai.');
    return;
  }
  if (data.exp && Date.now() > Number(data.exp)) {
    await del(`waLinkCodes/${encodeURIComponent(ketemu)}`).catch(() => {});
    await kirim('⌛ Kode sudah kedaluwarsa. Minta kode baru di dalam game ya.');
    return;
  }
  const lama = await akunSaya(nomor).catch(() => null);
  await put(`waLinks/${nomor}`, { playerId: data.playerId, name: data.name || '', linkedAt: Date.now() });
  await del(`waLinkCodes/${encodeURIComponent(ketemu)}`).catch(() => {});
  let ekstra = '';
  if (lama && lama.playerId && lama.playerId !== data.playerId) {
    ekstra = `\n\nℹ️ Nomor ini sebelumnya tersambung ke *${lama.name || lama.playerId}* — sekarang pindah ke akun barumu.`;
  }
  await kirim(`✅ *Tersambung!* Akun WA ini sekarang terhubung ke pemain *${data.name || data.playerId}*.${ekstra}\nKetik *kebun* buat lihat semua perintah. Selamat berkebun! 🌾`);
}

// ===== v18: mini-game WA (hadiah kecil via waInbox, cap harian di node waMini) =====
const KUIS_BANK = [
  { t: 'Siapa pendiri faksi Shu?', j: 'liu bei' },
  { t: 'Ibu kota faksi Wei yang jadi kota di game?', j: 'luoyang' },
  { t: 'Senjata khas jalur elemen Petir di Kebun?', j: 'tombak' },
  { t: 'Berapa lantai Tower Langit?', j: '99' },
  { t: 'Faksi di wilayah Timur desa faksi?', j: 'shu' },
  { t: 'Jalur elemen rahasia di balik air terjun?', j: 'iblis' },
  { t: 'Pusaka pedang di Gua Tempa bernama?', j: 'mo ye' },
  { t: 'Berapa alam kultivasi tertinggi (angkanya)?', j: '9' },
];
const sesiKuis = new Map();
function hariIniWIB() { return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); }
async function miniSudah(nomor, kunci) {
  const d = await get(`waMini/${nomor}/${kunci}`).catch(() => null);
  return d === hariIniWIB();
}
async function miniTandai(nomor, kunci) { await put(`waMini/${nomor}/${kunci}`, hariIniWIB()).catch(() => {}); }
async function hadiahMini(kirim, playerId, koin, label) {
  await setorInbox(playerId, { kind: 'coin', amount: koin });
  await kirim(`🎁 +${koin} koin dari ${label} masuk kotak hadiah WA — klaim otomatis pas kamu buka game!`);
}

async function prosesKebun(kirim, nomor, teksMentah) {
  const teks = String(teksMentah || '').trim();
  if (!teks) return;
  const kata = teks.split(/\s+/);
  const cmd = (kata[0] || '').toLowerCase().replace(/^[!/.#]/, '');

  // sambung <kode> — perintah bebas (v16: logika dipindah ke lakukanSambung)
  if (cmd === 'sambung' || cmd === 'link') {
    await lakukanSambung(kirim, nomor, kata[1] || '');
    return;
  }

  // tarik bare (hanya saat sesi mancing aktif)
  if (cmd === 'tarik' && sesiMancing.has(nomor)) {
    const akun = await akunSaya(nomor);
    if (!akun) { await kirim('🔒 Sambungkan akun dulu: *sambung <kode>*'); return; }
    await tarikMancing(kirim, nomor, akun.playerId);
    return;
  }

  // Wajib diawali "kebun"
  if (cmd !== 'kebun') return false;
  const sub = (kata[1] || '').toLowerCase();
  const sisa = teks.split(/\s+/).slice(2).join(' ').trim();

  if (!sub || sub === 'menu' || sub === 'bantuan' || sub === 'help') {
    let hal = (kata[2] || '').toLowerCase();
    const HAL_ANGKA = { '1': 'akun', '2': 'tani', '3': 'pasar', '4': 'aksi', '5': 'sosial', '6': 'mini', '7': 'semua' };
    if (HAL_ANGKA[hal]) hal = HAL_ANGKA[hal];
    if (sub && hal && MENU_HAL[hal]) { await kirim(MENU_HAL[hal]); return true; }
    if (sub && hal && BANTUAN_TOPIK[hal]) { await kirim(BANTUAN_TOPIK[hal]); return true; }
    await kirim(MENU);
    return true;
  }

  // kebun transfer — cek status transfer Dynasty -> Kebun.
  // v15: klaim SEKARANG BISA dari WA ("kebun transfer klaim") — masuk antrean
  // waActions type transfer_klaim; yang menerapkan logika klaim ASLI game
  // (PATCH 171 memanggil fungsi klaim menu 156 yang sama, sekali per nomor,
  // anti-dobel, saling mengunci dengan klaim via menu).
  if (sub === 'transfer') {
    const impor = await get(`dynastyImport/${nomor}`);
    const akun = await akunSaya(nomor);
    if ((sisa || '').toLowerCase() === 'klaim') {
      if (!impor) {
        await kirim('🏯 *TRANSFER DYNASTY*\nNomor ini tidak ditemukan di data pemain The Dynasty.\n\nKalau kamu pemain Dynasty lama tapi nomornya beda, kabari admin ya.');
        return true;
      }
      if (impor.claimed) {
        await kirim(`🏯 *TRANSFER DYNASTY*\n✅ Transfer kamu SUDAH pernah diklaim${impor.claimedBy ? ` (akun: ${impor.claimedBy})` : ''} — nggak bisa dua kali ya.`);
        return true;
      }
      if (!akun) {
        await kirim('🔒 Sebelum klaim, sambungkan dulu akun Kebun-mu: buka game → menu 📱 Sambung WhatsApp → kirim ke sini: *sambung <kode>*');
        return true;
      }
      await antreAksi(kirim, akun.playerId, 'transfer_klaim', {}, 'Klaim Transfer Dynasty');
      return true;
    }
    if (!impor) {
      await kirim('🏯 *TRANSFER DYNASTY*\nNomor ini tidak ditemukan di data pemain The Dynasty.\n\nKalau kamu pemain Dynasty lama tapi nomornya beda, kabari admin ya.');
      return true;
    }
    const status = impor.claimed
      ? `✅ Sudah diklaim${impor.claimedBy ? ` (akun: ${impor.claimedBy})` : ''} — progres Dynasty kamu sudah pindah ke Kebun.`
      : `⏳ BELUM diklaim — balas *kebun transfer klaim* di sini, atau klaim dari game Kebun → menu 🏯 Transfer Dynasty (sekali saja).\n\nData kamu: *${impor.name || '-'}* — Tower Lt.${impor.tower || 0}, Alam ${impor.realm || 0}.\nHadiah klaim: gelar *Veteran Dynasty* + koin Tower×10 (maks 10.000) + Qi + mebel *Panji Dynasty*.${akun ? '' : '\n\n⚠️ Sebelum klaim, sambungkan dulu akunmu: *sambung <kode>* (kode dari dalam game).'}`;
    await kirim(`🏯 *TRANSFER DYNASTY*\n${status}`);
    return true;
  }

  // Sesudah ini wajib sudah sambung
  const akun = await akunSaya(nomor);
  if (!akun) {
    await kirim('🔒 Kamu belum menyambungkan akun. Buka game versi web → menu Sambung WhatsApp → kirim ke sini: *sambung <kode>*');
    return true;
  }
  const playerId = akun.playerId;

  switch (sub) {
    case 'profil': {
      const { profil, save } = await bacaProfil(playerId);
      const nama = ambil(profil, ['name', 'nama'], ambil(save, ['name', 'nama'], akun.name || '-'));
      const faksi = ambil(profil, ['faction', 'faksi'], ambil(save, ['faction', 'faksi'], '-'));
      const level = ambil(profil, ['level', 'lvl'], ambil(save, ['level', 'lvl'], '-'));
      const koin = ambil(profil, ['coins', 'coin', 'koin'], ambil(save, ['coins', 'coin', 'koin'], '-'));
      const gelar = ambil(profil, ['title', 'gelar'], ambil(save, ['title', 'gelar'], '-'));
      const energi = ambil(save, ['energy', 'energi', 'stamina'], '-');
      const cult = (save && typeof save.cult === 'object' && save.cult) || {};
      const alam = cult.realm !== undefined ? cult.realm : ambil(profil, ['realm', 'alam'], ambil(save, ['realm', 'alam', 'cultivationRealm'], '-'));
      const qi = cult.qi !== undefined ? cult.qi : ambil(save, ['qi', 'Qi'], ambil(profil, ['qi'], '-'));
      await kirim(`👤 *PROFIL*\nNama: *${nama}*\nFaksi: ${faksi}\nLevel: ${level}\nKoin: ${fmt(koin)}\n⚡ Energi: ${fmt(energi)}\nGelar: ${gelar}\nAlam kultivasi: ${alam}\nQi: ${fmt(qi)}`);
      return true;
    }
    case 'saldo': {
      const { profil, save } = await bacaProfil(playerId);
      const koin = ambil(save, ['coins', 'coin', 'koin'], ambil(profil, ['coins', 'coin', 'koin'], 0));
      const qi = (save && save.cult && save.cult.qi !== undefined) ? save.cult.qi : ambil(save, ['qi', 'Qi'], 0);
      const energiS = ambil(save, ['energy', 'energi', 'stamina'], '-');
      await kirim(`💰 *SALDO*\nKoin: *${fmt(koin)}*\nQi: *${fmt(qi)}*\n⚡ Energi: ${fmt(energiS)}`);
      return true;
    }
    case 'tas': {
      const { save } = await bacaProfil(playerId);
      const tas = ambil(save, ['bag', 'inv', 'tas', 'items', 'inventory'], null);
      if (!tas) {
        await kirim('🎒 Tasmu belum terbaca dari data game (mungkin masih kosong). Buka versi web buat lihat detail tas ya.');
        return true;
      }
      let daftar = [];
      if (Array.isArray(tas)) {
        daftar = tas.filter(Boolean).map((it) => {
          if (typeof it === 'string') return `• ${it}`;
          const nm = ambil(it, ['name', 'nama', 'id', 'itemId'], 'item');
          const qty = ambil(it, ['qty', 'jumlah', 'count', 'n'], 1);
          return `• ${nm} ×${fmt(qty)}`;
        });
      } else if (typeof tas === 'object') {
        daftar = Object.entries(tas).map(([k, v]) => {
          if (v && typeof v === 'object') {
            const qty = ambil(v, ['qty', 'jumlah', 'count', 'n'], 1);
            return `• ${k} ×${fmt(qty)}`;
          }
          return `• ${k} ×${fmt(v)}`;
        });
      }
      if (!daftar.length) { await kirim('🎒 Tasmu kosong. Ayo bertani/mancing dulu! 🌾'); return true; }
      let teksTas = `🎒 *ISI TAS* (${daftar.length} jenis)\n` + daftar.slice(0, 30).join('\n') + (daftar.length > 30 ? '\n…dan lainnya.' : '');
      const benih = (save && typeof save.seeds === 'object' && save.seeds) || null;
      if (benih && Object.keys(benih).length) {
        teksTas += '\n\n🌰 *BENIH*\n' + Object.entries(benih).map(([k, v]) => `• ${k} ×${fmt(v)}`).join('\n');
      }
      await kirim(teksTas);
      return true;
    }
    case 'kebun': {
      const { save } = await bacaProfil(playerId);
      const plots = (save && typeof save.plots === 'object' && save.plots) || null;
      let ringkasan = '';
      if (plots) {
        const semua = Object.values(plots);
        const dicangkul = semua.filter((p) => p && p.tilled).length;
        const tertanam = semua.filter((p) => p && p.crop);
        const perTanaman = {};
        for (const p of tertanam) perTanaman[p.crop] = (perTanaman[p.crop] || 0) + 1;
        const sekarang = Date.now();
        const kering = tertanam.filter((p) => !p.wetUntil || Number(p.wetUntil) < sekarang).length;
        const layu = semua.filter((p) => p && p.wilted).length;
        ringkasan = `\n🟫 Petak: *${semua.length}* (dicangkul ${dicangkul})`;
        if (tertanam.length) {
          ringkasan += `\n🌱 Tertanam: *${tertanam.length}* — ` + Object.entries(perTanaman).map(([k, v]) => `${k} ×${v}`).join(', ');
          if (kering) ringkasan += `\n💧 Kering & perlu disiram: *${kering}*`;
          if (layu) ringkasan += `\n🥀 Layu: *${layu}*`;
        } else {
          ringkasan += '\n🌱 Belum ada tanaman. Coba *kebun tanam padi*';
        }
      }
      await kirim(`🌾 *STATUS KEBUN*${ringkasan}\n\nMau ngapain?\n• *kebun tanam <nama>* • *kebun siram* • *kebun panen*`);
      return true;
    }
    case 'tanam': {
      if (!sisa) { await kirim('🌱 Mau tanam apa? Contoh: *kebun tanam padi*'); return true; }
      const { save: svT } = await bacaProfil(playerId);
      const benihT = (svT.seeds && typeof svT.seeds === 'object') ? svT.seeds : {};
      const namaBenih = String(sisa).toLowerCase().replace(/\s+/g, '');
      const kunciBenih = Object.keys(benihT).find((k) => k.toLowerCase().replace(/\s+/g, '') === namaBenih);
      if (!kunciBenih || !(Number(benihT[kunciBenih]) > 0)) {
        const punya = Object.entries(benihT).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ×${v}`).join(', ');
        await kirim(`🌰 Kamu nggak punya benih *${sisa}* buat ditanam.${punya ? `\nBenih yang kamu punya: ${punya}` : '\nBenihmu kosong — beli dulu di Toko Benih dalam game ya.'}`);
        return true;
      }
      const plotsT = (svT.plots && typeof svT.plots === 'object') ? Object.values(svT.plots) : [];
      if (!plotsT.some((p) => p && p.tilled && !p.crop)) {
        await kirim('🟫 Nggak ada petak kosong yang sudah dicangkul buat ditanami. Cangkul & siapkan petak dulu di game ya.');
        return true;
      }
      await antreAksi(kirim, playerId, 'tanam', { crop: kunciBenih }, `Tanam ${kunciBenih}`);
      return true;
    }
    case 'siram': {
      const { save: svS } = await bacaProfil(playerId);
      const plotsS = (svS.plots && typeof svS.plots === 'object') ? Object.values(svS.plots) : [];
      const tertanamS = plotsS.filter((p) => p && p.crop);
      if (!tertanamS.length) { await kirim('🌱 Belum ada tanaman yang bisa disiram. Tanam dulu ya — *kebun tanam <nama>*'); return true; }
      const keringS = tertanamS.filter((p) => !p.wetUntil || Number(p.wetUntil) < Date.now()).length;
      if (!keringS) { await kirim('💧 Tanamanmu masih basah semua kok — belum perlu disiram. 👍'); return true; }
      await antreAksi(kirim, playerId, 'siram', {}, 'Siram tanaman');
      return true;
    }
    case 'panen': {
      const { save: svP } = await bacaProfil(playerId);
      const plotsP = (svP.plots && typeof svP.plots === 'object') ? Object.values(svP.plots) : [];
      if (!plotsP.some((p) => p && p.crop)) { await kirim('🌾 Belum ada tanaman yang bisa dipanen — ladangmu masih kosong. Tanam dulu ya!'); return true; }
      await antreAksi(kirim, playerId, 'panen', {}, 'Panen');
      return true;
    }
    case 'tambang': await antreAksi(kirim, playerId, 'tambang', {}, 'Menambang'); return true;
    case 'pakan': {
      const { save: svH } = await bacaProfil(playerId);
      const ternak = Array.isArray(svH.pets) ? svH.pets.filter(Boolean) : [];
      if (!ternak.length) { await kirim('🐷 Kamu belum memiliki ternak. Beli hewan dulu di game ya — nanti pakannya bisa dari sini.'); return true; }
      await antreAksi(kirim, playerId, 'pakan', {}, 'Beri pakan');
      return true;
    }
    case 'ambil': {
      const { save: svB } = await bacaProfil(playerId);
      const biz = (svB.biz126 && typeof svB.biz126 === 'object') ? Object.values(svB.biz126) : [];
      const gedung = biz.filter((b) => b && Number(b.level) > 0);
      if (!gedung.length) { await kirim('🏢 Kamu belum memiliki gedung bisnis. Bangun gedung bisnis pertama di kavlingmu lewat game ya.'); return true; }
      const totalHasil = gedung.reduce((a, b) => a + (Number(b.stored) || 0), 0);
      if (!(totalHasil > 0)) { await kirim('🏢 Gedung bisnismu belum menghasilkan apa-apa — hasil usahanya masih kosong, tunggu dulu ya.'); return true; }
      await antreAksi(kirim, playerId, 'ambil_bisnis', {}, 'Ambil hasil bisnis');
      return true;
    }
    case 'empang': {
      const { save: svE } = await bacaProfil(playerId);
      const empang = svE.g100 && typeof svE.g100 === 'object' ? svE.g100.empang : null;
      if (!empang) { await kirim('🐟 Kamu belum memiliki empang. Bangun empang dulu di kavlingmu lewat game ya — sesudah ada ikannya, panennya bisa dari sini.'); return true; }
      await antreAksi(kirim, playerId, 'panen_empang', {}, 'Panen empang');
      return true;
    }
    case 'ternak': {
      const { save: svTn } = await bacaProfil(playerId);
      const ternak = Array.isArray(svTn.pets) ? svTn.pets.filter(Boolean) : [];
      if (!ternak.length) { await kirim('🐷 Kamu belum memiliki ternak. Beli hewan pertama di game ya.'); return true; }
      const sekarangT = Date.now();
      const barisT = ternak.slice(0, 15).map((h, i) => {
        const lapar = !h.fedUntil || Number(h.fedUntil) < sekarangT;
        const hasil = Number(h.pending) > 0 ? ` • hasil siap: ${h.pending}` : '';
        return `${i + 1}. ${h.t || 'hewan'}${h.hurt ? ' 🤕' : ''} — ${lapar ? 'lapar 🍽️' : 'kenyang ✅'}${hasil}`;
      });
      await kirim(`🐮 *TERNAKMU* (${ternak.length} ekor)\n` + barisT.join('\n') + '\n\nKasih makan: *kebun pakan*');
      return true;
    }
    case 'bisnis': {
      const { save: svBs } = await bacaProfil(playerId);
      const biz = (svBs.biz126 && typeof svBs.biz126 === 'object') ? Object.entries(svBs.biz126) : [];
      const gedung = biz.filter(([, b]) => b && Number(b.level) > 0);
      if (!gedung.length) { await kirim('🏢 Kamu belum memiliki gedung bisnis. Bangun gedung pertama di kavlingmu lewat game ya.'); return true; }
      const barisB = gedung.map(([nama, b]) => `• ${nama} Lv.${b.level} — hasil tersimpan: ${fmt(b.stored || 0)} koin`);
      const totalB = gedung.reduce((a, [, b]) => a + (Number(b.stored) || 0), 0);
      await kirim(`🏢 *GEDUNG BISNISMU*\n` + barisB.join('\n') + `\n💰 Total siap diambil: *${fmt(totalB)} koin*\nAmbil: *kebun ambil*`);
      return true;
    }
    case 'bank': {
      const mNabung = /^nabung\s+(\d+)$/.exec(sisa || '');
      const mTarik = /^tarik\s+(\d+)$/.exec(sisa || '');
      if (mNabung) { await antreAksi(kirim, playerId, 'bank_nabung', { amount: Number(mNabung[1]) }, `Nabung ${fmt(mNabung[1])} koin`); return true; }
      if (mTarik) { await antreAksi(kirim, playerId, 'bank_tarik', { amount: Number(mTarik[1]) }, `Tarik ${fmt(mTarik[1])} koin`); return true; }
      const { save: svBk } = await bacaProfil(playerId);
      const bank = (svBk.g100 && typeof svBk.g100 === 'object' && svBk.g100.bank) || null;
      const saldoBank = bank && bank.bal !== undefined ? Number(bank.bal) || 0 : 0;
      const koinBk = ambil(svBk, ['coins'], 0);
      await kirim(`🏦 *BANK*\nTabungan: *${fmt(saldoBank)} koin*\nKoin di tangan: ${fmt(koinBk)} koin\n\nSetor: *kebun bank nabung <jumlah>*\nTarik: *kebun bank tarik <jumlah>*\nInvestasi tetap lewat Bank di dalam game ya.`);
      return true;
    }
    case 'warung': {
      const { save: svW } = await bacaProfil(playerId);
      const w = (svW.warung115 && typeof svW.warung115 === 'object') ? svW.warung115 : null;
      if (!w || !w.built) { await kirim('🍜 Kamu belum memiliki warung. Bangun warung pertamamu di game ya.'); return true; }
      if (sisa === 'buka') { await antreAksi(kirim, playerId, 'warung_buka', {}, 'Buka warung'); return true; }
      if (sisa === 'tutup') { await antreAksi(kirim, playerId, 'warung_tutup', {}, 'Tutup warung'); return true; }
      const kel = w.kel134 || {};
      const pras = w.pras144 || {};
      await kirim(`🍜 *WARUNGMU* Lv.${w.lv || 1}\nStatus: ${w.open ? 'BUKA 🟢' : 'tutup 🔴'}\nRating: ⭐ ${w.rating || '-'} • Reputasi: ${kel.rep || '-'}/5\nPesanan selesai: ${kel.ordersDone || 0} • Total pendapatan: ${fmt(w.earned || 0)} koin\nMode prasmanan: ${pras.mode || 'biasa'} • pelanggan terlayani: ${pras.served || 0}`);
      return true;
    }
    case 'serikat': {
      const { save: svG } = await bacaProfil(playerId);
      const guild = (svG.g100 && typeof svG.g100 === 'object') ? svG.g100.guild : null;
      if (!guild) { await kirim('🏯 Kamu belum bergabung dengan serikat mana pun. Gabung atau buat serikat lewat panel Serikat di game ya.'); return true; }
      const namaG = ambil(guild, ['name', 'nama', 'guildName'], '-');
      const peranG = ambil(guild, ['role', 'peran', 'rank'], '-');
      await kirim(`🏯 *SERIKATMU*\nNama: *${namaG}*\nPeranmu: ${peranG}\n\nUrusan serikat lengkap (perang, kas, anggota) tetap lewat panel Serikat di game ya.`);
      return true;
    }
    case 'misi': {
      if (sisa === 'klaim') { await antreAksi(kirim, playerId, 'misi_klaim', {}, 'Klaim hadiah misi'); return true; }
      if (sisa.startsWith('harian')) {
        if (sisa.includes('klaim')) { await antreAksi(kirim, playerId, 'misi_harian_klaim', {}, 'Klaim hadiah misi harian'); return true; }
        await kirim('📅 *MISI HARIAN*\nStatus lengkapnya tampil di panel Misi dalam game. Kalau misinya sudah tuntas, klaim dari sini: *kebun misi harian klaim*');
        return true;
      }
      const { save: svM } = await bacaProfil(playerId);
      const m = (svM.mission && typeof svM.mission === 'object') ? svM.mission : null;
      if (!m || !m.label) { await kirim('📜 Nggak ada misi cerita yang lagi aktif. Cek panel Misi di game buat misi lainnya ya.'); return true; }
      await kirim(`📜 *MISI CERITA*\n*${m.title || 'Misi'}*\n${m.label}\nProgres: *${m.prog || 0}/${m.need || '?'}*${m.done ? ' ✅ SELESAI' : ''}\nHadiah: ${fmt(m.reward || 0)} koin`);
      return true;
    }
    case 'jual': {
      if (!sisa) { await kirim('🛒 Mau jual apa? Contoh: *kebun jual lobak* (semua stok) • *kebun jual lobak 5* • *kebun jual semua*'); return true; }
      if (String(sisa).toLowerCase() === 'semua') { await antreAksi(kirim, playerId, 'jual_semua', {}, 'Jual semua hasil'); return true; }
      const bagianJ = String(sisa).trim().split(/\s+/);
      const qtyJ = /^\d+$/.test(bagianJ[bagianJ.length - 1]) && bagianJ.length > 1 ? Number(bagianJ.pop()) : 'all';
      const itemJ = bagianJ.join(' ').toLowerCase();
      await antreAksi(kirim, playerId, 'jual', { item: itemJ, qty: qtyJ }, `Jual ${itemJ}${qtyJ === 'all' ? ' (semua)' : ' ×' + qtyJ}`);
      return true;
    }
    case 'beli': {
      if (!sisa) { await kirim('🛍️ Mau beli apa? Contoh: *kebun beli padi* • *kebun beli padi 5* (nama sesuai katalog toko/benih di game)'); return true; }
      const bagianB = String(sisa).trim().split(/\s+/);
      const qtyB = /^\d+$/.test(bagianB[bagianB.length - 1]) && bagianB.length > 1 ? Number(bagianB.pop()) : 1;
      const itemB = bagianB.join(' ').toLowerCase();
      await antreAksi(kirim, playerId, 'beli', { item: itemB, qty: qtyB }, `Beli ${itemB} ×${qtyB}`);
      return true;
    }
    case 'harian': await antreAksi(kirim, playerId, 'klaim_harian', {}, 'Klaim hadiah harian'); return true;
    case 'trade': {
      if (!sisa) {
        const semua = await get('trade106/trades').catch(() => null);
        const masuk = [];
        if (semua && typeof semua === 'object') {
          for (const [oid, o] of Object.entries(semua)) {
            if (!o || typeof o !== 'object') continue;
            const tujuan = o.to || o.toId || o.target || o.toName || '';
            if (tujuan === playerId || tujuan === akun.name) masuk.push({ oid, o });
          }
        }
        if (!masuk.length) {
          await kirim('🤝 *TRADE ANTAR PEMAIN*\nNggak ada tawaran trade yang masuk buatmu.\n\nBuat tawaran: *kebun trade buat <nama> <itemku> <jml> <itemdia> <jml>*\nContoh: kebun trade buat Budi lobak 5 padi 3\n(semua lewat escrow game — barang baru pindah sesudah dua pihak setuju)');
          return true;
        }
        const barisTr = masuk.slice(0, 8).map(({ oid, o }) => {
          const dari = o.fromName || o.from || 'pemain';
          const beri = o.giveItem ? `${o.giveItem} ×${o.giveQty || 1}` : (o.give || '-');
          const minta = o.wantItem ? `${o.wantItem} ×${o.wantQty || 1}` : (o.want || '-');
          return `• ID ${oid}\n  Dari: ${dari} — dia beri: ${beri} • minta: ${minta}`;
        });
        await kirim(`🤝 *TAWARAN TRADE MASUK* (${masuk.length})\n` + barisTr.join('\n') + '\n\nTerima: *kebun trade terima <ID>* • Tolak: *kebun trade tolak <ID>*');
        return true;
      }
      const bagianTr = String(sisa).trim().split(/\s+/);
      if (bagianTr[0] === 'terima' && bagianTr[1]) { await antreAksi(kirim, playerId, 'trade_terima', { offerId: bagianTr[1] }, 'Terima trade'); return true; }
      if (bagianTr[0] === 'tolak' && bagianTr[1]) { await antreAksi(kirim, playerId, 'trade_tolak', { offerId: bagianTr[1] }, 'Tolak trade'); return true; }
      if (bagianTr[0] === 'buat' && bagianTr.length >= 6) {
        const [, namaT, itemKu, qtyKu, itemDia, qtyDia] = bagianTr;
        if (!/^\d+$/.test(qtyKu) || !/^\d+$/.test(qtyDia)) { await kirim('🤝 Jumlahnya pakai angka ya. Contoh: *kebun trade buat Budi lobak 5 padi 3*'); return true; }
        await antreAksi(kirim, playerId, 'trade_buat', { toName: namaT, giveItem: itemKu.toLowerCase(), giveQty: Number(qtyKu), wantItem: itemDia.toLowerCase(), wantQty: Number(qtyDia) }, `Buat trade ke ${namaT}`);
        return true;
      }
      await kirim('🤝 Format trade:\n• *kebun trade* — tawaran masuk\n• *kebun trade buat <nama> <itemku> <jml> <itemdia> <jml>*\n• *kebun trade terima <ID>* / *tolak <ID>*');
      return true;
    }
    case 'kos': {
      if (sisa === 'ambil') {
        // v14: pre-check dulu — belum punya Rumah Kos = pesan ramah, TIDAK diantrekan.
        const { save: svKos } = await bacaProfil(playerId);
        const kosKu = (svKos.g100 && typeof svKos.g100 === 'object' && svKos.g100.kos) || null;
        if (!kosKu || !kosKu.built) { await kirim('🏘️ Kamu belum memiliki *Rumah Kos* — bangun dulu di kavlingmu lewat game (syaratnya rumah tahap 3+). Nggak gw antrein ya, percuma.'); return true; }
        await antreAksi(kirim, playerId, 'kos_ambil', {}, 'Ambil sewa kos');
        return true;
      }
      const { save: svK } = await bacaProfil(playerId);
      const inn = (svK.inn && typeof svK.inn === 'object') ? svK.inn : null;
      let infoKos = '';
      if (inn && Number(inn.room) > 0) {
        const sisaSewa = Number(inn.until) > Date.now() ? Math.ceil((Number(inn.until) - Date.now()) / 3600000) : 0;
        infoKos = `\n🚪 Kamu lagi menyewa kamar ${inn.room}${sisaSewa ? ` (sisa ±${sisaSewa} jam)` : ' (masa sewanya habis — perpanjang di game ya)'}`;
      }
      await kirim(`🏠 *KOS*${infoKos}\nAmbil sewa kos milikmu: *kebun kos ambil*\n(aturan kos asli game yang berlaku — belum punya kos/belum ada sewa = ditolak dengan alasan jelas)`);
      return true;
    }
    case 'keluarga': {
      const { save: svF } = await bacaProfil(playerId);
      const mr = (svF.marry && typeof svF.marry === 'object') ? svF.marry : null;
      if (!mr || !mr.status || mr.status === 'single') { await kirim('💍 Kamu masih lajang. Cari jodoh & lamar lewat panel Pernikahan di game ya.'); return true; }
      await kirim(`💍 *KELUARGA*\nStatus: ${mr.status}\nPasangan: ${mr.name || '-'}\n\nUrusan keluarga lengkap (anak, hadiah pasangan) lewat panel Keluarga di game ya.`);
      return true;
    }
    case 'dungeon': {
      const { save: svD } = await bacaProfil(playerId);
      const dn = (svD.dun && typeof svD.dun === 'object') ? svD.dun : null;
      if (!dn || !dn.unlocked) { await kirim('🏰 Dungeon belum terbuka buatmu — selesaikan syaratnya di game dulu ya (tiket masuk dari misi ikan Legenda).'); return true; }
      await kirim(`🏰 *DUNGEON*\nLantai terdalam: *${dn.maxFloor || 0}*\nMonster kalah: ${dn.kills || 0} • Bos kalah: ${dn.bossKills || 0}\n\nDungeon dimainkan langsung di game (real-time) — dari WA kamu bisa pantau progresnya di sini.`);
      return true;
    }
    case 'kontes': {
      if (sisa) { await antreAksi(kirim, playerId, 'kontes', { item: String(sisa).toLowerCase() }, `Serahkan ${sisa} ke kontes`); return true; }
      const { save: svKt } = await bacaProfil(playerId);
      const kp = (svKt.g100 && typeof svKt.g100 === 'object' && svKt.g100.kp141) || {};
      await kirim(`🏆 *KONTES PANEN*\nIkut: ${kp.ikut || 0}× • Juara: ${kp.juara || 0}× • Podium: ${kp.podium || 0}×\n\nSerahkan hasil tani terbaikmu pas Festival Panen: *kebun kontes <nama tanaman>*`);
      return true;
    }
    case 'kasus': {
      if (sisa) { await antreAksi(kirim, playerId, 'kasus_tuduh', { suspect: String(sisa) }, `Tuduh ${sisa}`); return true; }
      const { save: svKs } = await bacaProfil(playerId);
      const ks = (svKs.g100 && typeof svKs.g100 === 'object' && svKs.g100.kasus139) || {};
      await kirim(`🔍 *KASUS MISTERI DESA*\nKasus terpecahkan: ${ks.solvedTotal || 0} (sempurna: ${ks.perfectTotal || 0})\nSisa kesempatan pekan ini: ${ks.tries !== undefined ? ks.tries : '-'}\n\nKumpulkan petunjuk di game, lalu tuduh: *kebun kasus <nama tersangka>*`);
      return true;
    }
    case 'craft': {
      if (!sisa) { await kirim('🔨 Mau buat apa? Contoh: *kebun craft pagar bambu* • *kebun craft pil qi 3* (nama resep sesuai Bengkel/Crafting di game)'); return true; }
      const bagianC = String(sisa).trim().split(/\s+/);
      const qtyC = /^\d+$/.test(bagianC[bagianC.length - 1]) && bagianC.length > 1 ? Number(bagianC.pop()) : 1;
      await antreAksi(kirim, playerId, 'craft', { recipe: bagianC.join(' ').toLowerCase(), qty: qtyC }, `Craft ${bagianC.join(' ')} ×${qtyC}`);
      return true;
    }
    case 'pencapaian': {
      const { save: svA } = await bacaProfil(playerId);
      const ach = (svA.g100 && typeof svA.g100 === 'object' && svA.g100.ach) || {};
      const jumlah = Object.values(ach).filter((v) => v).length;
      await kirim(`🎖️ *PENCAPAIAN*\nKamu sudah membuka *${jumlah} pencapaian*.\nGelar aktif: ${svA.title || '-'}\n\nDaftar lengkapnya ada di panel Pencapaian dalam game ya.`);
      return true;
    }
    case 'perang': {
      if (sisa === 'benteng') { await antreAksi(kirim, playerId, 'perang_serang', { mode: 'benteng' }, 'Serang benteng'); return true; }
      if (sisa === 'duel') { await antreAksi(kirim, playerId, 'perang_serang', { mode: 'duel' }, 'Duel penjaga panji'); return true; }
      await kirim('⚔️ *PERANG SERIKAT*\n• *kebun perang benteng* — serang benteng lawan\n• *kebun perang duel* — duel penjaga panji (dilanjutkan di panel Serikat)\nHanya bisa pas fase perang & selama jatah aksimu masih ada — aturan asli game.');
      return true;
    }
    case 'ganti': {
      const bagianG = String(sisa || '').trim().split(/\s+/);
      const jenisG = (bagianG[0] || '').toLowerCase();
      const namaG = bagianG.slice(1).join(' ');
      if ((jenisG !== 'kostum' && jenisG !== 'topi') || !namaG) { await kirim('👕 Contoh: *kebun ganti kostum hanfu* • *kebun ganti topi santa* (hanya yang sudah kamu miliki)'); return true; }
      await antreAksi(kirim, playerId, 'ganti', { jenis: jenisG, nama: namaG.toLowerCase() }, `Ganti ${jenisG} ${namaG}`);
      return true;
    }
    case 'ekspedisi': {
      const bE = String(sisa || '').trim().split(/\s+/).filter(Boolean);
      if (bE[0] === 'dungeon' && /^\d+$/.test(bE[1] || '')) { await antreAksi(kirim, playerId, 'ekspedisi_dungeon', { lantai: Number(bE[1]) }, `Ekspedisi dungeon s/d lantai ${bE[1]}`); return true; }
      if (bE[0] === 'ambil' && bE[1] === 'kapal') { await antreAksi(kirim, playerId, 'ekspedisi_kapal_ambil', {}, 'Ambil hasil ekspedisi kapal'); return true; }
      if (bE[0] === 'ambil') { await antreAksi(kirim, playerId, 'ekspedisi_ambil', {}, 'Ambil hasil ekspedisi dungeon'); return true; }
      if (bE[0] === 'kapal' && bE.length > 1) { await antreAksi(kirim, playerId, 'ekspedisi_kapal', { pulau: bE.slice(1).join(' ').toLowerCase() }, `Ekspedisi kapal ke ${bE.slice(1).join(' ')}`); return true; }
      await kirim('🧭 *EKSPEDISI*\n• *kebun ekspedisi dungeon <lantai>* — kirim ekspedisi dungeon\n• *kebun ekspedisi ambil* — klaim hasil dungeon\n• *kebun ekspedisi kapal <nama pulau>* — kirim perahu (pulau yang sudah pernah dikunjungi)\n• *kebun ekspedisi ambil kapal* — klaim hasil kapal');
      return true;
    }
    case 'denah': {
      if (!sisa) { await kirim('🏠 Terapkan preset denah rumah: *kebun denah 1* (Keluarga Hangat) • *kebun denah 2* (Paviliun Cendekia) • *kebun denah 3* (Aula Pendekar)\nBahan dicek & dipotong persis aturan denah di web.'); return true; }
      await antreAksi(kirim, playerId, 'denah', { preset: String(sisa).toLowerCase() }, `Terapkan denah ${sisa}`);
      return true;
    }
    case 'upeti': await antreAksi(kirim, playerId, 'upeti', {}, 'Klaim upeti'); return true;
    case 'mancing': await mulaiMancing(kirim, nomor, playerId); return true;
    case 'tarik': await tarikMancing(kirim, nomor, playerId); return true;
    case 'kultivasi': {
      const terakhir = cooldownKultivasi.get(nomor) || 0;
      const sisaCd = 60000 - (Date.now() - terakhir);
      if (sisaCd > 0) {
        await kirim(`🧘 Kamu masih menenangkan Qi... tunggu *${Math.ceil(sisaCd / 1000)} detik* lagi ya.`);
        return true;
      }
      cooldownKultivasi.set(nomor, Date.now());
      const qi = acak(5, 15);
      await setorInbox(playerId, { kind: 'qi', amount: qi });
      await kirim(`🧘 *MEDITASI SELESAI*\nKamu bermeditasi dengan tenang di bawah pohon desa...\n✨ Qi bertambah *+${qi}* — disetor ke game, masuk pas kamu buka game.\n_(Jeda kultivasi: 60 detik)_`);
      return true;
    }
    case 'klaim': {
      const inbox = await get(`waInbox/${playerId}`);
      const jumlah = inbox ? Object.keys(inbox).length : 0;
      if (!jumlah) await kirim('🎁 Belum ada hadiah WA yang menunggu. Main *kebun mancing* atau *kebun kultivasi* dulu yuk!');
      else await kirim(`🎁 Ada *${jumlah} hadiah* dari WA yang menunggu diklaim game. Buka versi web sebentar — hadiahnya masuk otomatis! ✨`);
      return true;
    }
    case 'online': {
      const semua = await get('profiles');
      const sekarang = Date.now();
      const aktif = Object.values(semua || {}).filter((p) => p && p.lastSeen && sekarang - Number(p.lastSeen) <= 120000);
      if (!aktif.length) { await kirim('🌙 Belum ada pemain lain yang online detik ini. Kamu termasuk yang paling rajin! 💪'); return true; }
      const nama = aktif.slice(0, 10).map((p) => `• ${p.name || 'Pemain'}`).join('\n');
      await kirim(`🟢 *${aktif.length} pemain online* sekarang:\n${nama}`);
      return true;
    }
    case 'peringkat': {
      const semua = await get('profiles');
      const daftar = Object.values(semua || {})
        .filter((p) => p && (p.name || p.level !== undefined))
        .sort((a, b) => {
          const lv = Number(b.level || 0) - Number(a.level || 0);
          if (lv !== 0) return lv;
          return Number(b.coins || b.coin || 0) - Number(a.coins || a.coin || 0);
        })
        .slice(0, 10);
      if (!daftar.length) { await kirim('🏆 Peringkat belum tersedia.'); return true; }
      const baris = daftar.map((p, i) => `${i + 1}. *${p.name || 'Pemain'}* — Lv.${p.level || '-'} • ${fmt(p.coins ?? p.coin ?? 0)} koin`).join('\n');
      await kirim(`🏆 *10 PEMAIN TERATAS*\n${baris}`);
      return true;
    }
    case 'tower': {
      // v15: Tower Langit (fitur game PATCH 165). Info = baca rekor dari save;
      // naik = antrean tower_ekspedisi (diterapkan game, PATCH 171).
      if ((sisa || '').toLowerCase() === 'naik') {
        await antreAksi(kirim, playerId, 'tower_ekspedisi', {}, 'Ekspedisi Tower Langit');
        return true;
      }
      const { save } = await bacaProfil(playerId);
      const sky = (save && save.g100 && save.g100.sky165) || null;
      if (!sky) {
        await kirim('🗼 *TOWER LANGIT*\nKamu belum pernah naik Tower Langit. Masuk dari game → panel *Gerbang Dungeon* → Tower Langit (99 lantai, bos tiap 10 lantai).\n\nAtau coba ekspedisi otomatis dari sini: *kebun tower naik*');
        return true;
      }
      const lantai = sky.maxFloor ?? sky.best ?? sky.lantai ?? sky.floor ?? 0;
      const ekstra = [];
      if (sky.runs != null) ekstra.push(`Ekspedisi/percobaan: ${sky.runs}`);
      if (sky.bossKills != null) ekstra.push(`Bos tumbang: ${sky.bossKills}`);
      await kirim(`🗼 *TOWER LANGIT*\nRekor lantai tertinggi: *${lantai}* / 99${ekstra.length ? `\n${ekstra.join('\n')}` : ''}\n\nNaik lagi: main dari game (Gerbang Dungeon) atau ekspedisi otomatis: *kebun tower naik*`);
      return true;
    }
    case 'sambung':
    case 'link': {
      await lakukanSambung(kirim, nomor, sisa);
      return true;
    }
    case 'putus': {
      const akun = await akunSaya(nomor);
      if (!akun) { await kirim('ℹ️ Nomor ini memang belum tersambung ke akun Kebun mana pun.'); return true; }
      await del(`waLinks/${nomor}`).catch(() => {});
      await kirim(`🔌 *Sambungan diputus.* Nomor ini tidak lagi terhubung ke *${akun.name || akun.playerId}*.\nSambung lagi kapan pun: buka game → Sambung WhatsApp → kirim *sambung <kode>*.`);
      return true;
    }
    case 'rumah': {
      const { profil, save } = await bacaProfil(playerId);
      if (!save) { await kirim('🏠 Data rumahmu belum terbaca. Buka game-nya bentar ya.'); return true; }
      const tahap = profil && profil.houseStage != null ? profil.houseStage : null;
      const punya = !!(save.g100 && save.g100.ach && save.g100.ach.rumah1);
      if (!punya && !tahap) { await kirim('🏠 Kamu belum punya rumah. Klaim kavling & bangun rumah dari dalam game ya — beberapa fitur (warung dll.) baru kebuka sesudah rumah tahap 2.'); return true; }
      await kirim(`🏠 *RUMAHMU*\nTahap rumah: *${tahap != null ? tahap : '?'}*${tahap != null && tahap < 2 ? '\nNaikkan ke tahap 2 buat membuka warung & fitur lanjutan — bangunnya dari dalam game ya.' : ''}\nDenah & interior diatur dari dalam game.`);
      return true;
    }
    case 'teleport':
    case 'pindah': {
      const tujuan = (sisa || '').trim();
      if (!tujuan) {
        await kirim('🧭 *TELEPORT*\nKetik *kebun teleport <tujuan>* — contoh: *kebun teleport luoyang*.\nTujuan umum: desa awal, luoyang, jianye, chengdu, pelabuhan.\nDaerah yang belum kebuka di game tetap terkunci — WA mengikuti aturan web.');
        return true;
      }
      await antreAksi(kirim, playerId, 'teleport', { tujuan }, `Teleport ke ${tujuan}`);
      return true;
    }
    case 'masak': {
      const bagian = sisa.split(/\s+/).filter(Boolean);
      if (!bagian.length) { await kirim('🍳 *MASAK*\nKetik *kebun masak <nama resep> [jumlah]* — contoh: *kebun masak nasi kepal 2*.\nResep & bahan mengikuti game persis; yang belum kebuka ditolak ramah kok.'); return true; }
      let qty = 1; const akhir = bagian[bagian.length - 1];
      if (/^\d+$/.test(akhir) && bagian.length > 1) { qty = Math.max(1, parseInt(akhir, 10)); bagian.pop(); }
      await antreAksi(kirim, playerId, 'masak', { resep: bagian.join(' '), qty }, `Masak ${bagian.join(' ')}`);
      return true;
    }
    case 'pil': {
      const qty = Math.max(1, parseInt(sisa, 10) || 1);
      await antreAksi(kirim, playerId, 'pil', { qty }, 'Membuat Pil Qi di Tungku Pil');
      return true;
    }
    case 'investasi': {
      const b = sisa.split(/\s+/).filter(Boolean);
      if (b.length >= 2 && (b[0] === 'beli' || b[0] === 'jual')) {
        const qty = Math.max(1, parseInt(b[1], 10) || 1);
        await antreAksi(kirim, playerId, 'investasi', { aksi: b[0], qty }, `Investasi ${b[0]}`);
        return true;
      }
      await kirim('📈 *INVESTASI*\nBeli: *kebun investasi beli <jumlah>* • Jual: *kebun investasi jual <jumlah>*\nHarga & aturan mengikuti Bank & Investasi di game persis.');
      return true;
    }
    case 'pasar': {
      const b = sisa.split(/\s+/).filter(Boolean);
      if (b.length >= 2 && b[0] === 'beli') {
        await antreAksi(kirim, playerId, 'pasar_beli', { listing: b.slice(1).join(' ') }, 'Beli dari Pasar Pemain');
        return true;
      }
      await kirim('🏪 *PASAR PEMAIN*\nBuat beli barang pemain lain: *kebun pasar beli <nama barang>*\nDaftar lengkap & harga tampil di Pasar Pemain dalam game; pembelian diproses game lewat jalur aman (escrow).');
      return true;
    }
    case 'auto': {
      if ((sisa || '') === 'beli') { await antreAksi(kirim, playerId, 'auto_beli', {}, 'Beli Auto Fishing'); return true; }
      await kirim('🎣 *AUTO FISHING*\nFitur mancing otomatis permanen (750 koin, syarat misi nelayan dari game). Beli dari sini: *kebun auto beli*');
      return true;
    }
    case 'kado': {
      const b = sisa.split(/\s+/).filter(Boolean);
      if (b.length < 2) { await kirim('🎁 *KIRIM KADO*\nKetik *kebun kado <nama pemain> <nama barang> [jumlah]* — contoh: *kebun kado Budi apel 3*'); return true; }
      let qty = 1; const akhir = b[b.length - 1];
      if (/^\d+$/.test(akhir) && b.length > 2) { qty = Math.max(1, parseInt(akhir, 10)); b.pop(); }
      const ke = b[0]; const item = b.slice(1).join(' ');
      await antreAksi(kirim, playerId, 'kado', { ke, item, qty }, `Kirim kado ke ${ke}`);
      return true;
    }
    case 'surat': {
      const b = sisa.split(/\s+/).filter(Boolean);
      if (b.length < 2) { await kirim('✉️ *KIRIM SURAT*\nKetik *kebun surat <nama pemain> <isi pesan>* — contoh: *kebun surat Budi halo, main bareng yuk!*'); return true; }
      const ke = b[0]; const pesan = b.slice(1).join(' ').slice(0, 300);
      await antreAksi(kirim, playerId, 'surat', { ke, pesan }, `Kirim surat ke ${ke}`);
      return true;
    }
    case 'lamar': {
      const nama = (sisa || '').trim();
      if (!nama) { await kirim('💍 *LAMAR*\nKetik *kebun lamar <nama>* — syarat & biaya mengikuti game persis.'); return true; }
      await antreAksi(kirim, playerId, 'lamar', { nama }, `Melamar ${nama}`);
      return true;
    }
    case 'cerai': {
      await antreAksi(kirim, playerId, 'cerai', {}, 'Cerai');
      return true;
    }
    case 'lokasi': {
      const { save: svL } = await bacaProfil(playerId);
      const px = svL && (svL.x != null ? svL.x : (svL.pos && svL.pos.x));
      const py = svL && (svL.y != null ? svL.y : (svL.pos && svL.pos.y));
      if (px == null || py == null) { await kirim('📍 Posisi terakhir kamu belum terbaca dari data game. Buka game-nya bentar ya.'); return true; }
      await kirim(`📍 *POSISI TERAKHIR*\nPetak ±(${Math.round(px / 40)}, ${Math.round(py / 40)})\nPindah cepat: *kebun teleport <tujuan>*`);
      return true;
    }
    case 'acara': {
      const ev = await get('adminEvent125');
      if (!ev || !ev.active) { await kirim('🎉 Belum ada acara yang lagi jalan. Tunggu pengumuman dari admin ya!'); return true; }
      let teks = '🎉 *ACARA LAGI JALAN!*\n';
      if (ev.banner && ev.banner.text) {
        if (ev.banner.title) teks += `\n*${ev.banner.title}*\n`;
        teks += `${ev.banner.text}\n`;
      }
      if (ev.buffs && typeof ev.buffs === 'object') {
        const buffAktif = Object.keys(ev.buffs).filter((k) => {
          const b = ev.buffs[k];
          return b && (!b.until || Number(b.until) > Date.now());
        });
        if (buffAktif.length) teks += `\n✨ Buff aktif: ${buffAktif.join(', ')}`;
      }
      await kirim(teks.trim());
      return true;
    }
    case 'cuaca':
    case 'musim': {
      const meta = await get('meta').catch(() => null);
      const { save } = await bacaProfil(playerId);
      const cuaca = ambil(meta, ['cuaca', 'weather'], ambil(save, ['cuaca', 'weather'], null));
      const musim = ambil(meta, ['musim', 'season'], ambil(save, ['musim', 'season'], null));
      if (!cuaca && !musim) { await kirim('🌦️ Info cuaca/musim belum tersedia dari data game saat ini. Cek langsung di versi web ya!'); return true; }
      await kirim(`🌦️ *CUACA & MUSIM*\nCuaca: ${cuaca || '-'}\nMusim: ${musim || '-'}`);
      return true;
    }
    case 'pulang': {
      await antreAksi(kirim, playerId, 'teleport', { tujuan: 'pulang' }, 'Teleport pulang');
      return true;
    }
    case 'peta': {
      await kirim('🧭 *PETA & TUJUAN TELEPORT*\n• desa awal • luoyang • jianye • chengdu • pelabuhan samudra • pulang (kembali ke rumah/spawn)\nKetik *kebun teleport <tujuan>*. Daerah terkunci mengikuti aturan web.');
      return true;
    }
    case 'profilku': {
      const { profil: pf2, save: sv2 } = await bacaProfil(playerId);
      await kirim(`👤 *${pf2.name || 'Pemain'}*\nLevel: ${pf2.level ?? sv2.level ?? '?'} • Faksi: ${pf2.faction || '-'}\nGelar: ${sv2.title || pf2.title || 'Warga Baru'}\nKoin: ${fmt(sv2.coins || 0)} • Energi: ${sv2.energy ?? '?'}`);
      return true;
    }
    case 'energi': {
      const { save: svE } = await bacaProfil(playerId);
      await kirim(`⚡ Energi kamu: *${svE.energy ?? '?'}*\nRegen +1/menit saat terjaga; tidur memulihkan jauh lebih cepat.`);
      return true;
    }
    case 'level': {
      const { profil: pfL, save: svL2 } = await bacaProfil(playerId);
      await kirim(`⭐ Level kamu: *${pfL.level ?? svL2.level ?? '?'}* (maks prestise di Lv.30)`);
      return true;
    }
    case 'qi': {
      const { save: svQ } = await bacaProfil(playerId);
      const c = svQ.cult || {};
      await kirim(`☯️ *KULTIVASI*\nQi: ${fmt(c.qi || 0)} • Alam: ${(c.realm ?? 0) + 1} dari 9\nMeditasi dari WA: *kebun kultivasi*`);
      return true;
    }
    case 'gelar': {
      const { save: svG } = await bacaProfil(playerId);
      await kirim(`🎖️ Gelarmu saat ini: *${svG.title || svG.tempTitle || 'Warga Baru'}*\nGelar lain didapat dari pencapaian, kontes & event di game.`);
      return true;
    }
    case 'faksi': {
      const { profil: pfF } = await bacaProfil(playerId);
      await kirim(`🏳️ Faksimu: *${pfF.faction || 'belum memilih'}*\nUtara=Wei • Timur=Shu • Barat=Wu. Ganti faksi permanen cuma 1x dari dalam game.`);
      return true;
    }
    case 'statistik':
    case 'rekor': {
      const { save: svS } = await bacaProfil(playerId);
      const d = svS.dun || {}; const sky = (svS.g100 && svS.g100.sky165) || {};
      await kirim(`📊 *STATISTIKMU*\nDungeon: lantai ${d.maxFloor || 0}, bunuh ${d.kills || 0}, bos ${d.bossKills || 0}\nTower Langit: rekor ${sky.maxFloor ?? sky.best ?? 0}/99\nKoin: ${fmt(svS.coins || 0)} • Level: ${svS.level || '?'}`);
      return true;
    }
    case 'benih': {
      const { save: svB } = await bacaProfil(playerId);
      const sd = svB.seeds || {}; const keys = Object.keys(sd).filter((k) => sd[k] > 0);
      await kirim(keys.length ? `🌰 *BENIH DI TAS*\n${keys.map((k) => `• ${k}: ${sd[k]}`).join('\n')}` : '🌰 Benihmu kosong. Beli di toko: *kebun beli <nama benih>*');
      return true;
    }
    case 'barang': {
      const { save: svBr } = await bacaProfil(playerId);
      const bag = svBr.bag || {}; const keys = Object.keys(bag).filter((k) => bag[k] > 0);
      await kirim(keys.length ? `🎒 *BARANG DI TAS*\n${keys.slice(0, 30).map((k) => `• ${k}: ${bag[k]}`).join('\n')}${keys.length > 30 ? `\n…dan ${keys.length - 30} lagi` : ''}` : '🎒 Tasmu kosong.');
      return true;
    }
    case 'ikan': {
      const { save: svI } = await bacaProfil(playerId);
      const dex = (svI.g100 && svI.g100.fishDex) || {};
      const n = Object.keys(dex).length;
      await kirim(`🐟 *KOLEKSI IKAN*\nSudah tercatat: *${n}* jenis di dex mancing.\nMancing dari WA: *kebun mancing* — ikannya ASLI game & masuk tas.`);
      return true;
    }
    case 'gudang': {
      const { save: svGd } = await bacaProfil(playerId);
      const biz = svGd.biz126 || {}; const keys = Object.keys(biz);
      if (!keys.length) { await kirim('🏭 Belum ada gedung bisnis. Bangun dari kavling di game ya.'); return true; }
      await kirim(`🏭 *GUDANG BISNIS*\n${keys.map((k) => `• ${k}: tersimpan ${fmt(biz[k].stored || 0)}`).join('\n')}\nAmbil hasil: *kebun ambil*`);
      return true;
    }
    case 'anggota': {
      const { save: svA } = await bacaProfil(playerId);
      const g = svA.g100 && svA.g100.guild;
      if (!g) { await kirim('🛡️ Kamu belum berserikat. Gabung dari Balai Desa di game ya.'); return true; }
      await kirim(`🛡️ *SERIKATMU*\n${typeof g === 'object' ? (g.name || JSON.stringify(g).slice(0, 80)) : g}\nInfo lengkap & perang: *kebun serikat* / *kebun perang benteng*`);
      return true;
    }
    case 'absen': {
      const { save: svAb } = await bacaProfil(playerId);
      const lg = svAb.g100 && svAb.g100.p35 && svAb.g100.p35.login;
      await kirim(`📅 *LOGIN BERUNTUN*\nStreak: *${lg ? lg.streak || 0 : 0} hari*\nKlaim hari ini: *kebun harian*`);
      return true;
    }
    case 'hadiah': {
      const inbox = await get(`waInbox/${playerId}`);
      const jumlah = inbox ? Object.keys(inbox).length : 0;
      await kirim(jumlah ? `🎁 Ada *${jumlah} hadiah* menunggu — buka game sebentar, masuk otomatis!` : '🎁 Kotak hadiah WA kosong. Coba *kebun mancing* / *kebun dadu* / *kebun roda*!');
      return true;
    }
    case 'simpanan': {
      const { save: svSi } = await bacaProfil(playerId);
      const bank = (svSi.g100 && svSi.g100.bank) || {};
      await kirim(`💰 *SIMPANANMU*\nDi tangan: ${fmt(svSi.coins || 0)} koin\nDi bank: ${fmt(bank.bal || 0)} koin\nKelola: *kebun bank* • *kebun investasi*`);
      return true;
    }
    case 'cari':
    case 'lihat': {
      const nama = (sisa || '').trim().toLowerCase();
      if (!nama) { await kirim('🔎 Ketik *kebun cari <nama pemain>*'); return true; }
      const semua = await get('profiles');
      const cocok = Object.values(semua || {}).filter((p) => p && p.name && String(p.name).toLowerCase().includes(nama) && !String(p.name).startsWith('__suite__')).slice(0, 5);
      if (!cocok.length) { await kirim(`🔎 Pemain *${sisa}* tidak ketemu.`); return true; }
      await kirim(`🔎 *HASIL CARI*\n${cocok.map((p) => `• *${p.name}* — Lv.${p.level || '?'} ${p.faction || ''} • ${fmt(p.coins || 0)} koin`).join('\n')}`);
      return true;
    }
    case 'warga': {
      const semua = await get('profiles');
      const arr = Object.values(semua || {}).filter((p) => p && p.name && !String(p.name).startsWith('__suite__')).sort((a, b) => (b.joinedAt || 0) - (a.joinedAt || 0)).slice(0, 10);
      await kirim(`🧑‍🌾 *WARGA TERBARU*\n${arr.map((p) => `• ${p.name} (Lv.${p.level || 1})`).join('\n')}`);
      return true;
    }
    case 'teman': {
      const semua = await get('profiles');
      const kini = Date.now();
      const arr = Object.values(semua || {}).filter((p) => p && p.name && p.lastSeen && kini - p.lastSeen < 15 * 60 * 1000).slice(0, 15);
      await kirim(arr.length ? `🟢 *LAGI ONLINE*\n${arr.map((p) => `• ${p.name}`).join('\n')}` : '⚪ Belum ada yang online 15 menit terakhir. Ajak di grup yuk!');
      return true;
    }
    case 'top': {
      const jenis = (sisa || '').toLowerCase();
      if (!jenis) { await kirim('🏆 Pilih: *kebun top koin* • *kebun top level* • *kebun top tower* • atau *kebun peringkat*'); return true; }
      const semua = await get('profiles');
      const arr = Object.values(semua || {}).filter((p) => p && p.name && !String(p.name).startsWith('__suite__'));
      let urut, label, ambil;
      if (jenis === 'koin') { urut = (a, b) => (b.coins || 0) - (a.coins || 0); label = 'TOP KOIN'; ambil = (p) => `${fmt(p.coins || 0)} koin`; }
      else if (jenis === 'level') { urut = (a, b) => (b.level || 0) - (a.level || 0); label = 'TOP LEVEL'; ambil = (p) => `Lv.${p.level || 1}`; }
      else if (jenis === 'tower') { urut = (a, b) => (b.sky || b.tower || 0) - (a.sky || a.tower || 0); label = 'TOP TOWER'; ambil = (p) => `Lt.${p.sky || p.tower || 0}`; }
      else { await kirim('🏆 Jenis top: koin / level / tower'); return true; }
      const top10 = arr.sort(urut).slice(0, 10);
      await kirim(`🏆 *${label}*\n${top10.map((p, i) => `${i + 1}. *${p.name}* — ${ambil(p)}`).join('\n')}`);
      return true;
    }
    case 'pamer': {
      const { profil: pfP, save: svP } = await bacaProfil(playerId);
      await kirim(`🌾 *${pfP.name || 'Pemain'}* — Kebun Tiga Kerajaan\nLv.${pfP.level || svP.level || 1} ${pfP.faction || ''} • ${fmt(svP.coins || 0)} koin\nMain juga yuk: https://www.thedynastyadventure.web.id/`);
      return true;
    }
    case 'undang': {
      await kirim('💌 *UNDANG TEMAN*\nSalin & kirim ke temanmu:\n\nMain Kebun Tiga Kerajaan bareng aku! Bertani, mancing, dungeon & tower — bisa main dari WA juga 🌾\nhttps://www.thedynastyadventure.web.id/');
      return true;
    }
    case 'grup': {
      await kirim('👥 Grup WA komunitas Kebun: https://chat.whatsapp.com/FzSSUQevJ9yAzhPAyBSKkt');
      return true;
    }
    case 'npc': {
      await kirim('🧙 *NPC PENTING*\n• Penambang Tua — tiket dungeon permanen & info tambang\n• Kapten Bahari — ekspedisi kepulauan (Pelabuhan Samudra)\n• Chef Maior — koki master (update besok!)\n• Nelayan — misi Auto Fishing\nNgobrolnya langsung di game ya.');
      return true;
    }
    case 'harga': {
      await kirim('💹 *HARGA*\nHarga jual/beli persis mengikuti game & bisa berubah oleh event (buff Jual Mahal). Cek angka pastinya di toko/pasar dalam game; jual dari WA: *kebun jual <nama>*');
      return true;
    }
    case 'resep': {
      await kirim('📖 *RESEP*\nDaftar resep lengkap ada di panel Resep & Crafting dalam game. Dari WA: *kebun craft <resep>* buat barang, *kebun masak <resep>* buat makanan.');
      return true;
    }
    case 'saran': {
      const teksS = (sisa || '').trim();
      if (!teksS) { await kirim('💡 Ketik *kebun saran <isi saranmu>*'); return true; }
      await post('feedback', { cat: 'Kritik & Saran', text: teksS.slice(0, 500), from: 'wa', nomor, playerId, ts: Date.now() });
      await kirim('💡 Saranmu sudah diteruskan ke pengembang. Makasih banyak! 🙏');
      return true;
    }
    case 'lapor': {
      const teksL = (sisa || '').trim();
      if (!teksL) { await kirim('🐛 Ketik *kebun lapor <isi laporan bug>*'); return true; }
      await post('feedback', { cat: 'Lapor Bug', text: teksL.slice(0, 500), from: 'wa', nomor, playerId, ts: Date.now() });
      await kirim('🐛 Laporan bug-mu sudah dicatat. Makasih laporannya! 🙏');
      return true;
    }
    case 'versi': {
      await kirim('🧩 Bot WA Kebun v20 • Game: Versi 2 (Patch 174) • Web = acuan utama, WA = ekstensi.');
      return true;
    }
    case 'tentang': {
      await kirim('🌾 *KEBUN TIGA KERAJAAN*\nGame bertani cozy era Tiga Kerajaan: berkebun, mancing, masak, dungeon, Tower Langit 99 lantai, kultivasi 9 alam.\nMoto: "Dream it, play it, send me Your dreams" ✨');
      return true;
    }
    case 'ping': {
      await kirim('🏓 Pong! Bot Kebun aktif & nyambung ke game.');
      return true;
    }
    case 'waktu': {
      const el = (Date.now() - 1767225600000) * 4;
      const hari = Math.floor(el / 86400000);
      const jam = Math.floor((el % 86400000) / 3600000);
      const mnt = Math.floor((el % 3600000) / 60000);
      await kirim(`🕰️ *WAKTU GAME*\nHari ke-${hari} • pukul ${String(jam).padStart(2, '0')}:${String(mnt).padStart(2, '0')} (waktu game jalan 4x lebih cepat)`);
      return true;
    }
    case 'dadu': {
      if (await miniSudah(nomor, 'dadu')) { await kirim('🎲 Dadu hadiah cuma 1x sehari. Besok lagi ya!'); return true; }
      const mata = 1 + Math.floor(Math.random() * 6);
      await miniTandai(nomor, 'dadu');
      await kirim(`🎲 Dadumu: *${mata}*`);
      if (mata >= 5) await hadiahMini(kirim, playerId, 50, 'dadu');
      else await kirim('Belum beruntung — hadiah koin cuma buat mata 5-6. Besok coba lagi!');
      return true;
    }
    case 'koin': {
      const tebak = (sisa || '').toLowerCase();
      if (tebak !== 'kepala' && tebak !== 'ekor') { await kirim('🪙 Ketik *kebun koin kepala* atau *kebun koin ekor*'); return true; }
      if (await miniSudah(nomor, 'koin')) { await kirim('🪙 Lempar koin hadiah cuma 1x sehari.'); return true; }
      await miniTandai(nomor, 'koin');
      const hasil = Math.random() < 0.5 ? 'kepala' : 'ekor';
      await kirim(`🪙 Koinnya jatuh: *${hasil}*`);
      if (hasil === tebak) await hadiahMini(kirim, playerId, 40, 'lempar koin');
      else await kirim('Meleset! Besok coba lagi ya.');
      return true;
    }
    case 'tebak': {
      const n = parseInt(sisa, 10);
      if (!n || n < 1 || n > 10) { await kirim('🔢 Ketik *kebun tebak <1-10>*'); return true; }
      if (await miniSudah(nomor, 'tebak')) { await kirim('🔢 Tebak angka hadiah cuma 1x sehari.'); return true; }
      await miniTandai(nomor, 'tebak');
      const target = 1 + Math.floor(Math.random() * 10);
      await kirim(`🔢 Angka rahasianya: *${target}* (tebakanmu ${n})`);
      if (target === n) await hadiahMini(kirim, playerId, 100, 'tebak angka');
      else await kirim('Belum tepat. Besok lagi!');
      return true;
    }
    case 'bgt': {
      const pilih = (sisa || '').toLowerCase();
      if (!['batu', 'gunting', 'kertas'].includes(pilih)) { await kirim('✊ Ketik *kebun bgt batu/gunting/kertas*'); return true; }
      const botPilih = ['batu', 'gunting', 'kertas'][Math.floor(Math.random() * 3)];
      const menang = (pilih === 'batu' && botPilih === 'gunting') || (pilih === 'gunting' && botPilih === 'kertas') || (pilih === 'kertas' && botPilih === 'batu');
      await kirim(`✊ Kamu: *${pilih}* vs Bot: *${botPilih}* — ${pilih === botPilih ? 'SERI!' : menang ? 'KAMU MENANG! 🎉' : 'Bot menang, coba lagi!'}`);
      return true;
    }
    case 'slot': {
      if (await miniSudah(nomor, 'slot')) { await kirim('🎰 Slot hadiah cuma 1x sehari.'); return true; }
      await miniTandai(nomor, 'slot');
      const sym = ['🍒', '🍋', '🍇', '⭐', '💎'];
      const r = [0, 0, 0].map(() => sym[Math.floor(Math.random() * sym.length)]);
      await kirim(`🎰 ${r.join(' ')}`);
      if (r[0] === r[1] && r[1] === r[2]) await hadiahMini(kirim, playerId, 150, 'slot jackpot');
      else if (r[0] === r[1] || r[1] === r[2] || r[0] === r[2]) await hadiahMini(kirim, playerId, 30, 'slot');
      else await kirim('Belum hoki. Besok putar lagi!');
      return true;
    }
    case 'roda': {
      if (await miniSudah(nomor, 'roda')) { await kirim('🎡 Roda keberuntungan cuma 1x sehari.'); return true; }
      await miniTandai(nomor, 'roda');
      const hadiah = [10, 20, 30, 50, 75, 100, 200][Math.floor(Math.random() * 7)];
      await kirim(`🎡 Rodanya berhenti di...`);
      await hadiahMini(kirim, playerId, hadiah, 'roda keberuntungan');
      return true;
    }
    case 'hoki': {
      const daftar = ['🌟 Hari ini hoki besar buat panen!', '🍀 Keberuntungan mancing lagi tinggi.', '💰 Jualan bakal laris — buka warungmu!', '⚔️ Waktu bagus buat naik tower.', '🌧️ Hari tenang — cocok meditasi & kultivasi.', '🎁 Ada rezeki tak terduga hari ini.'];
      const idx = Math.abs([...nomor].reduce((a, c) => a + c.charCodeAt(0), 0) + hariIniWIB().length * 7) % daftar.length;
      await kirim(`🔮 *HOKI HARI INI*\n${daftar[idx]}`);
      return true;
    }
    case 'kuis': {
      const q = KUIS_BANK[Math.floor(Math.random() * KUIS_BANK.length)];
      sesiKuis.set(nomor, { j: q.j, exp: Date.now() + 120000 });
      await kirim(`🧠 *KUIS TIGA KERAJAAN*\n${q.t}\nJawab: *kebun jawab <jawaban>* (2 menit)`);
      return true;
    }
    case 'jawab': {
      const sk = sesiKuis.get(nomor);
      if (!sk || Date.now() > sk.exp) { await kirim('🧠 Belum ada kuis aktif / sudah lewat. Mulai: *kebun kuis*'); return true; }
      const jwb = (sisa || '').trim().toLowerCase();
      sesiKuis.delete(nomor);
      if (jwb === sk.j) { await kirim('🎉 *BENAR!*'); await hadiahMini(kirim, playerId, 60, 'kuis'); }
      else await kirim(`❌ Kurang tepat. Jawabannya: *${sk.j}*`);
      return true;
    }
    case 'tantangan': {
      if (await miniSudah(nomor, 'tantangan')) { await kirim('🎯 Tantangan harian sudah diambil. Besok lagi!'); return true; }
      await miniTandai(nomor, 'tantangan');
      const daftarT = ['Panen 5 tanaman hari ini', 'Jual barang apa pun 3x', 'Mancing sampai dapat ikan', 'Kunjungi 1 kota lain (teleport)', 'Nabung ke bank berapa pun'];
      const idx = Math.abs([...nomor].reduce((a, c) => a + c.charCodeAt(0), 0)) % daftarT.length;
      await kirim(`🎯 *TANTANGAN HARIANMU*\n${daftarT[idx]}\nSelesaikan di game/WA — semangat! (Hadiah kejutan menanti pemain aktif ✨)`);
      return true;
    }
    case 'kata': {
      const daftarK = ['"Dream it, play it, send me Your dreams."', '"Petani yang sabar panennya besar."', '"Tower tinggi dimulai dari lantai satu."', '"Kebun dirawat, rezeki mendekat."', '"Pendekar sejati pulang membawa panen."'];
      await kirim(`📜 ${daftarK[Math.floor(Math.random() * daftarK.length)]}`);
      return true;
    }
    case 'antrian': {
      const acts = await get(`waActions/${playerId}`);
      const pend = acts ? Object.entries(acts).filter(([, a]) => a && a.status === 'pending') : [];
      await kirim(pend.length ? `⏳ *ANTRIAN AKSIMU*\n${pend.map(([id, a]) => `• ${a.type} (id: ${id})`).join('\n')}\nBatalkan: *kebun batal <id>*\nAksi jalan pas kamu buka game (atau langsung bila type instan & kamu offline).` : '✅ Nggak ada aksi yang lagi antre.');
      return true;
    }
    case 'batal': {
      const id = (sisa || '').trim();
      if (!id) { await kirim('Ketik *kebun batal <id>* — id-nya lihat di *kebun antrian*'); return true; }
      const a = await get(`waActions/${playerId}/${id}`);
      if (!a || a.status !== 'pending') { await kirim('ℹ️ Aksi itu sudah jalan / tidak ditemukan.'); return true; }
      await del(`waActions/${playerId}/${id}`);
      await kirim(`🗑️ Aksi *${a.type}* dibatalkan.`);
      return true;
    }
    case 'riwayat': {
      const acts = await get(`waActions/${playerId}`);
      const arr = acts ? Object.values(acts).filter((a) => a && a.status !== 'pending').slice(-8).reverse() : [];
      await kirim(arr.length ? `📜 *RIWAYAT AKSI WA*\n${arr.map((a) => `• ${a.type}: ${a.status === 'done' ? '✅' : '❌'} ${a.result ? String(a.result).slice(0, 60) : ''}`).join('\n')}` : '📜 Belum ada riwayat aksi WA.');
      return true;
    }
    case 'jamrame': {
      const semua = await get('profiles');
      const kini = Date.now();
      const on = Object.values(semua || {}).filter((p) => p && p.lastSeen && kini - p.lastSeen < 15 * 60 * 1000).length;
      await kirim(`🔥 *JAM RAME*\nSekarang online: *${on}* pemain.\nJam paling rame biasanya sore-malam (15:00-21:00 WIB) — ajak temanmu main bareng di jam itu biar desa hidup!`);
      return true;
    }
    case 'kalender': {
      const ev = await get('adminEvent125');
      await kirim(`🗓️ *KALENDER DESA*\n${ev && ev.active ? '🎉 Lagi ada acara jalan — cek *kebun acara*!' : 'Belum ada acara aktif.'}\nRutin: Misi Harian (reset tiap hari), Kontes Panen Musiman, Kasus Misteri Mingguan, Pasar Malam Mingguan.`);
      return true;
    }
    case 'doa': {
      const daftarD = ['Semoga panenmu melimpah hari ini 🌾', 'Semoga tower-mu naik satu lantai lagi 🗼', 'Semoga ikan emas mau menggigit 🎣', 'Semoga warungmu laris manis 🏪', 'Semoga Qi-mu mengalir deras ☯️'];
      await kirim(`🙏 ${daftarD[Math.floor(Math.random() * daftarD.length)]}`);
      return true;
    }
    case 'pantun': {
      const daftarP = ['Pergi ke pasar membeli benih,\npulangnya mampir beli ketan.\nRajin menyiram janganlah letih,\npanen raya jadi kenyataan!', 'Ikan lele di dalam empang,\nkoi emas berenang tenang.\nMain Kebun hati pun senang,\nteman datang silih berganti datang.', 'Naik tower sampai ke awan,\nbos besar menghadang di tengah.\nJangan menyerah wahai kawan,\nVeteran Dynasty tak kenal lelah!'];
      await kirim(`🎤 *PANTUN*\n${daftarP[Math.floor(Math.random() * daftarP.length)]}`);
      return true;
    }
    case 'fakta': {
      const daftarF = ['Tiga Kerajaan: Wei, Shu & Wu bertarung sesudah runtuhnya Dinasti Han (220-280 M).', 'Zhuge Liang, ahli strategi Shu, dijuluki Naga Tidur.', 'Pertempuran Chibi (208 M) di Sungai Yangtze mengubah sejarah Tiga Kerajaan.', 'Guan Yu dihormati sebagai dewa perang & kesetiaan.', 'Cao Cao pendiri Wei juga penyair terkenal di zamannya.'];
      await kirim(`📚 *FAKTA TIGA KERAJAAN*\n${daftarF[Math.floor(Math.random() * daftarF.length)]}`);
      return true;
    }
    case 'motivasi': {
      const daftarM = ['"Dream it, play it, send me Your dreams."', '"Kalah sekali bukan akhir — tower masih 99 lantai."', '"Yang rajin login, yang panen duluan."', '"Game besar lahir dari pemain yang berani bermimpi."'];
      await kirim(`💪 ${daftarM[Math.floor(Math.random() * daftarM.length)]}`);
      return true;
    }
    case 'hitung': {
      const eks = (sisa || '').replace(/[^0-9+\-*/(). ]/g, '');
      if (!eks || eks.length > 40) { await kirim('🧮 Ketik *kebun hitung <soal>* — contoh: *kebun hitung 1500*3+250*'); return true; }
      try {
        const hasil = Function(`"use strict"; return (${eks})`)();
        await kirim(`🧮 ${eks} = *${Math.round(hasil * 100) / 100}*`);
      } catch (_) { await kirim('🧮 Soal hitungnya tidak valid.'); }
      return true;
    }
    case 'acak': {
      const m = (sisa || '').match(/(\d+)\s*-\s*(\d+)/);
      if (!m) { await kirim('🎲 Ketik *kebun acak <min>-<max>* — contoh: *kebun acak 1-100*'); return true; }
      const lo = parseInt(m[1], 10), hi = parseInt(m[2], 10);
      await kirim(`🎲 Angka acak ${lo}-${hi}: *${lo + Math.floor(Math.random() * (hi - lo + 1))}*`);
      return true;
    }
    case 'pilih': {
      const opsi = (sisa || '').split('/').map((x) => x.trim()).filter(Boolean);
      if (opsi.length < 2) { await kirim('🤔 Ketik *kebun pilih <a>/<b>/<c>*'); return true; }
      await kirim(`🤔 Bot memilih: *${opsi[Math.floor(Math.random() * opsi.length)]}*`);
      return true;
    }
    case 'nama': {
      const awal = ['Long', 'Yun', 'Feng', 'Xiao', 'Ming', 'Tian', 'Zhi', 'Han', 'Yu', 'Jin'];
      const akhir = ['wei', 'yun', 'long', 'feng', 'hao', 'jie', 'tao', 'bo', 'ning', 'rui'];
      await kirim(`🐉 Nama pendekar buatmu: *${awal[Math.floor(Math.random() * 10)]}${akhir[Math.floor(Math.random() * 10)]}*`);
      return true;
    }
    default:
      await kirim(`🤔 Perintah Kebun *${sub}* belum aku kenal. Ketik *kebun* buat lihat semua perintah ya.`);
      return true;
  }
}

/**
 * Titik masuk dari bot Dynasty. Dipanggil di handler pesan Bot PC SEBELUM
 * handleGameMessage. Mengembalikan true bila pesan adalah perintah Kebun
 * (sudah dibalas — jangan diteruskan ke handler Dynasty), false bila bukan.
 * Hanya chat pribadi; grup dibiarkan lewat ke handler Dynasty.
 */
const __idPernah = new Map();
function sudahDiproses(idMsg) {
  if (!idMsg) return false;
  const kini = Date.now();
  for (const [k, t] of __idPernah) if (kini - t > 120000) __idPernah.delete(k);
  if (__idPernah.has(idMsg)) return true;
  __idPernah.set(idMsg, kini);
  return false;
}

export async function handleKebunMessage(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid) return false;
    if (sudahDiproses(msg?.key?.id)) return true;
    // Chat pribadi: JID nomor biasa (@s.whatsapp.net) atau JID privasi baru
    // WhatsApp (@lid — nomor aslinya ada di remoteJidAlt).
    const pribadi = jid.endsWith('@s.whatsapp.net') || jid.endsWith('@lid');
    if (!pribadi) return false;
    if (msg?.key?.fromMe) return false;
    const m = msg.message;
    const rawText = m?.conversation || m?.extendedTextMessage?.text || '';
    if (!rawText.trim()) return false;
    const kata0 = rawText.trim().split(/\s+/)[0].toLowerCase().replace(/^[!/.#]/, '');
    if (kata0 !== 'kebun' && kata0 !== 'sambung' && kata0 !== 'link' && kata0 !== 'tarik') return false;
    const jidNomor = (jid.endsWith('@lid') && msg.key.remoteJidAlt) ? msg.key.remoteJidAlt : jid;
    const nomor = jidNomor.replace(/\D/g, '');
    console.log('[kebun-hook] perintah:', kata0, '| dari:', nomor);
    const kirim = async (teks) => {
      try { await sock.sendMessage(jid, { text: teks }); } catch (_) {}
    };
    kirim.jid = jid;
    SOCK_WA = sock;
    mulaiPengawas();
    const hasil = await prosesKebun(kirim, nomor, rawText);
    return hasil !== false;
  } catch (err) {
    console.error('[kebun-hook] error:', err && err.message ? err.message : err);
    try {
      await sock.sendMessage(msg.key.remoteJid, { text: '😅 Waduh, ada gangguan sebentar di modul Kebun. Coba lagi ya!' });
    } catch (_) {}
    return true;
  }
}
