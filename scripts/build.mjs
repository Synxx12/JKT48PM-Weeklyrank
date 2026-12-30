import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const API = process.env.JKT48_RANK_API;
if (!API) throw new Error('Repository secret JKT48_RANK_API belum diset');
const origin = new URL(API).origin;

const res = await fetch(API, {
  headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; JKT48PM-Weeklyrank/1.0)' },
  signal: AbortSignal.timeout(20000),
});
if (!res.ok) throw new Error(`API error ${res.status}`);
const json = await res.json();
const raw = (json.data ?? []).slice().sort((a, b) => a.rank - b.rank);
if (!raw.length) throw new Error('Empty ranking data');

const weekStart = raw[0].week_start ?? null;
const weekEnd = raw[0].week_end ?? null;
const core = (list) => JSON.stringify(list.map(({ profile_image: _img, ...rest }) => rest));

// Siklus update API tidak pasti; polling berkala tapi berhenti cepat jika data sama
// (tanpa unduh avatar / tulis file) supaya hemat waktu GitHub Actions.
let prev = null;
try {
  prev = JSON.parse(readFileSync('data.json', 'utf8'));
} catch {
  // belum ada snapshot
}
if (
  prev &&
  existsSync('README.md') &&
  prev.weekStart === weekStart &&
  prev.weekEnd === weekEnd &&
  core(prev.data ?? []) === core(raw)
) {
  console.log(`Tidak ada perubahan (${raw.length} members)`);
  process.exit(0);
}

// Avatar disimpan lokal supaya domain upstream tidak muncul di repo publik.
mkdirSync('avatars', { recursive: true });
const rows = [];
for (const m of raw) {
  let image = null;
  if (m.profile_image) {
    const file = `avatars/${String(m.idol_id || m.user_id || m.rank).replace(/[^a-zA-Z0-9_-]/g, '_')}.jpg`;
    try {
      const src = /^https?:\/\//i.test(m.profile_image) ? m.profile_image : origin + m.profile_image;
      const img = await fetch(src, { signal: AbortSignal.timeout(15000) });
      if (img.ok && (img.headers.get('content-type') || '').startsWith('image/')) {
        writeFileSync(file, Buffer.from(await img.arrayBuffer()));
        image = file;
      }
    } catch {
      // biarkan null; UI pakai inisial
    }
  }
  rows.push({ ...m, profile_image: image });
}

const snapshot = {
  updatedAt: new Date().toISOString(),
  weekStart,
  weekEnd,
  data: rows,
};

writeFileSync('data.json', JSON.stringify(snapshot, null, 2) + '\n');
writeFileSync('README.md', renderReadme(snapshot));
console.log(`Updated README.md + data.json (${rows.length} members)`);

function renderReadme({ updatedAt, weekStart, weekEnd, data }) {
  const fmt = (iso, withTime = true) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
    }).format(d) + ' WIB';
  };
  const total = data.reduce((sum, m) => sum + (Number(m.messages_per_week) || 0), 0);
  const top = data.slice(0, 3);
  const medals = ['🥇', '🥈', '🥉'];
  const podiumOrder = [top[1], top[0], top[2]].filter(Boolean);
  const podiumHeight = (m) => (m?.rank === 1 ? 110 : m?.rank === 2 ? 84 : 66);

  const podium = podiumOrder
    .map(
      (m) => `<td align="center" valign="bottom" width="33%">
  <img src="${esc(m.profile_image)}" width="${podiumHeight(m)}" alt="${esc(m.name)}" />
  <br/><b>${medals[m.rank - 1] ?? '#' + m.rank} ${esc(m.name)}</b>
  <br/><sub>${esc(m.idol_id)} · ${m.messages_per_week} pesan</sub>
</td>`,
    )
    .join('\n');

  const table = data
    .map((m) => {
      const delta = rankDelta(m);
      return `| ${m.rank} | <img src="${esc(m.profile_image)}" width="44" alt="${esc(m.name)}" /> | **${esc(m.name)}**<br/><sub>${esc(m.idol_id)}</sub> | ${m.messages_per_week} | ${m.previous_rank ?? '-'} | ${delta} |`;
    })
    .join('\n');

  return `<div align="center">

# 🏆 JKT48 PM — Weekly Ranking

**Periode:** ${fmt(weekStart)} — ${fmt(weekEnd)}

**Diperbarui:** ${fmt(updatedAt)}

[![Update](https://github.com/Synxx12/JKT48PM-Weeklyrank/actions/workflows/update.yml/badge.svg)](https://github.com/Synxx12/JKT48PM-Weeklyrank/actions/workflows/update.yml)
![Members](https://img.shields.io/badge/members-${data.length}-ff2d6f)
![Messages](https://img.shields.io/badge/messages-${total}-2a3040)

[✨ Buka Dashboard Live](https://synxx12.github.io/JKT48PM-Weeklyrank/)

</div>

## 🥇 Podium Mingguan

<table>
<tr>
${podium}
</tr>
</table>

## 📊 Statistik

| Peserta | Total Pesan | Rata-rata | Puncak |
|:---:|:---:|:---:|:---:|
| ${data.length} member | ${total.toLocaleString('id-ID')} | ${Math.round(total / data.length).toLocaleString('id-ID')} | ${esc(data[0].name)} (${data[0].messages_per_week}) |

## 📋 Ranking Lengkap

| # | Foto | Member | Pesan/Minggu | Prev | Δ |
|:---:|:---:|:---|:---:|:---:|:---:|
${table}

---

<sub>Diperbarui otomatis oleh GitHub Actions mengikuti update data · data publik JKT48 PM · [Dashboard](https://synxx12.github.io/JKT48PM-Weeklyrank/)</sub>
`;
}

function rankDelta(m) {
  if (m.previous_rank === null || m.previous_rank === undefined) return '🆕';
  const diff = Number(m.previous_rank) - Number(m.rank);
  if (diff > 0) return `▲ +${diff}`;
  if (diff < 0) return `▼ ${Math.abs(diff)}`;
  return '—';
}

function esc(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
