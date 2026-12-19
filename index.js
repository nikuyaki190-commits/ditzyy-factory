/*
 * DITZYY FACTORY – Coin & Present Tracker
 * 1 file. Jalankan: npm start
 * Ubah config kapan saja: node index.js --config
 */

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const {
  Client,
  GatewayIntentBits,
  Events,
  SlashCommandBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  MessageFlags,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  ComponentType,
  EmbedBuilder,
} = require('discord.js');

// ===================== TAMPILAN =====================
const COLOR = 0x4fc3f7; // biru muda pantai (ganti jika mau warna lain)
const LOGO_URL =
  'https://res.cloudinary.com/dtz0urit6/image/upload/q_auto:best,f_jpg/cloudinary-tools-uploads/uh9vb9y6f5wf7ckvdpcq';
const LINE = '━━━━━━━━━━━━━━━━━━━━━━';

const DATA_FILE = path.join(__dirname, 'data.json');
const BACKUP_DIR = path.join(__dirname, 'backup');
const TZ = 'Asia/Jakarta';

// ===================== FIELD CONFIG (diisi lewat prompt di Termux) =====================
const FIELDS = [
  {
    key: 'token',
    label: 'Token bot',
    hint: 'Discord Developer Portal → aplikasi kamu → menu Bot → Reset Token → salin. Jangan dibagikan ke siapa pun.',
    required: true,
    secret: true,
  },
  {
    key: 'clientId',
    label: 'Application ID (Client ID)',
    hint: 'Discord Developer Portal → General Information → Application ID (angka sekitar 18 digit).',
    required: true,
  },
  {
    key: 'guildId',
    label: 'ID Server',
    hint: 'Di Discord: Settings → Advanced → aktifkan Developer Mode. Lalu klik kanan nama server → Copy Server ID.',
    required: true,
  },
  {
    key: 'brandName',
    label: 'Nama brand',
    hint: 'Nama yang tampil di judul rekap. Contoh: Ditzyy Factory',
    default: 'Ditzyy Factory',
  },
  {
    key: 'dailyTarget',
    label: 'Target present harian (100%)',
    hint: 'Jumlah present yang ingin dicapai per hari (reset 00:00 WIB). Jika tercapai, owner server dapat DM. Contoh: 2000',
    default: '2000',
    number: true,
  },
  {
    key: 'sortBy',
    label: 'Urutan leaderboard',
    hint: 'Ketik present atau coin. Menentukan urutan peringkat di rekap otomatis.',
    default: 'present',
    choices: ['present', 'coin'],
  },
];

// ===================== DATA =====================
function loadData() {
  let d = {};
  if (fs.existsSync(DATA_FILE)) d = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  return {
    config: d.config || {},
    settings: d.settings || {},
    players: d.players || {},
    daily: d.daily || {},
    processed: d.processed || [],
  };
}

const data = loadData();
const processed = new Set(data.processed);

