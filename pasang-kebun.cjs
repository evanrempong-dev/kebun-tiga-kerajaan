// pasang-kebun.cjs — Pasang modul Kebun ke bot The Dynasty (yang lama).
// Jalankan dari folder bot The Dynasty (yang ada dynasty_shared.db-nya):
//   node pasang-kebun.cjs
// Yang dilakukan skrip ini:
//   1. Mengunduh kebun-hook.mjs dari GitHub ke folder bot.
//   2. Mencadangkan file pintu masuk bot (bot-pc.mjs / index.js) ke *.bak-kebun.
//   3. Menyisipkan 2 baris: import hook + dispatch SEBELUM handleGameMessage.
//      Pesan perintah Kebun (sambung / kebun ...) ditangani modul Kebun;
//      semua pesan lain tetap jalan ke handler Dynasty seperti biasa.
//   4. Memeriksa sintaks file hasil tambalan (node --check).
// Bila jangkar tidak ketemu, skrip BERHENTI tanpa mengubah apa pun.
// Sesudah skrip ini sukses, bot harus DI-RESTART agar modul aktif
// (langkah restart terpisah — jangan matikan bot sebelum skrip ini sukses).
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const RAW = process.argv[2] || 'https://raw.githubusercontent.com/evanrempong-dev/kebun-tiga-kerajaan/main/kebun-hook.mjs';

function gagal(pesan) {
  console.error('❌ GAGAL: ' + pesan);
  process.exit(1);
}

(async () => {
  // 1. Unduh modul hook
  console.log('📥 Mengunduh kebun-hook.mjs ...');
  const res = await fetch(RAW);
  if (!res.ok) gagal('tidak bisa mengunduh modul (HTTP ' + res.status + ')');
  const isi = await res.text();
  if (!isi.includes('handleKebunMessage')) gagal('berkas yang diunduh tidak berisi modul Kebun');
  fs.writeFileSync('kebun-hook.mjs', isi);
  console.log('✅ kebun-hook.mjs tersimpan (' + isi.length + ' byte)');

  // 2. Cari file pintu masuk bot
  const kandidat = ['bot-pc.mjs', 'index.js'];
  let entry = null;
  for (const f of kandidat) {
    if (!fs.existsSync(f)) continue;
    const t = fs.readFileSync(f, 'utf8');
    if (t.includes('messages.upsert') && t.includes('handleGameMessage')) { entry = f; break; }
  }
  if (!entry) gagal('file pintu masuk bot (bot-pc.mjs / index.js dengan handleGameMessage) tidak ketemu di folder ini');

  const asli = fs.readFileSync(entry, 'utf8');

  // Cabut sisipan versi lama dulu (biar posisi sisipan bisa dipastikan ulang)
  let dibersihkan = asli;
  if (asli.includes('handleKebunMessage')) {
    dibersihkan = asli
      .split('\n')
      .filter((l) => !l.includes('handleKebunMessage'))
      .join('\n');
    console.log('ℹ️ Sisipan lama dicabut — akan dipasang ulang di posisi yang benar.');
  }

  const cocok = dibersihkan.match(/await handleGameMessage\(\s*(\w+)\s*,\s*msg\s*\)/);
  if (!cocok) gagal('jangkar handleGameMessage tidak ketemu di ' + entry + ' — file tidak diubah');
  const sockVar = cocok[1];

  // Cadangkan + tambal
  const bak = entry + '.bak-kebun';
  if (!fs.existsSync(bak)) fs.copyFileSync(entry, bak);
  let baru = dibersihkan;
  baru = "import { handleKebunMessage } from './kebun-hook.mjs';\n" + baru;
  baru = baru.replace(
    cocok[0],
    `if (await handleKebunMessage(${sockVar}, msg)) return;\n        ${cocok[0]}`
  );

  fs.writeFileSync(entry, baru);

  // Periksa sintaks
  try {
    execSync(`node --check ${entry}`, { stdio: 'pipe' });
  } catch (e) {
    fs.copyFileSync(bak, entry);
    gagal('sintaks file hasil tambalan rusak — perubahan dikembalikan dari cadangan');
  }

  // Verifikasi posisi: baris hook harus SEBELUM baris handleGameMessage
  const baris = baru.split('\n');
  const posHook = baris.findIndex((l) => l.includes('handleKebunMessage(') && l.includes('await'));
  const posGame = baris.findIndex((l) => l.includes('await handleGameMessage('));
  console.log(`🔎 Posisi sisipan: hook di baris ${posHook + 1}, handler Dynasty di baris ${posGame + 1}`);
  if (!(posHook >= 0 && posGame >= 0 && posHook < posGame)) {
    fs.copyFileSync(bak, entry);
    gagal('posisi sisipan tidak terverifikasi — perubahan dikembalikan dari cadangan');
  }

  console.log('✅ Modul Kebun TERPASANG di ' + entry);
  console.log('   Cadangan asli tersimpan di ' + bak);
  console.log('   Bot Dynasty tetap utuh — modul Kebun hanya menyamber perintah: sambung / kebun ...');
  console.log('Selesai. Langkah berikutnya: RESTART bot (perintah terpisah).');
})().catch((e) => gagal(e.message));
