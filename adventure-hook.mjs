/**
 * adventure-hook.mjs — Modul "Grup Diskusi Adventure" untuk bot The Dynasty (bot-pc.mjs).
 *
 * Di SATU grup yang ditetapkan pemilik, pemain bisa:
 *   profil / profil @tag  — cek profil Dynasty (diri sendiri / orang yang di-tag)
 *   pamer                 — pamer pencapaian (Tower, alam, emas, job)
 *   top                   — 10 besar peringkat Tower
 *   adventure / menu adventure — daftar perintah
 * Pemilik menetapkan grupnya dengan mengirim di grup itu:  set grup adventure
 * (hanya dari nomor pemilik). Di luar grup itu modul DIAM TOTAL —
 * permainan Dynasty di grup faksi & japri tidak disentuh sama sekali.
 *
 * Data dibaca dari dynasty_shared.db (mode baca-saja) memakai node:sqlite bawaan.
 * Grup terpilih disimpan di adventure-group.json di folder bot.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const BERKAS_GRUP = path.join(DIR, 'adventure-group.json');
const NOMOR_PEMILIK = '6281511682352';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
} catch (_) {}

function grupTerpilih() {
  try {
    const j = JSON.parse(fs.readFileSync(BERKAS_GRUP, 'utf8'));
    return j && j.groupJid ? j.groupJid : null;
  } catch (_) {
    return null;
  }
}
function simpanGrup(groupJid, oleh) {
  fs.writeFileSync(BERKAS_GRUP, JSON.stringify({ groupJid, oleh, ts: Date.now() }, null, 2));
}

function bukaDb() {
  if (!DatabaseSync) return null;
  const kandidat = [
    path.join(DIR, 'dynasty_shared.db'),
    path.join(process.cwd(), 'dynasty_shared.db'),
    path.join(DIR, '..', 'dynasty_shared.db'),
  ];
  for (const p of kandidat) {
    try {
      if (fs.existsSync(p)) return new DatabaseSync(p, { readOnly: true });
    } catch (_) {}
  }
  return null;
}
function cariPemain(db, nomor) {
  try {
    return db.prepare('SELECT jid, name, gold, cultivation_realm, tower_floor, job_class FROM players WHERE jid = ?').get(nomor) || null;
  } catch (_) {
    return null;
  }
}
function topTower(db, n) {
  try {
    return db.prepare('SELECT name, tower_floor, cultivation_realm FROM players ORDER BY tower_floor DESC LIMIT ?').all(n);
  } catch (_) {
    return [];
  }
}
const fmt = (n) => {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString('id-ID') : String(n ?? '-');
};

export async function handleAdventureMessage(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid || !jid.endsWith('@g.us')) return false;
    if (msg?.key?.fromMe) return false;
    const m = msg.message;
    const teks = (m?.conversation || m?.extendedTextMessage?.text || '').trim();
    if (!teks) return false;
    const bawah = teks.toLowerCase();
    const kirim = async (t) => { try { await sock.sendMessage(jid, { text: t }); } catch (_) {} };

    // Nomor pengirim di grup (participant; akun privasi bisa berbentuk @lid → pakai Alt)
    const part = msg.key.participantAlt || msg.key.participant || '';
    const nomorSaya = String(part).replace(/\D/g, '');

    // Perintah penetapan grup — hanya pemilik, bisa di grup mana pun
    if (bawah === 'set grup adventure') {
      if (nomorSaya !== NOMOR_PEMILIK) {
        await kirim('🔒 Perintah ini khusus pemilik bot ya.');
        return true;
      }
      simpanGrup(jid, nomorSaya);
      await kirim('🏯 *GRUP DISKUSI ADVENTURE AKTIF!*\nDi grup ini pemain bisa:\n• *profil* / *profil @tag* — cek profil\n• *pamer* — pamer pencapaian\n• *top* — peringkat Tower\n• *adventure* — menu ini\n\nPermainan Dynasty di grup faksi tetap seperti biasa, nggak berubah. 👍');
      return true;
    }

    // Di luar grup terpilih: diam
    if (grupTerpilih() !== jid) return false;

    const kata = bawah.split(/\s+/);
    const cmd = kata[0].replace(/^[!/.#]/, '');

    if (cmd === 'adventure' || (cmd === 'menu' && kata[1] === 'adventure')) {
      await kirim('🏯 *GRUP DISKUSI ADVENTURE*\n• *profil* — profil Dynasty-mu\n• *profil @tag* — intip profil teman\n• *pamer* — pamer pencapaianmu\n• *top* — 10 besar peringkat Tower');
      return true;
    }

    if (cmd === 'profil' || cmd === 'pamer') {
      const db = bukaDb();
      if (!db) { await kirim('😅 Database lagi nggak kebaca sebentar. Coba lagi nanti ya.'); return true; }
      try {
        // Target: yang di-tag (mentionedJid) atau diri sendiri
        const disebut = m?.extendedTextMessage?.contextInfo?.mentionedJid || [];
        let nomorTarget = nomorSaya;
        if (disebut.length) nomorTarget = String(disebut[0]).replace(/\D/g, '');
        const p = cariPemain(db, nomorTarget);
        if (!p) {
          await kirim(disebut.length ? '🤔 Pemain yang di-tag belum ketemu di data Dynasty.' : '🤔 Profilmu belum ketemu di data Dynasty. Kamu sudah terdaftar di game belum?');
          return true;
        }
        if (cmd === 'profil') {
          await kirim(`👤 *PROFIL DYNASTY*\nNama: *${p.name}*\n🏯 Tower: Lantai *${fmt(p.tower_floor)}*\n🧘 Alam kultivasi: *${p.cultivation_realm}*\n⚔️ Job: ${p.job_class || '-'}\n💰 Emas: ${fmt(p.gold)}`);
        } else {
          await kirim(`🏆 *PAMER DULU AH* 🏆\n*${p.name}* lagi pamer nih:\n🏯 Tower Lantai *${fmt(p.tower_floor)}* — bukan kaleng-kaleng!\n🧘 Alam *${p.cultivation_realm}* • ⚔️ ${p.job_class || '-'}\n💰 Emas ${fmt(p.gold)}\nAda yang bisa ngalahin? Cek *top* 👀`);
        }
        return true;
      } finally {
        try { db.close(); } catch (_) {}
      }
    }

    if (cmd === 'top' || cmd === 'peringkat') {
      const db = bukaDb();
      if (!db) { await kirim('😅 Database lagi nggak kebaca sebentar. Coba lagi nanti ya.'); return true; }
      try {
        const baris = topTower(db, 10);
        if (!baris.length) { await kirim('🏯 Peringkat masih kosong.'); return true; }
        const medali = ['🥇', '🥈', '🥉'];
        const teksTop = baris.map((r, i) => `${medali[i] || (i + 1) + '.'} *${r.name}* — Tower ${fmt(r.tower_floor)} • Alam ${r.cultivation_realm}`).join('\n');
        await kirim(`🏯 *TOP TOWER DYNASTY*\n${teksTop}`);
        return true;
      } finally {
        try { db.close(); } catch (_) {}
      }
    }

    return false;
  } catch (err) {
    console.error('[adventure-hook] error:', err && err.message ? err.message : err);
    return false; // jangan ganggu handler Dynasty gara-gara modul ini
  }
}