function saveData() {
  data.processed = [...processed];
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

function backupData() {
  saveData();
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(DATA_FILE, path.join(BACKUP_DIR, `data-${Date.now()}.json`));
}

// ===================== HELPER =====================
const fmt = (n) => Number(n || 0).toLocaleString('en-US');
const brand = () => data.config.brandName || 'Ditzyy Factory';
const dayKeyOf = (ts) => new Date(ts).toLocaleDateString('en-CA', { timeZone: TZ });
const todayKey = () => dayKeyOf(Date.now());

function nowWIB() {
  return (
    new Date().toLocaleString('en-GB', {
      timeZone: TZ,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' WIB'
  );
}

function labelDate(key) {
  return new Date(key + 'T12:00:00+07:00').toLocaleDateString('id-ID', {
    timeZone: TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function dayOf(key) {
  if (!data.daily[key]) {
    data.daily[key] = { coins: 0, presents: 0, matches: 0, notified: false };
  }
  return data.daily[key];
}

function ranked(by) {
  return Object.values(data.players).sort((a, b) =>
    by === 'coin'
      ? b.coins - a.coins || b.presents - a.presents
      : b.presents - a.presents || b.coins - a.coins
  );
}

function totals() {
  return Object.values(data.players).reduce(
    (t, p) => ({
      coins: t.coins + p.coins,
      presents: t.presents + p.presents,
      matches: t.matches + p.matches,
    }),
    { coins: 0, presents: 0, matches: 0 }
  );
}

function bar(pct) {
  const filled = Math.min(10, Math.max(0, Math.floor(pct / 10)));
  return '█'.repeat(filled) + '░'.repeat(10 - filled);
}

function isAdmin(i) {
  const p = i.memberPermissions;
  return Boolean(p && (p.has(PermissionFlagsBits.Administrator) || p.has(PermissionFlagsBits.ManageGuild)));
}

// Tabel leaderboard dalam code block agar kolomnya rata
function boardTable(list, maxLen = 950) {
  if (!list.length) return 'Belum ada data pemain.';
  const nameW = Math.min(12, Math.max(4, ...list.map((p) => p.name.length)));
  const head =
    '#'.padEnd(3) +
    'NAME'.padEnd(nameW) +
    ' ' +
    'COIN'.padStart(8) +
    ' ' +
    'PRESENT'.padStart(8) +
    ' ' +
    'MATCH'.padStart(6);
  const rows = list.map(
    (p, i) =>
      String(i + 1).padEnd(3) +
      p.name.slice(0, nameW).padEnd(nameW) +
      ' ' +
      fmt(p.coins).padStart(8) +
      ' ' +
      fmt(p.presents).padStart(8) +
      ' ' +
      fmt(p.matches).padStart(6)
  );
  let text = [head, '-'.repeat(head.length), ...rows].join('\n');
  if (text.length > maxLen) text = text.slice(0, maxLen) + '\n…';
  return '```\n' + text + '\n```';
}

// ===================== EMBED =====================
function buildMetricEmbed() {
  const t = totals();
  const count = Object.keys(data.players).length;
  const sort = data.config.sortBy || 'present';
  const today = data.daily[todayKey()] || { coins: 0, presents: 0, matches: 0 };
  const target = Number(data.config.dailyTarget) || 0;
  const pct = target ? Math.round((today.presents / target) * 100) : 0;

  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`👑 ${brand().toUpperCase()}`)
    .setDescription(`${LINE}\n📊 **FLEET METRIC**\n${LINE}`)
    .setThumbnail(LOGO_URL)
    .addFields(
      { name: '👥 Total Players', value: fmt(count), inline: true },
      { name: '🪙 Total Coins', value: fmt(t.coins), inline: true },
      { name: '🎁 Total Presents', value: fmt(t.presents), inline: true },
      { name: '🎮 Total Matches', value: fmt(t.matches), inline: true },
      {
        name: `🏆 Leaderboard (urut: ${sort})`,
        value: boardTable(ranked(sort).slice(0, 10)),
      },
      {
        name: '📈 Today\'s Progress',
        value: `🪙 +${fmt(today.coins)} Coins\n🎁 +${fmt(today.presents)} Presents\n🎮 +${fmt(today.matches)} Matches`,
      },
      {
        name: '🎯 Fleet Target',
        value: target
          ? `${fmt(today.presents)} / ${fmt(target)} Presents\n\`${bar(pct)}\` ${pct}%`
          : 'Belum diatur',
      }
    )
    .setFooter({ text: `Made By ${brand()} • Last Updated ${nowWIB()}` });
}

function buildProfileEmbed(p) {
  const rp = ranked('present').indexOf(p) + 1;
  const rc = ranked('coin').indexOf(p) + 1;
  const avgC = p.matches ? p.coins / p.matches : 0;
  const avgP = p.matches ? p.presents / p.matches : 0;
  const f1 = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });

  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`👤 PROFILE: ${p.name}`)
    .setDescription(LINE)
    .setThumbnail(LOGO_URL)
    .addFields(
      { name: '🏆 Rank Present', value: `#${rp}`, inline: true },
      { name: '🏆 Rank Coin', value: `#${rc}`, inline: true },
      { name: '🎮 Total Match', value: fmt(p.matches), inline: true },
      { name: '🪙 Total Coin', value: fmt(p.coins), inline: true },
      { name: '🎁 Total Present', value: fmt(p.presents), inline: true },
      {
        name: '📊 Rata-rata per Match',
        value: `🪙 ${f1(avgC)} Coin\n🎁 ${f1(avgP)} Present`,
      }
    )
    .setFooter({ text: `Made By ${brand()}` });
}

function buildLeaderboardEmbed(by) {
  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`🏆 LEADERBOARD ${brand().toUpperCase()}`)
    .setDescription(`urut: **${by}**\n${LINE}\n${boardTable(ranked(by).slice(0, 15), 3900)}`)
    .setThumbnail(LOGO_URL)
    .setFooter({ text: `Made By ${brand()} • ${nowWIB()}` });
}

function buildHistoryEmbed(days) {
  const target = Number(data.config.dailyTarget) || 0;
  const keys = Object.keys(data.daily).sort().reverse().slice(0, days);

  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('📜 RIWAYAT HARIAN')
    .setDescription(keys.length ? LINE : '_Belum ada riwayat._')
    .setThumbnail(LOGO_URL)
    .setFooter({ text: `Made By ${brand()}` });

  if (keys.length) {
    embed.addFields(
      keys.map((k) => {
        const d = data.daily[k];
        const pct = target ? ` | 🎯 ${Math.round((d.presents / target) * 100)}%` : '';
        return {
          name: `📅 ${labelDate(k)}`,
          value: `🪙 +${fmt(d.coins)} | 🎁 +${fmt(d.presents)} | 🎮 +${fmt(d.matches)}${pct}`,
        };
      })
    );
  }
  return embed;
}

function buildHelpEmbed() {
  return new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`📖 DAFTAR PERINTAH — ${brand().toUpperCase()}`)
    .setDescription(LINE)
    .setThumbnail(LOGO_URL)
    .addFields(
      { name: '/setup', value: 'Atur channel notifikasi & rekap (admin)' },
      { name: '/metric', value: 'Lihat fleet metric' },
      { name: '/leaderboard', value: 'Peringkat pemain' },
      { name: '/profile username', value: 'Statistik lengkap satu pemain' },
      { name: '/history hari', value: 'Riwayat reward per hari' },
      { name: '/rescan', value: 'Baca ulang channel notifikasi (admin)' },
      { name: '/reset', value: 'Reset present semua pemain (admin)' },
      { name: '/ping', value: 'Cek koneksi bot' }
    )
    .setFooter({ text: `Made By ${brand()}` });
}

