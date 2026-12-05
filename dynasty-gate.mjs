// dynasty-gate.mjs — GERBANG GRUP untuk game The Dynasty (yang lama).
// Perintah pemilik 5 Des 23:47 WIB: Dynasty lama HANYA boleh diakses di grup
// faksi yang ditetapkan (Wei / Shu / Wu). Di grup lain & di japri, handler
// Dynasty TIDAK berlaku (pesan tidak diteruskan ke handleGameMessage).
//
// Cara pasang: pasang-gate.cjs menyisipkan tepat SEBELUM handleGameMessage:
//   if (await dynastyDitolak(sock, msg)) return;
// (sesudah hook Kebun & hook Grup Kebun — keduanya tetap jalan duluan).
//
// Penetapan grup (hanya pemilik, kirim DI grup faksi yang dimaksud):
//   set grup wei | set grup shu | set grup wu
// Perintah pemilik via japri:
//   gate status      — lihat daftar grup yang diizinkan & mode japri
//   gate japri on    — Dynasty boleh di japri (bawaan: off, sesuai perintah)
//   gate japri off   — Dynasty hanya di grup faksi
// Konfigurasi tersimpan di dynasty-gate.json di folder bot.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE_GATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dynasty-gate.json');
const NOMOR_PEMILIK = '6281511682352';

function bacaGate() {
  try {
    const g = JSON.parse(fs.readFileSync(FILE_GATE, 'utf8'));
    return { grup: g.grup || {}, japri: !!g.japri };
  } catch (_) {
    return { grup: {}, japri: false };
  }
}
function simpanGate(g) {
  try { fs.writeFileSync(FILE_GATE, JSON.stringify(g, null, 1)); } catch (_) {}
}
function nomorDari(msg, jid) {
  const alt = msg?.key?.participantAlt || msg?.key?.remoteJidAlt || '';
  const mentah = (String(jid).endsWith('@lid') && alt) ? alt : jid;
  return String(mentah).replace(/\D/g, '');
}

export async function dynastyDitolak(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid || msg?.key?.fromMe) return false;
    const m = msg.message;
    const raw = (m?.conversation || m?.extendedTextMessage?.text || '').trim();
    const rendah = raw.toLowerCase();
    const diGrup = jid.endsWith('@g.us');
    const pengirim = nomorDari(msg, diGrup ? (msg.key.participant || '') : jid);
    const pemilik = pengirim === NOMOR_PEMILIK;
    const gate = bacaGate();
    const kirim = async (teks, ke) => { try { await sock.sendMessage(ke || jid, { text: teks }); } catch (_) {} };

    // Penetapan grup faksi (pemilik, di dalam grup)
    const mSet = /^set grup (wei|shu|wu)$/.exec(rendah);
    if (mSet && diGrup) {
      if (!pemilik) return true; // orang lain coba-coba: telan, jangan diteruskan
      gate.grup[mSet[1]] = jid;
      simpanGate(gate);
      await kirim(`✅ Grup ini ditetapkan sebagai grup faksi *${mSet[1].toUpperCase()}* — Dynasty lama berlaku di sini.`);
      return true;
    }
    // Perintah pemilik via japri
    if (!diGrup && pemilik && rendah.startsWith('gate ')) {
      if (rendah === 'gate status') {
        const daftar = Object.entries(gate.grup).map(([f, g]) => `• ${f.toUpperCase()}: ${g}`).join('\n') || '(belum ada grup ditetapkan)';
        await kirim(`🚪 *GATE DYNASTY*\nGrup yang diizinkan:\n${daftar}\nJapri Dynasty: *${gate.japri ? 'ON (boleh)' : 'OFF (hanya grup faksi)'}*`);
        return true;
      }
      if (rendah === 'gate japri on') { gate.japri = true; simpanGate(gate); await kirim('✅ Dynasty sekarang BOLEH diakses via japri juga.'); return true; }
      if (rendah === 'gate japri off') { gate.japri = false; simpanGate(gate); await kirim('✅ Dynasty sekarang HANYA di grup faksi (japri ditutup).'); return true; }
    }

    // Aturan gerbang
    if (diGrup) {
      const diizinkan = Object.values(gate.grup).includes(jid);
      return !diizinkan; // grup bukan faksi -> tolak (diam)
    }
    // Japri: tolak kecuali pemilik mengizinkan
    return !gate.japri;
  } catch (_) {
    return false; // gerbang rusak tidak boleh mematikan bot
  }
}
