// adventure-hook.mjs — Modul GRUP KEBUN untuk bot The Dynasty (yang lama).
// (Dulu modul Adventure/Dynasty — diganti total jadi grup Kebun atas perintah
// pemilik 5 Des 23:37 WIB: "Ganti jadi grup Kebun aja". Nama file & ekspor
// dipertahankan supaya sisipan di bot-pc.mjs tidak perlu diubah.)
//
// Cara kerja: pemilik mengirim "set grup kebun" di grup target -> grup itu
// disimpan di kebun-group.json. Di grup itu saja, anggota bisa:
//   profil          — profil Kebun pengirim (harus sudah sambung akun)
//   profil @tag     — profil Kebun teman yang ditag
//   pamer           — kartu pamer pengirim
//   top             — Top 10 pemain Kebun (dari server game)
//   online          — jumlah pemain online
//   kebun           — menu grup
// Di luar grup terpilih modul ini DIAM TOTAL (return false) — grup & japri
// lain tidak disentuh sama sekali. Semua data DIBACA dari server Kebun
// (Firebase RTDB) — tidak menulis apa pun.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = 'https://kebun-3-kerajaan-default-rtdb.asia-southeast1.firebasedatabase.app';
const FILE_GRUP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kebun-group.json');
const NOMOR_PEMILIK = '6281511682352';

async function get(p) {
  const res = await fetch(`${BASE}/${p}.json`);
  if (!res.ok) return null;
  return res.json().catch(() => null);
}
function grupTersimpan() {
  try { return JSON.parse(fs.readFileSync(FILE_GRUP, 'utf8')).jid || ''; } catch (_) { return ''; }
}
function fmt(n) { return String(Math.floor(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
const NAMA_ALAM = ['Fana', 'Pengumpul Qi', 'Fondasi', 'Inti Emas', 'Jiwa Baru', 'Transformasi', 'Penguasa', 'Setengah Abadi', 'Kaisar Surgawi'];

async function profilKebun(nomor) {
  const link = await get(`waLinks/${nomor}`);
  if (!link || !link.playerId) return null;
  const [profil, save] = await Promise.all([
    get(`profiles/${link.playerId}`).catch(() => null),
    get(`saves/${link.playerId}`).catch(() => null),
  ]);
  return { link, profil: profil || {}, save: save || {} };
}
function teksProfil(d) {
  const p = d.profil, s = d.save;
  const cult = (s.cult && typeof s.cult === 'object') ? s.cult : {};
  const alam = NAMA_ALAM[Math.max(0, Math.min(8, Number(cult.realm) || 0))];
  return `🌾 *${p.name || d.link.name || 'Pemain'}* — Kebun Tiga Kerajaan\n` +
    `⭐ Level ${p.level || s.level || 1} • 🪙 ${fmt(p.coins !== undefined ? p.coins : s.coins)} koin\n` +
    `🏳️ Faksi ${p.faction || '-'} • 🎖️ ${p.title || 'Warga Baru'}\n` +
    `🏠 Rumah tahap ${p.houseStage || 0} • 🌀 Alam ${alam} (Qi ${fmt(cult.qi)})`;
}

export async function handleAdventureMessage(sock, msg) {
  try {
    const jid = msg?.key?.remoteJid;
    if (!jid || !jid.endsWith('@g.us')) return false;
    if (msg?.key?.fromMe) return false;
    const m = msg.message;
    const raw = (m?.conversation || m?.extendedTextMessage?.text || '').trim();
    if (!raw) return false;
    const rendah = raw.toLowerCase();
    // Pengirim grup bisa tampil sebagai JID privasi @lid — nomor asli ada di participantAlt.
    const partJid = msg.key.participant || '';
    const pengirimJid = (partJid.endsWith('@lid') && msg.key.participantAlt) ? msg.key.participantAlt : (partJid || msg.key.participantAlt || '');
    const pengirim = String(pengirimJid).replace(/\D/g, '');
    console.log('[grup-kebun] pesan grup dari:', pengirim, '| isi:', rendah.slice(0, 40));
    const kirim = async (teks) => { try { await sock.sendMessage(jid, { text: teks }); } catch (_) {} };

    // Penetapan grup oleh pemilik
    if (rendah === 'set grup kebun' || rendah === 'set grup adventure') {
      if (pengirim !== NOMOR_PEMILIK) return false;
      try { fs.writeFileSync(FILE_GRUP, JSON.stringify({ jid, sejak: Date.now() })); } catch (_) {}
      await kirim('✅ Grup ini jadi *Grup Kebun* resmi!\nPerintah di sini: *profil*, *profil @tag*, *pamer*, *top*, *online*, *kebun*');
      return true;
    }

    if (jid !== grupTersimpan()) return false;

    if (rendah === 'kebun') {
      await kirim('🌾 *GRUP KEBUN TIGA KERAJAAN*\n• *profil* — profil Kebunmu\n• *profil @tag* — profil teman\n• *pamer* — kartu pamermu\n• *top* — Top 10 pemain\n• *online* — yang lagi online\n\nBelum sambung akun? Japri aku: *sambung <kode>* (kode dari menu 📱 di game).');
      return true;
    }
    if (rendah === 'profil' || rendah.startsWith('profil ')) {
      const ctx = m?.extendedTextMessage?.contextInfo || {};
      const disebut = (ctx.mentionedJid && ctx.mentionedJid[0]) || '';
      const target = disebut ? String(disebut).replace(/\D/g, '') : pengirim;
      const d = await profilKebun(target);
      if (!d) { await kirim(disebut ? 'Teman itu belum menyambungkan akun Kebunnya.' : 'Kamu belum sambung akun Kebun. Japri aku: *sambung <kode>* (kode dari menu 📱 di dalam game).'); return true; }
      await kirim(teksProfil(d));
      return true;
    }
    if (rendah === 'pamer') {
      const d = await profilKebun(pengirim);
      if (!d) { await kirim('Kamu belum sambung akun Kebun. Japri aku: *sambung <kode>* dulu ya.'); return true; }
      await kirim(`✨ *KARTU PAMER* ✨\n${teksProfil(d)}\n\nMain: thedynastyadventure.web.id`);
      return true;
    }
    if (rendah === 'top') {
      const semua = await get('profiles');
      if (!semua) { await kirim('Data peringkat lagi nggak bisa diambil, coba lagi nanti ya.'); return true; }
      const daftar = Object.values(semua)
        .filter((p) => p && p.name && !String(p.name).includes('__suite__'))
        .sort((a, b) => (b.level || 0) - (a.level || 0) || (b.coins || 0) - (a.coins || 0))
        .slice(0, 10);
      const medal = ['🥇', '🥈', '🥉'];
      await kirim('🏆 *TOP 10 KEBUN TIGA KERAJAAN*\n' + daftar.map((p, i) => `${medal[i] || `${i + 1}.`} *${p.name}* — Lv.${p.level || 1} • ${fmt(p.coins)} koin • ${p.faction || '-'}`).join('\n'));
      return true;
    }
    if (rendah === 'online') {
      const semua = await get('profiles');
      const kini = Date.now();
      const aktif = semua ? Object.values(semua).filter((p) => p && p.lastSeen && kini - p.lastSeen <= 120000) : [];
      await kirim(`🟢 Lagi online di Kebun: *${aktif.length} pemain*${aktif.length ? `\n${aktif.slice(0, 10).map((p) => '• ' + (p.name || '?')).join('\n')}` : ''}`);
      return true;
    }
    return false;
  } catch (_) {
    return false; // jangan pernah mengganggu handler utama
  }
}