// ===================== PARSER MATCH REPORT =====================
function getEmbedText(embed) {
  const parts = [];
  if (embed.description) parts.push(embed.description);
  for (const f of embed.fields || []) parts.push(`${f.name}\n${f.value}`);
  return parts.join('\n').replace(/\*\*/g, '').replace(/\r/g, '');
}

function getSection(text, title) {
  const start = text.search(new RegExp(title, 'i'));
  if (start === -1) return '';
  const after = text.slice(start + title.length);
  const next = after.search(/Player Info|Match Rewards/i);
  return next === -1 ? after : after.slice(0, next);
}

function toNumber(s) {
  return Number(String(s).replace(/[^\d]/g, '')) || 0;
}

function parseMatchReport(embed) {
  if (!embed || !(embed.title || '').toLowerCase().includes('match report')) return null;

  const text = getEmbedText(embed);
  const playerSec = getSection(text, 'Player Info');
  const rewardSec = getSection(text, 'Match Rewards');

  const players = [];
  const seen = new Set();
  for (const block of playerSec.split(/(?=Name\s*[:：])/i)) {
    const nm = block.match(/Name\s*[:：]\s*(.+)/i);
    if (!nm) continue;
    const name = nm[1].trim();
    if (!name || /^hidden$/i.test(name)) continue; // nama Hidden tidak ditebak
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const mt = block.match(/Matches?\s*[:：]\s*([\d.,]+)/i);
    players.push({ name, matches: mt ? toNumber(mt[1]) : 0 });
  }

  const coin = rewardSec.match(/Coins?\s*[:：]\s*\+?\s*([\d.,]+)/i);
  const present = rewardSec.match(/Presents?\s*[:：]\s*\+?\s*([\d.,]+)/i);

  if (!players.length) return null;
  if (!coin && !present) return null;

  return {
    players,
    coins: coin ? toNumber(coin[1]) : 0,
    presents: present ? toNumber(present[1]) : 0,
  };
}

