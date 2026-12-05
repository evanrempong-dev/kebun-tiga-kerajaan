// pasang-gate.cjs — Memasang Gerbang Grup Dynasty ke bot-pc.mjs.
// Mengunduh dynasty-gate.mjs, lalu menyisipkan satu baris penjaga tepat
// SEBELUM pemanggilan handleGameMessage (sesudah hook-hook lain):
//   if (await dynastyDitolak(sock, msg)) return;
// Aman diulang: sisipan lama dicabut dulu; cadangan bot-pc.mjs.bak-gate
// dibuat; sintaks dicek & posisi diverifikasi, gagal = pulihkan cadangan.
const fs = require('fs');
const path = require('path');
const https = require('https');
const { execSync } = require('child_process');

const URL_MODUL = 'https://raw.githubusercontent.com/evanrempong-dev/kebun-tiga-kerajaan/main/dynasty-gate.mjs';
const DIR = process.cwd();
const ENTRY = path.join(DIR, 'bot-pc.mjs');
const MODUL = path.join(DIR, 'dynasty-gate.mjs');
const CADANGAN = ENTRY + '.bak-gate';

function berhenti(pesan) { console.error('❌ ' + pesan); process.exit(1); }
function ambil(url, tujuan) {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        ambil(res.headers.location, tujuan).then(resolve, reject); return;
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
  if (!fs.existsSync(ENTRY)) berhenti('bot-pc.mjs tidak ada di folder ini — jalankan dari folder bot.');

  console.log('📥 Mengunduh dynasty-gate.mjs ...');
  await ambil(URL_MODUL, MODUL).catch((e) => berhenti('gagal unduh: ' + e.message));
  console.log(`✅ dynasty-gate.mjs tersimpan (${fs.statSync(MODUL).size} byte)`);

  const sumber = fs.readFileSync(ENTRY, 'utf8');
  const bersih = sumber.includes('dynastyDitolak')
    ? sumber.split('\n').filter((l) => !l.includes('dynastyDitolak') && !l.includes('dynasty-gate.mjs')).join('\n')
    : sumber;
  if (bersih !== sumber) console.log('ℹ️ Sisipan gate lama dicabut, dipasang ulang.');

  const jangkar = bersih.match(/await handleGameMessage\(\s*(\w+)\s*,\s*msg\s*\)/);
  if (!jangkar) berhenti('panggilan handleGameMessage tidak ketemu — file tidak diubah.');
  const sockVar = jangkar[1];

  if (!fs.existsSync(CADANGAN)) fs.copyFileSync(ENTRY, CADANGAN);
  let hasil = "import { dynastyDitolak } from './dynasty-gate.mjs';\n" + bersih;
  hasil = hasil.replace(jangkar[0], `if (await dynastyDitolak(${sockVar}, msg)) return;\n        ${jangkar[0]}`);
  fs.writeFileSync(ENTRY, hasil);

  try {
    execSync(`node --check ${ENTRY}`, { stdio: 'pipe' });
  } catch (e) {
    fs.copyFileSync(CADANGAN, ENTRY);
    berhenti('sintaks rusak sesudah ditambal — dikembalikan dari cadangan.');
  }
  const baris = hasil.split('\n');
  const posGate = baris.findIndex((l) => l.includes('dynastyDitolak(') && l.includes('await'));
  const posGame = baris.findIndex((l) => l.includes('await handleGameMessage('));
  console.log(`🔎 Posisi: gate di baris ${posGate + 1}, handler Dynasty di baris ${posGame + 1}`);
  if (!(posGate >= 0 && posGame > posGate)) {
    fs.copyFileSync(CADANGAN, ENTRY);
    berhenti('posisi sisipan tidak benar — dikembalikan dari cadangan.');
  }
  console.log('✅ Gerbang Dynasty TERPASANG.');
  console.log('Berikutnya: RESTART bot, lalu di grup Wei kirim "set grup wei", di grup Shu "set grup shu", di grup Wu "set grup wu".');
})();
