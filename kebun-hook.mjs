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
//   tarik                     — (saat sesi mancing aktif) tarik kail
//
// ATURAN KEAMANAN: modul ini TIDAK PERNAH menulis node saves/profiles.
// Menulis hanya ke waLinks, waInbox, waActions (+ hapus waLinkCodes).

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
        const entri = await get(`waActions/${w.playerId}/${w.key}`).catch(() => null);
        if (!entri) { WATCH.delete(`${w.playerId}/${w.key}`); simpanWatch(); continue; }
        if (entri.status === 'done' || entri.status === 'fail') await kabariAksi(w, entri);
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
_main dari WA, progres sama dengan versi web_

📱 *Akun*
• *sambung <kode>* — hubungkan akun (kode dari dalam game)
• *kebun profil* — info akunmu
• *kebun saldo* — koin & Qi
• *kebun tas* — isi tas & benih
• *kebun misi* — misi cerita yang lagi jalan
• *kebun transfer* — cek status transfer Dynasty -> Kebun

🏡 *Punya Kamu*
• *kebun ternak* — daftar hewanmu
• *kebun bisnis* — gedung bisnis & hasilnya
• *kebun bank* — tabungan (nabung/tarik: *kebun bank nabung 5000*)
• *kebun warung* — keadaan warungmu (*kebun warung buka/tutup*)
• *kebun serikat* — info serikatmu

🛒 *Pasar*
• *kebun jual <nama> [jumlah]* — jual hasil dari tas
• *kebun jual semua* — jual semua hasil tani & ikan
• *kebun beli <nama> [jumlah]* — beli benih/barang toko
• *kebun harian* — klaim hadiah login harian
• *kebun trade* — tawaran trade masuk (buat/terima/tolak ada di dalamnya)
• *kebun kos* — info kos • *kebun kos ambil* — ambil sewa

🔨 *Lanjutan*
• *kebun craft <resep> [jml]* — buat barang dari resep
• *kebun kontes* — rekor kontes • *kebun kontes <tanaman>* — serahkan ke kontes
• *kebun kasus* — status kasus • *kebun kasus <nama>* — tuduh tersangka
• *kebun keluarga* • *kebun dungeon* • *kebun pencapaian*
• *kebun misi klaim* — klaim hadiah misi yang tuntas

⚔️ *Gelombang Terakhir*
• *kebun perang benteng/duel* — perang serikat
• *kebun ganti kostum/topi <nama>* — ganti penampilan
• *kebun ekspedisi* — dungeon & kapal otomatis + klaim hasil
• *kebun denah <1/2/3>* — terapkan preset denah rumah

🌱 *Kebun & Dunia*
• *kebun* — status ladang
• *kebun tanam <nama>* • *kebun siram* • *kebun panen*
• *kebun tambang* • *kebun pakan* • *kebun empang* • *kebun ambil*
• *kebun upeti*

🎣 *Main di WA*
• *kebun mancing* — lempar kail, balas *tarik* pas ikan menggigit!
• *kebun kultivasi* — meditasi, tambah Qi (jeda 60 detik)

🎁 *Lainnya*
• *kebun klaim* • *kebun online* • *kebun peringkat* • *kebun acara* • *kebun cuaca*`;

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
async function antreAksi(kirim, playerId, type, args, label) {
  const res = await post(`waActions/${playerId}`, { type, args: args || {}, ts: Date.now(), status: 'pending' });
  const key = res && res.name;
  if (!key) throw new Error('Gagal membuat antrean aksi.');
  if (kirim.jid) {
    WATCH.set(`${playerId}/${key}`, { playerId, key, jid: kirim.jid, label, status: 'pending', ts: Date.now() });
    simpanWatch();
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
  const ikan = IKAN[acak(0, IKAN.length - 1)];
  const berat = Math.round((ikan.min + Math.random() * (ikan.max - ikan.min)) * 100) / 100;
  const nilai = Math.max(5, Math.round(berat * ikan.hargaKg));
  await setorInbox(playerId, { kind: 'coin', amount: nilai });
  await kirim(
    `🎉 *DAPAT!* Kamu menangkap *${ikan.nama}* seberat *${berat} kg*!\n` +
    `💰 Nilai jualnya *${fmt(nilai)} koin* — sudah disetor, otomatis masuk pas kamu buka game.`
  );
}

async function prosesKebun(kirim, nomor, teksMentah) {
  const teks = String(teksMentah || '').trim();
  if (!teks) return;
  const kata = teks.split(/\s+/);
  const cmd = (kata[0] || '').toLowerCase().replace(/^[!/.#]/, '');

  // sambung <kode> — perintah bebas
  if (cmd === 'sambung' || cmd === 'link') {
    const kode = (kata[1] || '').trim();
    if (!kode) {
      await kirim('📱 Cara sambung: buka game versi web → menu Sambung WhatsApp → dapat kode. Lalu kirim ke sini: *sambung <kode>*');
      return;
    }
    const data = await get(`waLinkCodes/${encodeURIComponent(kode)}`);
    if (!data || !data.playerId) {
      await kirim('❌ Kode tidak ditemukan. Cek lagi kodenya di dalam game ya.');
      return;
    }
    if (data.exp && Date.now() > Number(data.exp)) {
      await del(`waLinkCodes/${encodeURIComponent(kode)}`).catch(() => {});
      await kirim('⌛ Kode sudah kedaluwarsa. Minta kode baru di dalam game ya.');
      return;
    }
    await put(`waLinks/${nomor}`, { playerId: data.playerId, name: data.name || '', linkedAt: Date.now() });
    await del(`waLinkCodes/${encodeURIComponent(kode)}`).catch(() => {});
    await kirim(`✅ *Tersambung!* Akun WA ini sekarang terhubung ke pemain *${data.name || data.playerId}*.\nKetik *kebun* buat lihat semua perintah. Selamat berkebun! 🌾`);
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
    await kirim(MENU);
    return true;
  }

  // kebun transfer — cek status transfer Dynasty -> Kebun (tanpa klaim dari sini;
  // klaimnya di dalam game, sekali per nomor, anti-dobel).
  if (sub === 'transfer') {
    const impor = await get(`dynastyImport/${nomor}`);
    const akun = await akunSaya(nomor);
    if (!impor) {
      await kirim('🏯 *TRANSFER DYNASTY*\nNomor ini tidak ditemukan di data pemain The Dynasty.\n\nKalau kamu pemain Dynasty lama tapi nomornya beda, kabari admin ya.');
      return true;
    }
    const status = impor.claimed
      ? `✅ Sudah diklaim${impor.claimedBy ? ` (akun: ${impor.claimedBy})` : ''} — progres Dynasty kamu sudah pindah ke Kebun.`
      : `⏳ BELUM diklaim — buka game Kebun → menu 🏯 Transfer Dynasty buat klaim (sekali saja).\n\nData kamu: *${impor.name || '-'}* — Tower Lt.${impor.tower || 0}, Alam ${impor.realm || 0}.\nHadiah klaim: gelar *Veteran Dynasty* + koin Tower×10 (maks 10.000) + Qi + mebel *Panji Dynasty*.${akun ? '' : '\n\n⚠️ Sebelum klaim, sambungkan dulu akunmu: *sambung <kode>* (kode dari dalam game).'}`;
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
      if (sisa === 'ambil') { await antreAksi(kirim, playerId, 'kos_ambil', {}, 'Ambil sewa kos'); return true; }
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
export async function handleKebunMessage(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid) return false;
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