// ===================== CLIENT =====================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// Hitung satu pesan. Mengembalikan true jika pesan ini baru dihitung.
function processMessage(message) {
  if (!message.guild) return false;
  if (message.author?.id === client.user.id) return false;
  if (message.channelId !== data.settings.notifyChannelId) return false;
  if (!message.webhookId && !message.author?.bot) return false;
  if (processed.has(message.id)) return false;

  for (const embed of message.embeds) {
    const parsed = parseMatchReport(embed);
    if (!parsed) continue;

    const d = dayOf(dayKeyOf(message.createdTimestamp));

    for (const p of parsed.players) {
      const key = p.name.toLowerCase();
      if (!data.players[key]) {
        data.players[key] = { name: p.name, coins: 0, presents: 0, matches: 0 };
      }
      const pl = data.players[key];
      pl.coins += parsed.coins;
      pl.presents += parsed.presents;
      pl.matches += p.matches;

      d.coins += parsed.coins;
      d.presents += parsed.presents;
      d.matches += p.matches;
    }

    processed.add(message.id);
    return true;
  }
  return false;
}

// Baca ulang seluruh channel notifikasi dari awal (lama → baru)
async function rescanChannel(channel) {
  let before;
  const all = [];
  while (true) {
    const options = { limit: 100 };
    if (before) options.before = before;
    const batch = await channel.messages.fetch(options);
    if (!batch.size) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  all.reverse();

  let counted = 0;
  for (const msg of all) {
    if (processMessage(msg)) counted++;
  }
  saveData();
  return { scanned: all.length, counted };
}

// ===================== REKAP OTOMATIS =====================
let queue = Promise.resolve();

async function doRefresh() {
  const { recapChannelId, recapMessageId } = data.settings;
  if (!recapChannelId) return;

  const channel = await client.channels.fetch(recapChannelId).catch(() => null);
  if (!channel) return;

  const embed = buildMetricEmbed();

  if (recapMessageId) {
    const msg = await channel.messages.fetch(recapMessageId).catch(() => null);
    if (msg) {
      await msg.edit({ content: '', embeds: [embed] });
      return;
    }
  }

  const sent = await channel.send({ embeds: [embed] });
  data.settings.recapMessageId = sent.id;
  saveData();
}

function refreshRecap() {
  queue = queue.then(doRefresh).catch((err) => console.error('Gagal update rekap:', err.message));
  return queue;
}

// DM owner server sekali per hari saat target tercapai
async function checkTarget(guild) {
  const target = Number(data.config.dailyTarget) || 0;
  if (!target || !guild) return;

  const key = todayKey();
  const d = dayOf(key);
  if (d.notified || d.presents < target) return;

  d.notified = true;
  saveData();

  try {
    const owner = await guild.fetchOwner();
    await owner.send(
      `🎉 **${brand()}** — Target harian tercapai!\n` +
        `🎁 Present hari ini: ${fmt(d.presents)} / ${fmt(target)}\n` +
        `📅 ${key} (WIB)`
    );
  } catch (err) {
    console.error('Gagal DM owner:', err.message);
  }
}

// ===================== NOTIFIKASI MASUK =====================
client.on(Events.MessageCreate, async (message) => {
  try {
    if (processMessage(message)) {
      saveData();
      await refreshRecap();
      await checkTarget(message.guild);
    }
  } catch (err) {
    console.error('Error notifikasi:', err);
  }
});

// ===================== SLASH COMMANDS =====================
const commands = [
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Atur channel notifikasi dan rekap (admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addChannelOption((o) =>
      o.setName('notifikasi').setDescription('Channel tempat Match Report masuk').setRequired(true))
    .addChannelOption((o) =>
      o.setName('rekap').setDescription('Channel untuk pesan rekap otomatis').setRequired(true)),

  new SlashCommandBuilder().setName('metric').setDescription('Lihat fleet metric'),

  new SlashCommandBuilder()
    .setName('leaderboard')
    .setDescription('Lihat peringkat pemain')
    .addStringOption((o) =>
      o
        .setName('urut')
        .setDescription('Urutkan berdasarkan')
        .addChoices({ name: 'Present', value: 'present' }, { name: 'Coin', value: 'coin' })
    ),

  new SlashCommandBuilder()
    .setName('profile')
    .setDescription('Statistik lengkap satu pemain')
    .addStringOption((o) =>
      o.setName('username').setDescription('Nama pemain').setRequired(true)),

  new SlashCommandBuilder()
    .setName('history')
    .setDescription('Riwayat reward per hari')
    .addIntegerOption((o) =>
      o.setName('hari').setDescription('Berapa hari terakhir (1-25)').setMinValue(1).setMaxValue(25)),

  new SlashCommandBuilder()
    .setName('rescan')
    .setDescription('Baca ulang seluruh channel notifikasi dari awal (admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName('reset')
    .setDescription('Reset present semua pemain (admin)')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder().setName('ping').setDescription('Cek koneksi bot'),
  new SlashCommandBuilder().setName('help').setDescription('Daftar perintah'),
];

async function denyAdmin(i) {
  return i.reply({ content: '⛔ Perintah ini khusus admin.', flags: MessageFlags.Ephemeral });
}

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;

  try {
    switch (i.commandName) {
      case 'setup': {
        if (!isAdmin(i)) return denyAdmin(i);
        const notify = i.options.getChannel('notifikasi');
        const recap = i.options.getChannel('rekap');

        data.settings.notifyChannelId = notify.id;
        data.settings.recapChannelId = recap.id;
        data.settings.recapMessageId = null;
        saveData();

        await i.deferReply({ flags: MessageFlags.Ephemeral });
        await refreshRecap();
        return i.editReply(
          `✅ Setup selesai.\n📥 Notifikasi: <#${notify.id}>\n📊 Rekap: <#${recap.id}>\n\nJalankan /rescan untuk membaca riwayat lama.`
        );
      }

      case 'metric':
        return i.reply({ embeds: [buildMetricEmbed()] });

      case 'leaderboard': {
        const by = i.options.getString('urut') || data.config.sortBy || 'present';
        return i.reply({ embeds: [buildLeaderboardEmbed(by)] });
      }

      case 'profile': {
        const name = i.options.getString('username');
        const p = data.players[name.toLowerCase()];
        if (!p) {
          return i.reply({ content: `❌ Pemain **${name}** tidak ditemukan.`, flags: MessageFlags.Ephemeral });
        }
        return i.reply({ embeds: [buildProfileEmbed(p)] });
      }

      case 'history': {
        const days = i.options.getInteger('hari') || 7;
        return i.reply({ embeds: [buildHistoryEmbed(days)] });
      }

      case 'rescan': {
        if (!isAdmin(i)) return denyAdmin(i);
        const id = data.settings.notifyChannelId;
        if (!id) {
          return i.reply({ content: '❌ Jalankan /setup dulu.', flags: MessageFlags.Ephemeral });
        }
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const channel = await client.channels.fetch(id);
        const result = await rescanChannel(channel);
        await refreshRecap();
        await checkTarget(channel.guild);
        return i.editReply(
          `✅ Rescan selesai.\n📨 Pesan dibaca: ${fmt(result.scanned)}\n➕ Notifikasi baru dihitung: ${fmt(result.counted)}`
        );
      }

      case 'reset': {
        if (!isAdmin(i)) return denyAdmin(i);

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId('reset_yes').setLabel('Ya, reset present').setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId('reset_no').setLabel('Batal').setStyle(ButtonStyle.Secondary)
        );

        await i.reply({
          content:
            '⚠️ **Reset present semua pemain?**\nCoin TIDAK ikut direset. Riwayat harian present juga direset. Data akan di-backup dulu.',
          components: [row],
          flags: MessageFlags.Ephemeral,
        });

        const msg = await i.fetchReply();
        try {
          const btn = await msg.awaitMessageComponent({
            componentType: ComponentType.Button,
            filter: (b) => b.user.id === i.user.id,
            time: 30_000,
          });

          if (btn.customId === 'reset_no') {
            return btn.update({ content: '❌ Reset dibatalkan.', components: [] });
          }

          backupData();
          for (const p of Object.values(data.players)) p.presents = 0;
          for (const d of Object.values(data.daily)) {
            d.presents = 0;
            d.notified = false;
          }
          saveData();
          await refreshRecap();

          return btn.update({
            content: '✅ Present semua pemain sudah direset. Coin tidak ikut direset.',
            components: [],
          });
        } catch {
          return i.editReply({ content: '⌛ Waktu konfirmasi habis. Reset dibatalkan.', components: [] });
        }
      }

      case 'ping':
        return i.reply(`🏓 Pong! WebSocket ${client.ws.ping} ms`);

      case 'help':
        return i.reply({ embeds: [buildHelpEmbed()] });
    }
  } catch (err) {
    console.error(`Error /${i.commandName}:`, err);
    const payload = { content: '❌ Terjadi error. Cek log di Termux.', flags: MessageFlags.Ephemeral };
    if (i.deferred || i.replied) await i.followUp(payload).catch(() => {});
    else await i.reply(payload).catch(() => {});
  }
});

