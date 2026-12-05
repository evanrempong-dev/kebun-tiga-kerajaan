// pasang-adventure.cjs — Memasang modul Grup Diskusi Adventure ke bot Dynasty (bot-pc.mjs).
// Aman & bisa diulang: unduh modul → cabut sisipan lama → sisipkan sebelum handler game → cek sintaks → verifikasi posisi.
// Bot Dynasty tidak diubah selain SATU baris panggil modul; cadangan bot-pc.mjs.bak-adventure dibuat sekali.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execSync } = require('child_process');

const URL_HOOK = 'https://raw.githubusercontent.com/evanrempong-dev/kebun-tiga-kerajaan/main/adventure-hook.mjs';
const DIR = process.cwd();
const ENTRY = path.join(DIR, 'bot-pc.mjs');
const HOOK = path.join(DIR, 'adventure-hook.mjs');

function gagal(pesan) {
  console.error('❌ ' + pesan);
  process.exit(1);
}
function unduh(url, tujuan) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        unduh(res.headers.location, tujuan).then(resolve, reject);
        return;
      }
      if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); return; }
      const out = fs.createWriteStream(tujuan);
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve()));
      out.on('error', reject);
    }).on('error', reject);
  });
}

(async () => {
  if (!fs.existsSync(ENTRY)) gagal('bot-pc.mjs tidak ketemu di folder ini — jalankan dari folder bot.');

  console.log('📥 Mengunduh adventure-hook.mjs ...');
  await unduh(URL_HOOK, HOOK).catch((e) => gagal('gagal unduh modul: ' + e.message));
  console.log(`✅ adventure-hook.mjs tersimpan (${fs.statSync(HOOK).size} byte)`);

  const asli = fs.readFileSync(ENTRY, 'utf8');
  let dibersihkan = asli;
  if (asli.includes('handleAdventureMessage')) {
    dibersihkan = asli.split('\n').filter((l) => !l.includes('handleAdventureMessage')).join('\n');
    console.log('ℹ️ Sisipan lama dicabut — akan dipasang ulang di posisi yang benar.');
  }

  const cocok = dibersihkan.match(/await handleGameMessage\(\s*(\w+)\s*,\s*msg\s*\)/);
  if (!cocok) gagal('jangkar handleGameMessage tidak ketemu — file tidak diubah');
  const sockVar = cocok[1];

  const bak = ENTRY + '.bak-adventure';
  if (!fs.existsSync(bak)) fs.copyFileSync(ENTRY, bak);
  let baru = dibersihkan;
  baru = "import { handleAdventureMessage } from './adventure-hook.mjs';\n" + baru;
  baru = baru.replace(cocok[0], `if (await handleAdventureMessage(${sockVar}, msg)) return;\n        ${cocok[0]}`);
  fs.writeFileSync(ENTRY, baru);

  try {
    execSync(`node --check ${ENTRY}`, { stdio: 'pipe' });
  } catch (e) {
    fs.copyFileSync(bak, ENTRY);
    gagal('sintaks file hasil tambalan rusak — perubahan dikembalikan dari cadangan');
  }

  const baris = baru.split('\n');
  const posHook = baris.findIndex((l) => l.includes('handleAdventureMessage(') && l.includes('await'));
  const posGame = baris.findIndex((l) => l.includes('await handleGameMessage('));
  console.log(`🔎 Posisi sisipan: hook Adventure di baris ${posHook + 1}, handler Dynasty di baris ${posGame + 1}`);
  if (!(posHook >= 0 && posGame >= 0 && posHook < posGame)) {
    fs.copyFileSync(bak, ENTRY);
    gagal('posisi sisipan tidak terverifikasi — perubahan dikembalikan dari cadangan');
  }
  console.log('✅ Modul Adventure TERPASANG di bot-pc.mjs');
  console.log('Cadangan asli tersimpan di bot-pc.mjs.bak-adventure');
  console.log('Selesai. Langkah berikutnya: RESTART bot (perintah terpisah), lalu di grup diskusi kirim: set grup adventure');
})();
