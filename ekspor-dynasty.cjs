// EKSPOR TRANSFER DYNASTY -> KEBUN
// Jalankan dari folder bot The Dynasty (yang ada dynasty_shared.db-nya):
//   node ekspor-dynasty.js            -> mode cek saja (tidak mengunggah)
//   node ekspor-dynasty.js --kirim   -> unggah ke database Kebun (node dynastyImport)
// Pemain Dynasty nanti mengklaim transfernya di dalam game Kebun
// (menu Transfer Dynasty, sesudah menyambungkan nomor WA yang sama).
const { DatabaseSync } = require('node:sqlite');

const RTDB = 'https://kebun-3-kerajaan-default-rtdb.asia-southeast1.firebasedatabase.app';
const KIRIM = process.argv.includes('--kirim');

function nomorDariJid(jid) {
  return String(jid || '').replace(/\D/g, '');
}

async function ambil(url) {
  const r = await fetch(url);
  if (!r.ok) return null;
  return r.json();
}
async function tulis(url, data) {
  const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return r.ok;
}

(async () => {
  const db = new DatabaseSync('dynasty_shared.db', { readOnly: true });
  const pemain = db.prepare('SELECT jid, name, gold, cultivation_realm, tower_floor FROM players').all();

  // Faksi: coba dari kingdom_members bila tabel & kolomnya cocok (defensif).
  const faksi = {};
  try {
    const baris = db.prepare('SELECT jid, faction FROM kingdom_members').all();
    for (const b of baris) faksi[nomorDariJid(b.jid)] = b.faction || '';
  } catch (e) { /* abaikan: faksi dikosongkan */ }

  let siap = 0, dilewati = 0, sudahKlaim = 0;
  for (const p of pemain) {
    const nomor = nomorDariJid(p.jid);
    if (!nomor) { dilewati++; continue; }
    const data = {
      name: p.name || 'Pemain Dynasty',
      faction: faksi[nomor] || '',
      tower: p.tower_floor || 0,
      realm: p.cultivation_realm || 0,
      gold: p.gold || 0,
      claimed: false,
    };
    if (!KIRIM) {
      console.log(nomor, JSON.stringify(data));
      siap++;
      continue;
    }
    const lama = await ambil(`${RTDB}/dynastyImport/${nomor}.json`);
    if (lama && lama.claimed) { sudahKlaim++; continue; }
    if (await tulis(`${RTDB}/dynastyImport/${nomor}.json`, data)) siap++; else dilewati++;
  }
  console.log(`Selesai. ${KIRIM ? 'Terunggah' : 'Siap (mode cek)'}: ${siap} pemain, dilewati: ${dilewati}, sudah pernah klaim: ${sudahKlaim}.`);
})().catch((e) => { console.error('Gagal:', e.message); process.exit(1); });