// ===================== STARTUP =====================
async function configPrompt() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log('\n🛠️  SETUP CONFIG');
  console.log('Tekan Enter untuk memakai nilai di dalam kurung [ ].\n');

  for (const f of FIELDS) {
    const current = data.config[f.key] ?? f.default ?? '';
    const shown = f.secret && current ? '****' + String(current).slice(-4) : current;

    while (true) {
      const label = `${f.label}${shown !== '' ? ` [${shown}]` : ''}`;
      const answer = (await rl.question(`${label}\n💡 ${f.hint}\n> `)).trim();
      let value = answer === '' ? String(current) : answer;

      if (f.number) value = value.replace(/[^\d]/g, '');
      if (f.choices && !f.choices.includes(value)) {
        console.log(`❌ Pilih salah satu: ${f.choices.join(' / ')}\n`);
        continue;
      }
      if (f.required && !value) {
        console.log('❌ Field ini wajib diisi.\n');
        continue;
      }
      data.config[f.key] = value;
      console.log('');
      break;
    }
  }

  rl.close();
  saveData();
  console.log('✅ Config tersimpan.\n');
}

client.once(Events.ClientReady, async (c) => {
  console.log(`✅ Login sebagai ${c.user.tag}`);

  try {
    const rest = new REST({ version: '10' }).setToken(data.config.token);
    await rest.put(
      Routes.applicationGuildCommands(data.config.clientId, data.config.guildId),
      { body: commands.map((cmd) => cmd.toJSON()) }
    );
    console.log('✅ Slash command siap dipakai.');
  } catch (err) {
    console.error('Gagal daftar command:', err.message);
  }

  await refreshRecap();

  // Rekap di-update saat ganti hari (00:00 WIB) supaya progress harian kembali 0
  let lastDay = todayKey();
  setInterval(() => {
    const now = todayKey();
    if (now !== lastDay) {
      lastDay = now;
      refreshRecap();
    }
  }, 60_000);
});

async function main() {
  const onlyConfig = process.argv.includes('--config');

  if (onlyConfig || !data.config.token) {
    await configPrompt();
    if (onlyConfig) process.exit(0);
  }

  client.login(data.config.token).catch((err) => {
    console.error('❌ Gagal login. Cek token dengan: node index.js --config');
    console.error(err.message);
    process.exit(1);
  });
}

main();
