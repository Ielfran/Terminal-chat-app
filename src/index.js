import axios from 'axios';
import readline from 'readline';
import { io } from 'socket.io-client';
import fs from 'fs';
import path from 'path';
import open from 'open';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });

const BASE_URL = 'http://localhost:3000';
axios.defaults.headers.common['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ── State ─────────────────────────────────────────────────────────────────────

let token        = null;
let accessToken  = null;
let refreshToken = null;
let sessionId    = null;
let currentUser  = null;
let socket       = null;
let currentRoom  = 'general';
let currentChat  = { id: 'general', type: 'room', recipientId: null };
let inChat       = false;
let refreshInterval = null;

let recipientOnline = false;
let onlineUserIds   = new Set();

let userPrivateKey = null;
let userPublicKey  = null;
let userPassword   = null;
let currentCallId    = null;   // callId while in an active call
let incomingCallId   = null;   // callId of a ringing call not yet answered
let incomingCallFrom = null;   // caller's username

let availablePersonalChats = [];

const availableGroups = [
  { id: 'group1', name: 'General',   code: 'GEN123'  },
  { id: 'group2', name: 'Tech Talk', code: 'TECH456' },
  { id: 'group3', name: 'Gaming',    code: 'GAME789' }
];

// ── Display helpers ───────────────────────────────────────────────────────────

const colors = {
  reset:   '\x1b[0m',
  bright:  '\x1b[1m',
  dim:     '\x1b[2m',
  green:   '\x1b[32m',
  yellow:  '\x1b[33m',
  blue:    '\x1b[34m',
  magenta: '\x1b[35m',
  cyan:    '\x1b[36m',
  red:     '\x1b[31m'
};

const getAlertIcon = (type) => ({
  NEW_DEVICE_LOGIN:     '🆕',
  SESSION_TERMINATED:   '🔚',
  FORCE_LOGOUT:         '⚠️',
  TOKEN_THEFT_DETECTED: '🚨',
  SESSION_EXPIRING:     '⏰',
  SUSPICIOUS_ACTIVITY:  '⚠️'
}[type] || '🔔');

const getSeverityColor = (s) => ({
  CRITICAL: colors.red,
  HIGH:     colors.magenta,
  MEDIUM:   colors.cyan,
  LOW:      colors.green
}[s] || colors.yellow);

const personalChatId = (a, b) => [a, b].sort().join('_');

const formatDuration = (sec) => {
  const m = String(Math.floor(sec / 60)).padStart(2,'0');
  const s = String(sec % 60).padStart(2,'0');
  return `${m}:${s}`;
};

const checkServerHealth = async () => {
  try { return (await axios.get(`${BASE_URL}/health`)).data.status === 'ok'; }
  catch { return false; }
};

const printMessage = (msg) => {
  const cur = rl.line;
  readline.cursorTo(process.stdout, 0);
  readline.clearLine(process.stdout, 0);
  console.log(msg);
  if (currentUser && inChat) {
    rl.setPrompt(`${currentUser.username}@${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}> `);
    rl.prompt();
    if (cur) rl.write(cur);
  }
};

// ── Encryption ────────────────────────────────────────────────────────────────

const initEncryption = async (password) => {
  try {
    const r = await axios.post(`${BASE_URL}/encryption/init`, { password },
      { headers: { Authorization: `Bearer ${accessToken}` } });
    userPublicKey  = r.data.publicKey;
    userPrivateKey = r.data.privateKey;
    console.log('🔐 Encryption initialized');
    console.log(`🔑 Your key fingerprint: ${r.data.fingerprint}`);
    console.log('   Share this with contacts to verify your identity\n');
    return true;
  } catch (err) {
    console.log('⚠️ Encryption not available:', err.response?.data?.error || err.message);
    return false;
  }
};

const encryptMessage = async (message, recipientId) => {
  try {
    const r = await axios.post(`${BASE_URL}/encryption/encrypt`,
      { message, recipientId },
      { headers: { Authorization: `Bearer ${accessToken}` } });
    return r.data.encryptedBundle;
  } catch (err) {
    console.log('❌ Failed to encrypt:', err.response?.data?.error || err.message);
    return null;
  }
};

const decryptMessage = async (encryptedBundle) => {
  try {
    const r = await axios.post(`${BASE_URL}/encryption/decrypt`,
      { encryptedBundle, password: userPassword },
      { headers: { Authorization: `Bearer ${accessToken}` } });
    return r.data.decrypted;
  } catch { return null; }
};

const verifyContact = async (contactId, fingerprint) => {
  try {
    const r = await axios.post(`${BASE_URL}/encryption/verify`,
      { contactId, fingerprint },
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(r.data.verified
      ? `✅ Verified: ${contactId}'s key fingerprint matches`
      : `⚠️ Warning: ${contactId}'s key fingerprint does NOT match!`);
    return r.data.verified;
  } catch (err) {
    console.log('❌ Failed to verify contact:', err.response?.data?.error || err.message);
    return false;
  }
};

const showMyFingerprint = async () => {
  try {
    const r = await axios.get(`${BASE_URL}/encryption/fingerprint`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('\n🔑 YOUR ENCRYPTION KEY FINGERPRINT');
    console.log('━'.repeat(40));
    console.log(r.data.fingerprint);
    console.log('\n💡 Share with contacts. They can run: /verify <userId> <fingerprint>\n');
  } catch (err) {
    console.log('❌ Failed to get fingerprint:', err.response?.data?.error || err.message);
  }
};

// ── Search ────────────────────────────────────────────────────────────────────
//
// Two-path strategy:
//
//   personal chats  → GET /chat/:chatId/messages   (returns encrypted bundles)
//                     decrypt each bundle client-side
//                     filter by search term in memory
//
//   room / group    → GET /search  (server-side MongoDB $text search)
//
// This means /search always works for personal chats even though the server
// never stores plaintext for those messages.
//
// Usage:
//   /search <term>
//   /search <term> --here            (current chat only)
//   /search --sender rame
//   /search --from 2026-03-20
//   /search --to   2026-03-22
//   /search <term> --type room|group
//   /search <term> --limit 10
//   /search --help

const searchMessages = async (args) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }

  if (!args.length || (args.length === 1 && args[0] === '--help')) {
    console.log('\n📋 SEARCH USAGE');
    console.log('━'.repeat(55));
    console.log('  /search <term>                     full-text search');
    console.log('  /search <term> --here              current chat only');
    console.log('  /search <term> --sender <name>     filter by sender');
    console.log('  /search <term> --from YYYY-MM-DD   from date');
    console.log('  /search <term> --to   YYYY-MM-DD   to date');
    console.log('  /search <term> --type room|group   by chat type');
    console.log('  /search <term> --limit N           max results');
    console.log('\n  Personal chats are decrypted locally — all messages searchable.');
    console.log('  Room / group chats use server-side full-text index.');
    console.log('━'.repeat(55) + '\n');
    return;
  }

  // ── Parse args ──────────────────────────────────────────────────────────────
  const flags = {};
  const terms = [];
  let i = 0;
  while (i < args.length) {
    if (args[i].startsWith('--')) {
      const key = args[i].slice(2);
      const val = args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : null;
      flags[key] = val ?? true;
      i += val ? 2 : 1;
    } else {
      terms.push(args[i]);
      i++;
    }
  }

  const query   = terms.join(' ');
  const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Determine the effective chat context when --here is used
  const hereChat = (flags.here && inChat && currentChat.id !== 'general') ? currentChat : null;

  // Determine which path to take:
  //   - if --here inside a personal chat  → client-side
  //   - if --type personal                → client-side (but need chatId too; warn user)
  //   - otherwise                         → server-side
  const isPersonalSearch =
    (hereChat && hereChat.type === 'personal') ||
    flags.type === 'personal';

  // ── PATH A: client-side decryption search (personal chats) ──────────────────
  if (isPersonalSearch) {
    if (!hereChat) {
      console.log('❌ Client-side personal search requires --here (open the personal chat first).');
      console.log('   Navigate into a personal chat, then run /search <term> --here');
      return;
    }

    console.log(`\n🔍 Searching personal chat locally (decrypting messages)...`);

    try {
      const params = new URLSearchParams({ chatType: 'personal' });
      if (flags.from) params.set('from', flags.from);
      if (flags.to)   params.set('to',   flags.to);
      if (flags.limit) params.set('limit', Math.min(parseInt(flags.limit) || 500, 1000));

      const r = await axios.get(
        `${BASE_URL}/chat/${hereChat.id}/messages?${params.toString()}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      const rawMessages = r.data.messages || [];
      const myId        = currentUser.id.toString();

      console.log(`   Decrypting ${rawMessages.length} messages...`);

      const results = [];

      for (const msg of rawMessages) {
        // Skip if sender filter is set and doesn't match
        if (flags.sender &&
            !msg.senderName.toLowerCase().includes(flags.sender.toLowerCase())) continue;

        let plaintext = null;

        if (msg.isEncrypted) {
          const isMine   = msg.senderId === myId;
          const rawBundle = isMine ? msg.encryptedContentForSender : msg.encryptedContent;

          if (rawBundle) {
            try {
              const bundle = typeof rawBundle === 'string' ? JSON.parse(rawBundle) : rawBundle;
              plaintext    = await decryptMessage(bundle);
            } catch { /* bundle parse error — skip */ }
          }
        } else {
          plaintext = msg.content;
        }

        if (!plaintext) continue;

        // Apply text filter
        if (query && !plaintext.toLowerCase().includes(query.toLowerCase())) continue;

        results.push({ ...msg, plaintext });
      }

      _printSearchResults(results, query, flags, 'personal', true);
    } catch (err) {
      if (err.response?.status === 403)
        console.log('❌ Access denied — you are not a participant of this chat.');
      else
        console.log('❌ Client-side search failed:', err.response?.data?.error || err.message);
    }

    return;
  }

  // ── PATH B: server-side $text search (room / group) ─────────────────────────
  const params = new URLSearchParams();

  if (query)         params.set('q',        query);
  if (flags.sender)  params.set('sender',   flags.sender);
  if (flags.from)    params.set('from',     flags.from);
  if (flags.to)      params.set('to',       flags.to);
  if (flags.type)    params.set('chatType', flags.type);
  if (flags.limit)   params.set('limit',    flags.limit);

  if (hereChat) {
    params.set('chatId',   hereChat.id);
    params.set('chatType', hereChat.type);
  }

  if (![...params].length) {
    console.log('❌ Provide at least a search term or one of: --sender, --from, --to');
    console.log('   Run /search --help for usage.');
    return;
  }

  try {
    const r = await axios.get(`${BASE_URL}/search?${params.toString()}`,
      { headers: { Authorization: `Bearer ${accessToken}` } });

    _printSearchResults(r.data.results || [], query, flags, flags.type || 'all', false);
  } catch (err) {
    if (err.response?.status === 400)
      console.log('❌ ' + err.response.data.error);
    else
      console.log('❌ Search failed:', err.response?.data?.error || err.message);
  }
};

/**
 * Shared result printer used by both search paths.
 * `isLocal` = true means results already have a `plaintext` field (client-side path).
 */
const _printSearchResults = (results, query, flags, chatTypeLabel, isLocal) => {
  const total  = results.length;
  const limited = flags.limit ? results.slice(0, parseInt(flags.limit)) : results;
  const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  console.log('\n' + '━'.repeat(60));

  if (query) console.log(`🔍 Results for "${query}" — ${total} found`);
  else       console.log(`🔍 Search results — ${total} found`);

  if (flags.sender) console.log(`   Sender  : ${flags.sender}`);
  if (flags.from)   console.log(`   From    : ${flags.from}`);
  if (flags.to)     console.log(`   To      : ${flags.to}`);
  if (flags.here)   console.log(`   Scope   : current chat`);
  if (flags.type)   console.log(`   Type    : ${flags.type}`);
  if (isLocal)      console.log(`   Method  : client-side (decrypted locally)`);

  console.log('━'.repeat(60));

  if (!limited.length) {
    console.log('   No messages found.');
  } else {
    limited.forEach((msg, idx) => {
      // Use decrypted plaintext for client-side results, content for server-side
      const raw     = isLocal ? (msg.plaintext || '') : (msg.content || '');
      const content = query
        ? raw.replace(new RegExp(`(${escapeRegex(query)})`, 'gi'), '【$1】')
        : raw;

      const typeLabel =
        (msg.chatType || chatTypeLabel) === 'personal' ? '🔒 personal' :
        (msg.chatType || chatTypeLabel) === 'group'    ? '👥 group'    :
                                                          '💬 room';

      const sender = isLocal ? msg.senderName : msg.sender;
      const date   = msg.date || new Date(msg.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
      const time   = msg.time || new Date(msg.createdAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });

      console.log(`\n   ${idx + 1}. [${date}  ${time}]  ${sender}`);
      console.log(`      ${content}`);
      console.log(`      ${typeLabel}`);
    });
  }

  console.log('\n' + '━'.repeat(60) + '\n');
};

// ── Auth ──────────────────────────────────────────────────────────────────────

const menu = () => {
  inChat = false;
  console.log('\n=== Terminal Chat Client ===');
  console.log('1. Login\n2. Register\n3. Exit');
  rl.question('\nChoose an option: ', (input) => {
    if (!input?.trim()) { console.log('❌ Please enter an option'); menu(); return; }
    handleChoice(input.trim());
  });
};

const handleChoice = async (choice) => {
  switch (choice) {
    case '1': promptLogin();    break;
    case '2': promptRegister(); break;
    case '3': console.log('Goodbye!'); cleanup(); process.exit(0); break;
    default:  console.log('Invalid option'); menu();
  }
};

const promptLogin = () => {
  rl.question('Username: ', (username) => {
    rl.question('Password: ', async (password) => {
      try {
        const response = await axios.post(`${BASE_URL}/login`, { username, password });

        token        = response.data.token;
        accessToken  = response.data.accessToken;
        refreshToken = response.data.refreshToken;
        sessionId    = response.data.sessionId;
        currentUser  = response.data.user;
        userPassword = password;

        console.log('\n✅ Login successful!');
        console.log(`Welcome, ${currentUser.username}!`);
        console.log('Access Token:', accessToken.substring(0, 20) + '...');
        if (refreshToken) console.log('✅ Refresh token stored in memory');
        else              console.log('⚠️ No refresh token received.');

        await initEncryption(password);
        await fetchAvailableUsers();
        setupTokenRefresh();
        showAuthenticatedMenu();
      } catch (err) {
        console.error('❌ Login failed:', err.response?.data?.error || err.message);
        menu();
      }
    });
  });
};

const promptRegister = () => {
  rl.question('Username: ', (username) => {
    rl.question('Password (min 6 chars): ', async (password) => {
      try {
        await axios.post(`${BASE_URL}/register`, { username, password });
        console.log('\n✅ Registration successful! You can now login.');
        menu();
      } catch (err) {
        console.error('❌ Registration failed:', err.response?.data?.error || err.message);
        menu();
      }
    });
  });
};

const fetchAvailableUsers = async () => {
  try {
    const r = await axios.get(`${BASE_URL}/users`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    const users = r.data.users || r.data || [];
    availablePersonalChats = users
      .filter(u => u._id.toString() !== currentUser.id?.toString())
      .map(u => ({ id: u._id.toString(), name: u.username }));
    console.log(`👥 Loaded ${availablePersonalChats.length} user(s) for personal chat`);
  } catch {
    availablePersonalChats = [];
  }
};

// ── Authenticated menu ────────────────────────────────────────────────────────

const showAuthenticatedMenu = () => {
  inChat = false;
  console.log('\n=== Authenticated Menu ===');
  console.log('1. 💬 Start Personal Chat   🔒 encrypted (history decryptable)');
  console.log('2. 👥 Join Group Chat');
  console.log('3. 🔌 Connect to General Chat   (NOT encrypted — by design)');
  console.log('4. 🔑 Verify Token');
  console.log('5. 📱 View My Devices');
  console.log('6. 🚪 Logout');
  console.log('\n💡 Commands: /fingerprint, /verify, /devices, /alerts, /search, /help');

  rl.question('\nChoose an option: ', async (input) => {
    if (!input?.trim()) { console.log('❌ Please enter an option'); showAuthenticatedMenu(); return; }
    if (input.startsWith('/')) { await handleCommand(input); showAuthenticatedMenu(); return; }
    switch (input) {
      case '1': showPersonalChats();   break;
      case '2': showGroups();          break;
      case '3': console.log('Connecting...'); connectWebSocket(); break;
      case '4': await verifyToken();   showAuthenticatedMenu(); break;
      case '5': await listSessions();  showAuthenticatedMenu(); break;
      case '6': await logout();        break;
      default:  console.log('Invalid option'); showAuthenticatedMenu();
    }
  });
};

// ── Session management ────────────────────────────────────────────────────────

const listSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r    = await axios.get(`${BASE_URL}/sessions`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    const data = r.data.data;
    console.log('\n' + '━'.repeat(60));
    console.log(`📊 YOUR ACTIVE SESSIONS (${data.total})`);
    console.log('━'.repeat(60));
    if (!data.sessions.length) {
      console.log('No active sessions found');
    } else {
      data.sessions.forEach(s => {
        const cur = s.isCurrent ? ' (CURRENT)' : '';
        console.log(`\n${s.device.icon} ${s.device.name}${cur}`);
        console.log(`   • Location: ${s.location.formatted} ${s.location.flag}`);
        console.log(`   • Logged in: ${s.loggedInAgo}  Last active: ${s.lastActiveAgo}`);
        console.log(`   • Session ID: ${s.sessionId.substring(0, 8)}...`);
        console.log(`   • Status: ${s.isTrusted ? '✓ Trusted' : '⚠️ New device'}`);
      });
    }
    console.log('\n' + '━'.repeat(60));
    console.log('Commands: /logout <id>  /logout-other  /trust <id>  /devices details <id>');
    console.log('━'.repeat(60) + '\n');
  } catch (err) {
    if (err.response?.status === 401) {
      const ok = await refreshAccessToken();
      if (ok) await listSessions();
      else console.log('❌ Session expired. Please login again.');
    } else {
      console.log('❌ Failed to get sessions:', err.response?.data?.error || err.message);
    }
  }
};

const showSessionDetails = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const { data: { data: s } } = await axios.get(`${BASE_URL}/sessions/${sId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('\n' + '━'.repeat(60) + '\n📋 SESSION DETAILS\n' + '━'.repeat(60));
    console.log(`Session ID: ${s.sessionId}`);
    console.log(`Device: ${s.device.icon} ${s.device.name}`);
    console.log(`OS: ${s.device.fullOs}  Browser: ${s.device.fullBrowser}`);
    console.log(`Location: ${s.location.formatted} ${s.location.flag}  IP: ${s.ipAddress}`);
    console.log(`Logged in: ${s.loggedInAgo}  Last active: ${s.lastActiveAgo}`);
    console.log(`Expires: ${s.expiresIn}  Visits: ${s.visitCount}`);
    console.log(`Status: ${s.isTrusted ? '✓ Trusted' : '⚠️ Not trusted'}`);
    console.log('━'.repeat(60) + '\n');
  } catch (err) {
    console.log(err.response?.status === 404
      ? '❌ Session not found'
      : '❌ ' + (err.response?.data?.error || err.message));
  }
};

const logoutSession = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    await axios.delete(`${BASE_URL}/sessions/${sId}`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('✅ Session terminated successfully');
    await listSessions();
  } catch (err) {
    console.log(err.response?.status === 400
      ? '❌ Cannot terminate current session. Use /logout instead.'
      : '❌ ' + (err.response?.data?.error || err.message));
  }
};

const logoutAllOtherDevices = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/logout-all`, {},
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const trustDevice = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    await axios.post(`${BASE_URL}/sessions/${sId}/trust`, {},
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('✅ Device marked as trusted');
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const verifyToken = async () => {
  try {
    const t = accessToken || token;
    if (!t) { console.log('❌ No token available'); return; }
    const r = await axios.post(`${BASE_URL}/verify`, {},
      { headers: { Authorization: `Bearer ${t}` } });
    console.log('✅ Token is valid! User:', r.data.user);
  } catch {
    console.log('❌ Token is invalid or expired');
    if (refreshToken && await refreshAccessToken()) console.log('✅ Token refreshed');
  }
};

const cleanupOldSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/cleanup`, {},
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const cleanupAllSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/cleanup-all`, {},
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const forceLogoutSession = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/${sId}/force-logout`, {},
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const checkSuspiciousSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.get(`${BASE_URL}/sessions/suspicious`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!r.data.data.length) { console.log('✅ No suspicious sessions found'); return; }
    console.log('\n⚠️ SUSPICIOUS SESSIONS FOUND');
    r.data.data.forEach(s => {
      console.log(`\n🔴 ${s.sessionId} | Risk: ${s.riskScore}/100`);
      s.reasons.forEach(reason => console.log(`   • ${reason}`));
    });
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

// ── Token refresh ─────────────────────────────────────────────────────────────

const refreshAccessToken = async () => {
  if (!refreshToken) { console.log('❌ No refresh token available'); return false; }
  try {
    const r = await axios.post(`${BASE_URL}/refresh`, { refreshToken });
    accessToken = r.data.accessToken;
    if (r.data.refreshToken) {
      refreshToken = r.data.refreshToken;
    } else {
      console.log('⚠️ Server did not return a new refresh token. Please login again.');
      cleanup(); menu(); return false;
    }
    console.log('✅ Token refreshed successfully!');
    return true;
  } catch (err) {
    console.log('❌ Failed to refresh token:', err.response?.data?.error || err.message);
    if (err.response?.data?.error?.includes('Security alert') ||
        err.response?.data?.error?.includes('token reuse')) {
      console.log('\n🔐 SECURITY ALERT: Possible token theft! All sessions terminated.\n');
      cleanup(); menu();
    } else if (err.response?.status === 401) {
      console.log('⚠️ Session expired. Please login again.');
      cleanup(); menu();
    }
    return false;
  }
};

const setupTokenRefresh = () => {
  if (refreshInterval) clearInterval(refreshInterval);
  refreshInterval = setInterval(async () => {
    if (refreshToken && isTokenExpired()) await refreshAccessToken();
  }, 5 * 60 * 1000);
};

const isTokenExpired = () => {
  if (!accessToken) return true;
  try {
    const p = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return p.exp * 1000 - Date.now() < 5 * 60 * 1000;
  } catch { return true; }
};

// ── Alerts ────────────────────────────────────────────────────────────────────

const getAlertHistory = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r      = await axios.get(`${BASE_URL}/alerts/history`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    const alerts = r.data.data;
    if (!alerts.length) { console.log('No alerts found'); return; }
    console.log('\n' + '━'.repeat(60) + '\n🔔 ALERT HISTORY\n' + '━'.repeat(60));
    alerts.forEach(alert => {
      const sColor = getSeverityColor(alert.severity);
      console.log(`\n${getAlertIcon(alert.type)} ${alert.title} [${sColor}${alert.severity}${colors.reset}]`);
      console.log(`   📅 ${new Date(alert.timestamp).toLocaleString()}`);
      console.log(`   📝 ${alert.message}`);
      if (alert.details?.device)   console.log(`   💻 Device: ${alert.details.device}`);
      if (alert.details?.location) console.log(`   📍 Location: ${alert.details.location}`);
      if (alert.actions?.length)   console.log(`   ⚡ Actions: ${alert.actions.map(a => a.label).join(', ')}`);
      console.log(`   🆔 ID: ${alert.id}`);
    });
    console.log('━'.repeat(60) + '\n');
  } catch (err) { console.log('❌ Failed to get alerts:', err.response?.data?.error || err.message); }
};

const clearAlerts = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    await axios.delete(`${BASE_URL}/alerts`,
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('✅ All alerts cleared');
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const respondToAlert = async (alertId, action) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/alerts/${alertId}/respond`,
      { action },
      { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    if (action === 'trust_device') await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

// ── Chat navigation ───────────────────────────────────────────────────────────

const showPersonalChats = () => {
  console.log('\n=== Available Users for Personal Chats (🔒 E2E Encrypted) ===');
  if (!availablePersonalChats.length) {
    console.log('⚠️ No other users found. Register another account to test.');
    rl.question('\nPress Enter to go back: ', () => showAuthenticatedMenu());
    return;
  }
  availablePersonalChats.forEach((u, i) => console.log(`${i + 1}. ${u.name} (ID: ${u.id})`));
  console.log('0. Back to Menu');
  rl.question('\nSelect user number: ', (input) => {
    if (input === '0') { showAuthenticatedMenu(); return; }
    const idx = parseInt(input) - 1;
    if (!isNaN(idx) && idx >= 0 && idx < availablePersonalChats.length)
      startPersonalChat(availablePersonalChats[idx].id);
    else { console.log('❌ Invalid selection.'); showPersonalChats(); }
  });
};

const startPersonalChat = (recipientId) => {
  const user = availablePersonalChats.find(u => u.id === recipientId);
  if (!user) { console.log('❌ User not found.'); showPersonalChats(); return; }

  const canonicalId = personalChatId(currentUser.id, recipientId);
  currentChat = { id: canonicalId, type: 'personal', recipientId };
  currentRoom = `personal:${canonicalId}`;

  console.log(`\nStarting 🔒 encrypted personal chat with ${user.name}...`);
  console.log('   Each pair has its own private room. History is decryptable.');

  if (!socket || !socket.connected) {
    connectWebSocket(true, canonicalId, 'personal');
  } else {
    socket.emit('join-chat', { chatId: canonicalId, chatType: 'personal' });
  }
};

const showGroups = () => {
  console.log('\n=== Available Group Chats ===');
  availableGroups.forEach((g, i) => console.log(`${i + 1}. ${g.name} (ID: ${g.id})`));
  console.log('0. Back to Menu');
  rl.question('\nSelect group number: ', (input) => {
    if (input === '0') { showAuthenticatedMenu(); return; }
    const idx = parseInt(input) - 1;
    if (!isNaN(idx) && idx >= 0 && idx < availableGroups.length)
      joinGroupChat(availableGroups[idx].id);
    else { console.log('❌ Invalid selection.'); showGroups(); }
  });
};

const joinGroupChat = (groupId) => {
  const group = availableGroups.find(g => g.id === groupId) || { name: groupId };
  currentChat = { id: groupId, type: 'group', recipientId: null };
  currentRoom = `group:${groupId}`;
  console.log(`\nJoining group chat: ${group.name}...`);
  if (!socket || !socket.connected) connectWebSocket(true, groupId, 'group');
  else socket.emit('join-chat', { chatId: groupId, chatType: 'group' });
};

const enterChat = () => {
  inChat = true;
  if (currentChat.type === 'personal' && currentChat.recipientId) {
    recipientOnline = onlineUserIds.has(currentChat.recipientId.toString());
  } else {
    recipientOnline = true;
  }
  rl.setPrompt(`${currentUser.username}@${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}> `);
  rl.prompt();
};

const shareFile = async (filePath) => {
  if (!accessToken) {
    console.log('❌ You need to login first');
    return;
  }
  
  // Check if file exists
  if (!fs.existsSync(filePath)) {
    console.log(`❌ File not found: ${filePath}`);
    return;
  }
  
  const fileName = path.basename(filePath);
  const fileStats = fs.statSync(filePath);
  const fileSize = fileStats.size;
  
  console.log(`📁 Reading file: ${fileName} (${formatFileSize(fileSize)})`);
  
  // Read file
  const fileBuffer = fs.readFileSync(filePath);
  
  // Create form data
  const formData = new FormData();
  formData.append('file', new Blob([fileBuffer]), fileName);
  formData.append('chatId', currentChat.id);
  formData.append('chatType', currentChat.type);
  
  console.log('🔄 Uploading to server...');
  
  try {
    const response = await axios.post(`${BASE_URL}/files/upload`, formData, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'multipart/form-data'
      }
    });
    
    const { shareCode, fileName: savedName, fileSize: savedSize } = response.data.data;
    
    console.log(`✅ File uploaded successfully!`);
    console.log(`📎 Share code: ${shareCode}`);
    console.log(`💬 Share with others: /download ${shareCode}`);
    
    // Send WebSocket notification
    if (socket && socket.connected) {
      socket.emit('share-file', {
        chatId: currentChat.id,
        chatType: currentChat.type,
        fileId: response.data.data.fileId,
        shareCode: shareCode,
        fileName: savedName,
        fileSize: savedSize
      });
    }
    
  } catch (err) {
    console.log('❌ Upload failed:', err.response?.data?.error || err.message);
  }
};

const downloadFile = async (shareCode) => {
  if (!accessToken) {
    console.log('❌ You need to login first');
    return;
  }
  
  console.log(`🔍 Fetching file info...`);
  
  try {
    // Get file info first
    const infoRes = await axios.get(`${BASE_URL}/files/info/${shareCode}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    
    const file = infoRes.data.data;
    console.log(`📥 Downloading "${file.fileName}" (${file.fileSize})...`);
    
    // Download file
    const response = await axios.get(`${BASE_URL}/files/download/${shareCode}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: 'arraybuffer'
    });
    
    // Save to disk
    const fs = await import('fs');
    const path = await import('path');
    
    const downloadsDir = path.join(process.cwd(), 'downloads');
    if (!fs.existsSync(downloadsDir)) {
      fs.mkdirSync(downloadsDir);
    }
    
    const filePath = path.join(downloadsDir, file.fileName);
    fs.writeFileSync(filePath, Buffer.from(response.data));
    
    console.log(`✅ Download complete!`);
    console.log(`📁 Saved to: ${filePath}`);
    
  } catch (err) {
    console.log('❌ Download failed:', err.response?.data?.error || err.message);
  }
};

const listFiles = async () => {
  if (!accessToken) {
    console.log('❌ You need to login first');
    return;
  }
  
  try {
    const response = await axios.get(`${BASE_URL}/files/chat/${currentChat.id}/${currentChat.type}`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    
    const files = response.data.data;
    
    if (files.length === 0) {
      console.log('📁 No files shared in this chat');
      return;
    }
    
    console.log('\n' + '━'.repeat(60));
    console.log('📁 SHARED FILES IN THIS CHAT');
    console.log('━'.repeat(60));
    
    files.forEach((file, index) => {
      console.log(`\n${index + 1}. ${file.icon} ${file.fileName}`);
      console.log(`   Size: ${file.fileSize} | Downloads: ${file.downloadCount}`);
      console.log(`   Shared by: ${file.uploadedBy} on ${new Date(file.uploadedAt).toLocaleString()}`);
      console.log(`   Code: ${file.shareCode}`);
    });
    
    console.log('\n' + '━'.repeat(60));
    console.log('Commands:');
    console.log('  /download <code>  - Download a file');
    console.log('  /share <path>     - Share a file');
    console.log('━'.repeat(60) + '\n');
    
  } catch (err) {
    console.log('❌ Failed to list files:', err.response?.data?.error || err.message);
  }
};

const formatFileSize = (bytes) => {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};



/* AI stuff */
async function sendAIMessage(message) {
    // Check if we're already in a personal chat with AI
    const botUsername = 'AI_Assistant'; // or from config
    
    if (currentChat.type === 'personal' && currentChat.recipientId) {
        // Get user info to check if it's the bot
        const botUser = availablePersonalChats.find(u => u.name === botUsername);
        
        if (currentChat.recipientId === botUser?.id) {
            // Already in AI chat, send directly
            sendMessage(message);
            return;
        }
    }
    
    // Start new AI chat
    console.log(`🤖 Starting AI conversation...`);
    
    // Find bot user
    const botUser = availablePersonalChats.find(u => u.name === botUsername);
    
    if (!botUser) {
        console.log('❌ AI Assistant not found. Run "npm run create-bot" on server.');
        return;
    }
    
    // Start personal chat with AI
    startPersonalChat(botUser.id);
    
    // Wait a bit for chat to initialize
    setTimeout(() => {
        sendMessage(message);
    }, 500);
}

async function resetAIConversation() {
    if (!socket || !socket.connected) {
        console.log('❌ Not connected to chat server');
        return;
    }
    
    socket.emit('ai:reset', { chatId: currentChat.id });
    
    socket.once('ai:reset-confirm', (data) => {
        if (data.success) {
            console.log('🤖 AI conversation reset successfully');
        } else {
            console.log(`❌ ${data.message}`);
        }
    });
}

async function getAIStats() {
    if (!socket || !socket.connected) {
        console.log('❌ Not connected to chat server');
        return;
    }
    
    socket.emit('ai:stats', { chatId: currentChat.id });
    
    socket.once('ai:stats', (stats) => {
        if (stats && stats.messageCount !== undefined) {
            console.log('\n🤖 AI CONVERSATION STATS');
            console.log('━'.repeat(40));
            console.log(`Messages exchanged: ${stats.messageCount}`);
            console.log(`Started: ${new Date(stats.createdAt).toLocaleString()}`);
            console.log(`Last activity: ${new Date(stats.lastActivity).toLocaleString()}`);
            console.log(`Duration: ${stats.age} minutes`);
            console.log('━'.repeat(40));
        } else {
            console.log('📭 No active AI conversation');
        }
    });
}


// ── WebSocket ─────────────────────────────────────────────────────────────────

const connectWebSocket = (joinSpecific = false, chatId = null, chatType = null) => {
  if (!accessToken) { console.log('❌ No access token. Please login again.'); return; }

  socket = io('http://localhost:3000', {
    auth:       { token: accessToken },
    transports: ['websocket', 'polling']
  });

  socket.on('connect', () => {
    console.log('✅ Connected to chat server');
    if (joinSpecific && chatId && chatType) {
      socket.emit('join-chat', { chatId, chatType });
    } else {
      socket.emit('join-room', currentRoom);
    }
  });

  socket.on('connect_error', (err) => {
    console.log('❌ Connection error:', err.message);
    if (err.message.includes('auth') || err.message.includes('token')) {
      refreshAccessToken().then(ok => {
        if (ok) { socket.auth = { token: accessToken }; socket.connect(); }
      });
    }
  });

  socket.on('message-history', async ({ messages }) => {
    if (messages.length > 0) {
      console.log('\n📜 Previous messages:');
      console.log('-'.repeat(40));

      for (const msg of messages) {
        const isMine = msg.senderId?.toString() === currentUser.id?.toString();
        const sender = isMine ? 'You' : msg.senderName;
        const time   = new Date(msg.createdAt).toLocaleTimeString();

        if (msg.isEncrypted) {
          const rawBundle = isMine ? msg.encryptedContentForSender : msg.encryptedContent;
          if (rawBundle) {
            try {
              const bundle    = typeof rawBundle === 'string' ? JSON.parse(rawBundle) : rawBundle;
              const decrypted = await decryptMessage(bundle);
              if (decrypted) console.log(`[${time}] ${sender}: ${decrypted}`);
              else           console.log(`[${time}] ${sender}: [🔒 key mismatch]`);
            } catch {
              console.log(`[${time}] ${sender}: [🔒 could not parse bundle]`);
            }
          } else {
            console.log(`[${time}] ${sender}: [🔒 no decryptable copy]`);
          }
        } else {
          console.log(`[${time}] ${sender}: ${msg.content || ''}`);
        }
      }

      console.log('━'.repeat(40));
    } else {
      console.log('No previous messages in this chat');
    }

    if (currentChat.type === 'personal' && currentChat.recipientId && !recipientOnline) {
      const name = availablePersonalChats.find(u => u.id === currentChat.recipientId)?.name || 'The other person';
      console.log(`⏳ ${name} is not online yet. You can send messages once they connect.`);
    }

    enterChat();
  });

  socket.on('online-users', (users) => {
    onlineUserIds = new Set(users.map(u => u.id?.toString()));

    if (inChat && currentChat.type === 'personal' && currentChat.recipientId) {
      const was = recipientOnline;
      recipientOnline = onlineUserIds.has(currentChat.recipientId.toString());

      if (!was && recipientOnline) {
        const name = availablePersonalChats.find(u => u.id === currentChat.recipientId)?.name || 'The other person';
        printMessage(`✅ ${name} is online — you can now send messages!`);
      } else if (was && !recipientOnline) {
        const name = availablePersonalChats.find(u => u.id === currentChat.recipientId)?.name || 'The other person';
        printMessage(`⏳ ${name} went offline. Messages blocked until they reconnect.`);
      }
    }

    if (inChat) {
      console.clear();
      console.log(`👥 Online (${users.length}): ${users.map(u => u.username).join(', ')}`);
      console.log(`📍 Room: ${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}\n`);
      rl.prompt();
    }
  });

  socket.on('new-message', async (data) => {
    if (!inChat) return;
    if (data.from === currentUser.id || data.from === currentUser._id?.toString()) return;
    if (data.chatId && data.chatId !== currentChat.id) return;

    const username = data.fromUsername || data.senderName || 'Unknown';

    if (data.isEncrypted) {
      try {
        const bundle    = typeof data.content === 'string' ? JSON.parse(data.content) : data.content;
        const decrypted = await decryptMessage(bundle);
        printMessage(`🔒 [${data.chatType}] ${username}: ${decrypted || '[decryption failed]'}`);
      } catch {
        printMessage(`🔒 [${data.chatType}] ${username}: [encrypted — could not decrypt]`);
      }
    } else {
      printMessage(`💬 [${data.chatType}] ${username}: ${data.content}`);
    }
  });

  socket.on('message-sent', (data) => {
    if (!inChat) return;
    const time = new Date(data.createdAt).toLocaleTimeString();
    printMessage(`[${time}] 🔒 You: [delivered ✓]`);
  });

  socket.on('security-alert', (alert) => {
    console.log('\n' + '🔐'.repeat(20));
    const iconMap = {
      NEW_DEVICE_LOGIN: '🆕', FORCE_LOGOUT: '⚠️', SESSION_TERMINATED: '🔚',
      TOKEN_THEFT_DETECTED: '🚨', SESSION_EXPIRING: '⏰', SUSPICIOUS_ACTIVITY: '⚠️'
    };
    const sColor = getSeverityColor(alert.severity);
    console.log(`${iconMap[alert.type] || '🔐'} ${sColor}${alert.title || alert.type}${colors.reset}`);
    console.log('🔐'.repeat(20));
    console.log(alert.message || '');
    if (alert.details?.device)                  console.log(`\n💻 Device: ${alert.details.device}`);
    if (alert.details?.location)                console.log(`📍 Location: ${alert.details.location}`);
    if (alert.details?.ip)                      console.log(`🌍 IP: ${alert.details.ip}`);
    if (alert.details?.riskScore !== undefined) console.log(`📊 Risk: ${alert.details.riskScore}/100`);
    if (alert.timestamp) console.log(`🕐 ${new Date(alert.timestamp).toLocaleString()}`);
    if (alert.actions?.length) {
      console.log('\n⚡ Actions:');
      alert.actions.forEach(a => console.log(`   /respond ${alert.id} ${a.action} - ${a.label}`));
    }
    console.log('🔐'.repeat(20) + '\n');
    if (inChat) rl.prompt();
  });

  socket.on('force-disconnect', (data) => {
    console.log('\n⚠️ FORCE DISCONNECT');
    console.log(data.message || '');
    if (data.terminatedBy) console.log(`Terminated by: ${data.terminatedBy}`);
    console.log('🔒 Please login again.\n');
    cleanup(); menu();
  });

  socket.on('rate-limit-status', (s) => {
    console.log(`\n📊 Messages: ${s.messages.remaining}/${s.messages.total}  Joins: ${s.joins.remaining}/${s.joins.total}`);
    if (s.penalized) console.log('⚠️ Account temporarily restricted');
    console.log('');
  });

  socket.on('rate-limit-info', (info) => { if (!inChat) console.log(`\n${info.message}`); });

  socket.on('room-message', (data) => {
    if (inChat && data.from !== currentUser.id)
      printMessage(`💬 [#${data.roomId}] ${data.fromUsername}: ${data.content}`);
  });

  socket.on('private-message', (data) => {
    if (inChat && data.from !== currentUser.id)
      printMessage(`📨 [Private from ${data.fromUsername}]: ${data.content}`);
  });

  socket.on('user-joined', (data) => {
    if (!inChat || data.userId === currentUser.id) return;
    printMessage(`🟢 ${data.username || 'Unknown'} joined the room`);
  });

  socket.on('user-left', (data) => {
    if (!inChat || data.userId === currentUser.id) return;
    printMessage(`🔴 ${data.username} left the room`);
  });

  socket.on('joined-chat', (data) => { if (inChat) printMessage(`\n✅ ${data.message}`); });

  socket.on('chat-users', (users) => {
    if (inChat && users.length > 0)
      printMessage(`\n👥 In this room: ${users.map(u => u.username).join(', ')}`);
  });

  socket.on('user-typing', (data) => {
    if (inChat && data.userId !== currentUser.id && data.isTyping)
      printMessage(`✍️ ${data.username} is typing...`);
  });

  socket.on('error', (data) => {
    if (data.code === 'RATE_LIMITED') {
      printMessage(`⏱️ ${data.message}`);
      if (data.retryAfter) printMessage(`Wait ${data.retryAfter}s.`);
    } else if (inChat) {
      printMessage(`❌ Error: ${data.message}`);
    }
  });

  socket.on('call:incoming', ({ callId, from }) => {
    incomingCallId   = callId;
    incomingCallFrom = from;
    printMessage(`\n📞 Incoming call from ${from}!`);
    printMessage(`   /answer to accept · /reject to decline`);
  });

  socket.on('call:browser-open', async ({ callId, role, with: peer }) => {
    currentCallId  = callId;
    incomingCallId = null;
    printMessage(`\n🔗 Opening call with ${peer}...`);
    const url = `http://localhost:3000/call?callId=${callId}&token=${accessToken}&role=${role}&with=${encodeURIComponent(peer)}`;
    try {
      await open(url);
      printMessage(`📞 Browser opened — /hangup to end · /mute to toggle mic`);
    } catch {
      printMessage(`⚠️  Open browser manually: ${url}`);
    }
  });

  socket.on('call:rejected', ({ by }) => {
    currentCallId = null;
    printMessage(`\n📵 ${by} rejected the call`);
  });

  socket.on('call:ended', ({ by, duration }) => {
    currentCallId = null;
    const dur = duration ? ` (${formatDuration(duration)})` : '';
    printMessage(`\n📵 Call ended by ${by}${dur}`);
  });

  socket.on('file-shared', (data) => {
    if (inChat && data.from !== currentUser.id) {
      printMessage(`📎 ${data.fromUsername} shared "${data.fileName}" (${data.fileSize})`);
      printMessage(`   Download with: /download ${data.shareCode}`);
    }
  });
  socket.on('disconnect', () => {
    console.log('\n❌ Disconnected from server');
    if (inChat) { inChat = false; showAuthenticatedMenu(); } else menu();
  });
};

// ── Message sending ───────────────────────────────────────────────────────────

rl.on('line', async (input) => {
  if (!socket || !socket.connected || !inChat) return;
  if (input.startsWith('/')) { await handleCommand(input); return; }
  if (!input.trim()) { rl.prompt(); return; }

  if (currentChat.type === 'personal' && !recipientOnline) {
    printMessage(`⏳ Can't send yet — waiting for the other person to connect.`);
    rl.prompt();
    return;
  }

  const plaintext   = input.trim();
  let contentToSend = plaintext;
  let selfContent   = null;
  let isEncrypted   = false;

  if (currentChat.type === 'personal') {
    try {
      const keyRes = await axios.get(
        `${BASE_URL}/encryption/public-key/${currentChat.recipientId}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      if (keyRes.data.publicKey) {
        const [bundleForRecipient, bundleForSelf] = await Promise.all([
          encryptMessage(plaintext, currentChat.recipientId),
          encryptMessage(plaintext, currentUser.id)
        ]);

        if (bundleForRecipient && bundleForSelf) {
          contentToSend = JSON.stringify(bundleForRecipient);
          selfContent   = JSON.stringify(bundleForSelf);
          isEncrypted   = true;
          printMessage(`[${new Date().toLocaleTimeString()}] 🔒 You: ${plaintext}`);
        } else {
          console.log('⚠️ Encryption failed — sending plain text');
        }
      } else {
        console.log('⚠️ Recipient has no encryption keys — sending plain text');
      }
    } catch (err) {
      console.log('⚠️ Could not get recipient key:', err.response?.data?.error || err.message);
    }
  }

  if (currentChat.type === 'personal' || currentChat.type === 'group') {
    socket.emit('send-message', {
      chatId:      currentChat.id,
      chatType:    currentChat.type,
      content:     contentToSend,
      selfContent,
      isEncrypted
    });
  } else {
    socket.emit('room-message', {
      roomId:      currentRoom,
      content:     contentToSend,
      isEncrypted: false
    });
  }

  rl.prompt();
});

// ── Logout / Cleanup ──────────────────────────────────────────────────────────

const logout = async () => {
  console.log('🚪 Logging out...');
  try {
    if (accessToken) {
      try {
        await axios.post(`${BASE_URL}/logout`, {},
          { headers: { Authorization: `Bearer ${accessToken}` } });
        console.log('✅ Server session terminated');
      } catch (err) {
        if (err.response?.status !== 401)
          console.log('⚠️ Error during server logout:', err.response?.data?.error || err.message);
      }
    }
  } finally {
    cleanup();
    console.log('✅ Logged out successfully!');
    menu();
  }
};

const getTokenTimeLeft = async () => {
  if (!accessToken) return 'N/A';
  try {
    const p = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    const t = Math.round((p.exp * 1000 - Date.now()) / 60000);
    return t > 0 ? `${t} minutes` : 'Expired';
  } catch { return 'Unknown'; }
};

const cleanup = () => {
  socket?.disconnect(); socket = null;
  if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
  token = accessToken = refreshToken = sessionId = currentUser = null;
  userPrivateKey = userPublicKey = userPassword = null;
  currentChat    = { id: 'general', type: 'room', recipientId: null };
  currentRoom    = 'general';
  inChat         = false;
  recipientOnline = false;
  onlineUserIds   = new Set();
  availablePersonalChats = [];
};

const exitToMenu = () => {
  console.log('\n🔙 Returning to menu...');
  if (socket?.connected && currentChat.type !== 'room') {
    socket.emit('exit-chat', { chatId: currentChat.id, chatType: currentChat.type });
  }
  inChat = false;
  showAuthenticatedMenu();
};

// ── Command handler ───────────────────────────────────────────────────────────

const handleCommand = async (command) => {
  const parts = command.split(' ');
  const cmd   = parts[0].toLowerCase();

  switch (cmd) {
    case '/help':
      console.log('\n' + '━'.repeat(60));
      console.log('📋 AVAILABLE COMMANDS');
      console.log('━'.repeat(60));
      console.log('📱 CHAT:');
      console.log('  /join [room]              - Join a general room');
      console.log('  /personal                 - List personal chats');
      console.log('  /groups                   - List group chats');
      console.log('  /users                    - Users in current chat');
      console.log('  /clear                    - Clear screen');
      console.log('  /exit                     - Leave chat → menu');
      console.log('  /fingerprint              - Your encryption fingerprint');
      console.log('  /verify <id> <fp>         - Verify contact fingerprint');
      console.log('\n🔍 SEARCH:');
      console.log('  /search <term>            - Full-text search (room/group)');
      console.log('  /search <term> --here     - Search current chat');
      console.log('                              (personal: decrypts locally)');
      console.log('  /search --sender <name>   - Search by sender');
      console.log('  /search --from YYYY-MM-DD - Search from date');
      console.log('  /search --to   YYYY-MM-DD - Search to date');
      console.log('  /search --type room|group - Search by chat type');
      console.log('  /search --limit N         - Max results');
      console.log('  /search --help            - Full search usage');
      
      console.log('\n🔐 File sharing and download:');
      console.log('  /share                    - Shares files');
      console.log('  /download                 - Download files');
      console.log('  /files                    - list all the files');
            
      console.log('\n🔐 Audio Call:');
      console.log('  /call                     - Call a user');
      console.log('  /answer                   - answer the call');
      console.log('  /reject                   - rejec the incoming call');
      console.log('  /hangup                   - hangup the call');
      console.log('  /mute                     - mute the audio');
      console.log('  /call-history             - list all the calls in history');
            
      console.log('\n🔐 AI commands:');
      console.log('  /ai                       - Initiate the AI usage');
      console.log('  /ai-reset                 - Reset the AI');
      console.log('  /ai-stats                 - AI-stats regarding the AI used');

      console.log('\n🔐 SESSION:');
      console.log('  /devices                  - Active sessions');
      console.log('  /devices details <id>     - Session details');
      console.log('  /devices trust <id>       - Trust a device');
      console.log('  /status                   - Full session status');
      console.log('  /logout [id]              - Logout self or session');
      console.log('  /logout-other             - Logout all other devices');
      console.log('  /refresh-token            - Manually refresh token');
      console.log('  /token                    - Token info');
      console.log('  /alerts                   - Alert history');
      console.log('  /clear-alerts             - Clear alerts');
      console.log('  /respond <id> <action>    - Respond to alert');
      console.log('  /force-logout <id>        - Force logout session');
      console.log('  /suspicious               - Suspicious sessions');
      console.log('  /cleanup                  - Clean up old sessions');
      console.log('  /cleanup-all              - Clean up all sessions');
      console.log('  /limits                   - Rate limit status');
      console.log('  /quit                     - Exit app');
      console.log('━'.repeat(60) + '\n');
      break;

    case '/exit':
      exitToMenu();
      break;

    case '/join':
      if (!parts[1]) { console.log('❌ Usage: /join <roomName>'); break; }
      if (socket?.connected && currentChat.type !== 'room')
        socket.emit('exit-chat', { chatId: currentChat.id, chatType: currentChat.type });
      currentRoom = parts[1];
      currentChat = { id: parts[1], type: 'room', recipientId: null };
      socket?.emit('join-room', currentRoom);
      rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
      rl.prompt();
      break;

    case '/personal':
      if (inChat) console.log('⚠️ Use /exit first'); else showPersonalChats();
      break;

    case '/groups':
      if (inChat) console.log('⚠️ Use /exit first'); else showGroups();
      break;

    case '/users':
      if (currentChat.type === 'personal' || currentChat.type === 'group')
        socket?.emit('get-chat-users', { chatId: currentChat.id, chatType: currentChat.type });
      else console.log('👥 In general room — use /personal or /groups');
      break;

    case '/clear':
      console.clear();
      break;

    case '/fingerprint':
      await showMyFingerprint();
      break;

    case '/verify':
      if (parts.length < 3) console.log('❌ Usage: /verify <userId> <fingerprint>');
      else await verifyContact(parts[1], parts.slice(2).join(' '));
      break;

    case '/search':
      await searchMessages(parts.slice(1));
      break;

    case '/devices':
    case '/sessions':
      if (parts[1] === 'details' && parts[2])    await showSessionDetails(parts[2]);
      else if (parts[1] === 'trust' && parts[2]) await trustDevice(parts[2]);
      else                                        await listSessions();
      break;

    case '/limits':
      console.log('\n⏱️ Rate Limits: 60 msgs/min · 10 joins/min · 5 logins/15min\n');
      if (socket?.connected) socket.emit('get-rate-limit-status');
      break;

    case '/logout':
      if (parts.length > 1) await logoutSession(parts[1]); else await logout();
      break;

    case '/logout-other':
      await logoutAllOtherDevices();
      break;

    case '/force-logout':
      if (parts.length > 1) await forceLogoutSession(parts[1]);
      else console.log('Usage: /force-logout <sessionId>');
      break;

    case '/suspicious':
      await checkSuspiciousSessions();
      break;

    case '/trust':
      if (parts.length > 1) await trustDevice(parts[1]);
      else console.log('❌ Usage: /trust <sessionId>');
      break;

    case '/cleanup':     await cleanupOldSessions(); break;
    case '/cleanup-all': await cleanupAllSessions(); break;

    case '/refresh-token':
      console.log('🔄 Manually refreshing token...');
      await refreshAccessToken();
      break;

    case '/show-refresh':
      console.log(`\nHas refresh token: ${refreshToken ? '✅ Yes' : '❌ No'}`);
      if (refreshToken) {
        try {
          const p = JSON.parse(atob(refreshToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
          console.log(`Expires: ${new Date(p.exp * 1000).toLocaleString()}`);
        } catch { console.log('Could not decode'); }
      }
      break;

    case '/token':
      if (!accessToken) { console.log('❌ No token available'); break; }
      try {
        const p  = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        const t  = Math.round((p.exp * 1000 - Date.now()) / 60000);
        console.log('\n🔐 TOKEN INFORMATION');
        console.log('━'.repeat(40));
        console.log(`User ID    : ${p.userId}`);
        console.log(`Session ID : ${p.sessionId?.substring(0, 8)}...`);
        console.log(`Type       : ${p.type}`);
        console.log(`Version    : ${p.version || 1}`);
        console.log(`Issued     : ${new Date(p.iat * 1000).toLocaleString()}`);
        console.log(`Expires    : ${new Date(p.exp * 1000).toLocaleString()}`);
        console.log(`Time left  : ${t} minutes  ${t < 5 ? '⚠️' : '✅'}`);
        console.log('━'.repeat(40) + '\n');
      } catch { console.log('❌ Could not decode token'); }
      break;

    case '/alerts':       await getAlertHistory(); break;
    case '/clear-alerts': await clearAlerts();     break;

    case '/respond':
      if (parts.length < 3) {
        console.log('❌ Usage: /respond <alertId> <action>');
        console.log('Actions: trust_device, block_device, extend_session, acknowledge,');
        console.log('         dismiss, reset_password, secure_account, review_activity');
      } else {
        await respondToAlert(parts[1], parts[2]);
      }
      break;

    case '/status':
      console.log('\n📊 SESSION STATUS\n' + '━'.repeat(40));
      console.log(`Logged in       : ${currentUser ? '✅' : '❌'}  User: ${currentUser?.username || 'N/A'}`);
      console.log(`Access token    : ${accessToken ? '✅' : '❌'}`);
      console.log(`Refresh token   : ${refreshToken ? '✅' : '❌'}`);
      console.log(`Encryption      : ${userPrivateKey ? '🔐 Ready' : '⚠️ Not init'}`);
      console.log(`Room            : ${currentRoom}`);
      console.log(`In chat         : ${inChat ? '✅' : '❌'}`);
      console.log(`Recipient online: ${recipientOnline ? '✅' : '❌'}`);
      console.log(`Token expires in: ${await getTokenTimeLeft()}`);
      console.log('━'.repeat(40) + '\n');
      break;

    case '/quit':
      console.log('👋 Goodbye!'); cleanup(); process.exit(0); break;

    case '/share':
      if (parts.length < 2) {
        console.log('❌ Usage: /share <filepath>');
      } else {
        await shareFile(parts[1]);
      }
      break;
    
    case '/download':
      if (parts.length < 2) {
        console.log('❌ Usage: /download <shareCode>');
      } else {
        await downloadFile(parts[1]);
      }
      break;
    
    case '/call':
      if (!parts[1]) { console.log('❌ Usage: /call <username>'); break; }
      if (currentCallId) { console.log('❌ Already in a call. Use /hangup first.'); break; }
      if (!socket?.connected) { console.log('❌ Not connected to server'); break; }
      try {
        const r = await axios.post(`${BASE_URL}/calls/initiate`,
          { calleeUsername: parts[1] },
          { headers: { Authorization: `Bearer ${accessToken}` } });
        currentCallId = r.data.call.callId;
        printMessage(`\n📞 Calling ${parts[1]}...`);
      } catch (err) {
        console.log('❌', err.response?.data?.error || err.message);
      }
      break;
    
    case '/answer':
      if (!incomingCallId) { console.log('❌ No incoming call'); break; }
      try {
        await axios.post(`${BASE_URL}/calls/${incomingCallId}/accept`, {},
          { headers: { Authorization: `Bearer ${accessToken}` } });
        printMessage(`\n✅ Accepted — opening browser...`);
      } catch (err) {
        console.log('❌', err.response?.data?.error || err.message);
      }
      break;
    
    case '/reject':
      if (!incomingCallId) { console.log('❌ No incoming call'); break; }
      try {
        await axios.post(`${BASE_URL}/calls/${incomingCallId}/reject`, {},
          { headers: { Authorization: `Bearer ${accessToken}` } });
        incomingCallId = incomingCallFrom = null;
        printMessage(`\n📵 Call rejected`);
      } catch (err) {
        console.log('❌', err.response?.data?.error || err.message);
      }
      break;
    
    case '/hangup':
      if (!currentCallId) { console.log('❌ No active call'); break; }
      try {
        await axios.post(`${BASE_URL}/calls/${currentCallId}/end`, {},
          { headers: { Authorization: `Bearer ${accessToken}` } });
        socket?.emit('call:hangup', { callId: currentCallId });
        currentCallId = null;
        printMessage(`\n📵 Call ended`);
      } catch (err) {
        console.log('❌', err.response?.data?.error || err.message);
      }
      break;
    
    case '/mute':
      if (!currentCallId) { console.log('❌ No active call'); break; }
      socket?.emit('call:mute', { callId: currentCallId, muted: true });
      console.log('🔇 Sent mute toggle to browser');
      break;
    
    case '/call-history':
      try {
        const r = await axios.get(`${BASE_URL}/calls/history`,
          { headers: { Authorization: `Bearer ${accessToken}` } });
        const calls = r.data.calls;
        if (!calls.length) { console.log('No call history'); break; }
        console.log('\n' + '━'.repeat(55) + '\n📞 CALL HISTORY\n' + '━'.repeat(55));
        calls.forEach(c => {
          const dir  = c.callerUsername === currentUser?.username ? '→' : '←';
          const peer = c.callerUsername === currentUser?.username ? c.calleeUsername : c.callerUsername;
          const dur  = c.duration ? formatDuration(c.duration) : '--:--';
          const icon = c.status === 'ended' ? '✅' : c.status === 'rejected' ? '❌' : '📵';
          console.log(`${icon} ${dir} ${peer.padEnd(16)} ${dur}   ${new Date(c.initiatedAt).toLocaleString()}`);
        });
        console.log('━'.repeat(55) + '\n');
      } catch (err) {
        console.log('❌', err.response?.data?.error || err.message);
      }
      break;

    case '/files':
      await listFiles();
      break;

    case '/ai':
        if (!parts[1]) {
            console.log('❌ Usage: /ai <message>');
            break;
        }
        await sendAIMessage(parts.slice(1).join(' '));
        break;
      
    case '/ai-reset':
        await resetAIConversation();
        break;
      
    case '/ai-stats':
        await getAIStats();
        break;
    
    default:
      console.log('❌ Unknown command. Type /help for available commands.');
  }
};

// ── Entry point ───────────────────────────────────────────────────────────────

console.log('Welcome to Terminal Chat!');
console.log('💡 Option 1 (Personal Chat) = 🔒 end-to-end encrypted — each pair has a private room');
console.log('   Option 3 (General Chat)  = no encryption (room messages are never encrypted)');
console.log('🔍 Checking server connection...');

checkServerHealth().then(isHealthy => {
  console.log(isHealthy ? '✅ Server is running' : '❌ Server not reachable on port 3000.');
  menu();
});

process.on('SIGINT', () => {
  console.log('\n\n👋 Goodbye!');
  cleanup();
  process.exit(0);
});