import axios from 'axios';
import readline from 'readline';
import { io } from 'socket.io-client';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });

const BASE_URL = 'http://localhost:3000';
axios.defaults.headers.common['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ── State ─────────────────────────────────────────────────────────────────────

let token        = null;   // legacy 24-hour token (backward compat)
let accessToken  = null;   // 15-minute access token
let refreshToken = null;   // 7-day refresh token
let sessionId    = null;
let currentUser  = null;
let socket       = null;
let currentRoom  = 'general';

// FIX: currentChat now carries a recipientId field for personal chats so we
// always encrypt for the right person, not for the canonical room ID.
//
//   currentChat.id          = canonical room ID  (sorted pair for personal)
//   currentChat.recipientId = the OTHER user's ID (used for public-key lookup)
//   currentChat.type        = 'personal' | 'group' | 'room'
let currentChat  = { id: 'general', type: 'room', recipientId: null };

let inChat          = false;
let refreshInterval = null;

// For personal chats: true only when the other person is also in the room.
// Sending is blocked while false so messages are never lost into the void.
let recipientOnline = false;

// Encryption state — kept in memory for the lifetime of the login session
let userPrivateKey = null;
let userPublicKey  = null;
let userPassword   = null;   // retained for every decrypt call

// Contact list populated from GET /users after login
let availablePersonalChats = [];

const availableGroups = [
  { id: 'group1', name: 'General',   code: 'GEN123'  },
  { id: 'group2', name: 'Tech Talk', code: 'TECH456' },
  { id: 'group3', name: 'Gaming',    code: 'GAME789' }
];

// ── Helpers ───────────────────────────────────────────────────────────────────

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

const getSeverityColor = (severity) => ({
  CRITICAL: colors.red,
  HIGH:     colors.magenta,
  MEDIUM:   colors.cyan,
  LOW:      colors.green
}[severity] || colors.yellow);

/**
 * FIX: Compute a stable, sorted canonical room ID for a personal chat between
 * two users.  Sorting ensures both sides compute the same ID regardless of
 * who initiates the chat, giving each pair a unique private room.
 *
 * Example:
 *   opop (69bfc8...) ↔ rame (69ba5b...) → "69ba5b..._69bfc8..."
 *   nmnm (69bd33...) ↔ rame (69ba5b...) → "69ba5b..._69bd33..."
 *
 * These are different strings → different Socket.IO rooms → nmnm can never
 * see opop's messages to rame.
 */
const personalChatId = (myId, theirId) => [myId, theirId].sort().join('_');

const checkServerHealth = async () => {
  try { return (await axios.get(`${BASE_URL}/health`)).data.status === 'ok'; }
  catch { return false; }
};

const printMessage = (msg) => {
  const currentInput = rl.line;
  readline.cursorTo(process.stdout, 0);
  readline.clearLine(process.stdout, 0);
  console.log(msg);
  if (currentUser && inChat) {
    rl.setPrompt(`${currentUser.username}@${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}> `);
    rl.prompt();
    if (currentInput) rl.write(currentInput);
  }
};

// ── Encryption ────────────────────────────────────────────────────────────────

const initEncryption = async (password) => {
  try {
    const r = await axios.post(
      `${BASE_URL}/encryption/init`,
      { password },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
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
    const r = await axios.post(
      `${BASE_URL}/encryption/encrypt`,
      { message, recipientId },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    return r.data.encryptedBundle;
  } catch (err) {
    console.log('❌ Failed to encrypt:', err.response?.data?.error || err.message);
    return null;
  }
};

const decryptMessage = async (encryptedBundle) => {
  try {
    const r = await axios.post(
      `${BASE_URL}/encryption/decrypt`,
      { encryptedBundle, password: userPassword },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    return r.data.decrypted;
  } catch {
    return null;
  }
};

const verifyContact = async (contactId, fingerprint) => {
  try {
    const r = await axios.post(
      `${BASE_URL}/encryption/verify`,
      { contactId, fingerprint },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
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
    const r = await axios.get(
      `${BASE_URL}/encryption/fingerprint`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    console.log('\n🔑 YOUR ENCRYPTION KEY FINGERPRINT');
    console.log('━'.repeat(40));
    console.log(r.data.fingerprint);
    console.log('\n💡 Share with contacts. They can run: /verify <userId> <fingerprint>\n');
  } catch (err) {
    console.log('❌ Failed to get fingerprint:', err.response?.data?.error || err.message);
  }
};

// ── Auth ──────────────────────────────────────────────────────────────────────

const menu = () => {
  inChat = false;
  console.log('\n=== Terminal Chat Client ===');
  console.log('1. Login');
  console.log('2. Register');
  console.log('3. Exit');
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

        // Store tokens FIRST — initEncryption needs accessToken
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
        else              console.log('⚠️ Warning: No refresh token received.');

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
    const r = await axios.get(`${BASE_URL}/users`, { headers: { Authorization: `Bearer ${accessToken}` } });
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
  console.log('\n💡 Commands: /fingerprint, /verify, /devices, /alerts, /help');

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
    const r    = await axios.get(`${BASE_URL}/sessions`, { headers: { Authorization: `Bearer ${accessToken}` } });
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
      const refreshed = await refreshAccessToken();
      if (refreshed) await listSessions();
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
    console.log(err.response?.status === 404 ? '❌ Session not found' : '❌ ' + (err.response?.data?.error || err.message));
  }
};

const logoutSession = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    await axios.delete(`${BASE_URL}/sessions/${sId}`, { headers: { Authorization: `Bearer ${accessToken}` } });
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
    const r = await axios.post(`${BASE_URL}/sessions/logout-all`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const trustDevice = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    await axios.post(`${BASE_URL}/sessions/${sId}/trust`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('✅ Device marked as trusted');
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const verifyToken = async () => {
  try {
    const t = accessToken || token;
    if (!t) { console.log('❌ No token available'); return; }
    const r = await axios.post(`${BASE_URL}/verify`, {}, { headers: { Authorization: `Bearer ${t}` } });
    console.log('✅ Token is valid! User:', r.data.user);
  } catch {
    console.log('❌ Token is invalid or expired');
    if (refreshToken && await refreshAccessToken()) console.log('✅ Token refreshed');
  }
};

const cleanupOldSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/cleanup`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const cleanupAllSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/cleanup-all`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const forceLogoutSession = async (sId) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(`${BASE_URL}/sessions/${sId}/force-logout`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log(`✅ ${r.data.message}`);
    await listSessions();
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const checkSuspiciousSessions = async () => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.get(`${BASE_URL}/sessions/suspicious`, { headers: { Authorization: `Bearer ${accessToken}` } });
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
      console.log('✅ Refresh token rotated and stored successfully');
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
      console.log('\n🔐 SECURITY ALERT: Possible token theft detected! All sessions terminated.\n');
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
    const r      = await axios.get(`${BASE_URL}/alerts/history`, { headers: { Authorization: `Bearer ${accessToken}` } });
    const alerts = r.data.data;
    if (!alerts.length) { console.log('No alerts found'); return; }
    console.log('\n' + '━'.repeat(60) + '\n🔔 ALERT HISTORY\n' + '━'.repeat(60));
    alerts.forEach(alert => {
      const icon   = getAlertIcon(alert.type);
      const sColor = getSeverityColor(alert.severity);
      console.log(`\n${icon} ${alert.title} [${sColor}${alert.severity}${colors.reset}]`);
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
    await axios.delete(`${BASE_URL}/alerts`, { headers: { Authorization: `Bearer ${accessToken}` } });
    console.log('✅ All alerts cleared');
  } catch (err) { console.log('❌', err.response?.data?.error || err.message); }
};

const respondToAlert = async (alertId, action) => {
  if (!accessToken) { console.log('❌ You need to login first'); return; }
  try {
    const r = await axios.post(
      `${BASE_URL}/alerts/${alertId}/respond`,
      { action },
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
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

/**
 * FIX: Use a canonical sorted-pair room ID so each user pair gets its own
 * private room regardless of who initiates the chat.
 *
 * Before:  room = "personal:recipientId"  ← ALL chats with rame share one room
 * After:   room = "personal:smallerId_largerId"  ← each pair has its own room
 */
const startPersonalChat = (recipientId) => {
  const user = availablePersonalChats.find(u => u.id === recipientId);
  if (!user) { console.log('❌ User not found.'); showPersonalChats(); return; }

  const canonicalId = personalChatId(currentUser.id, recipientId);

  currentChat = {
    id:          canonicalId,   // stable sorted-pair ID used as the room name
    type:        'personal',
    recipientId: recipientId    // the other user — used for public-key lookup
  };
  currentRoom = `personal:${canonicalId}`;

  console.log(`\nStarting 🔒 encrypted personal chat with ${user.name}...`);
  console.log('   Each pair has its own private room. History is decryptable.');

  if (!socket || !socket.connected) {
    connectWebSocket(true, canonicalId, 'personal');
  } else {
    socket.emit('join-chat', { chatId: canonicalId, chatType: 'personal' });
    enterChat();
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
  else { socket.emit('join-chat', { chatId: groupId, chatType: 'group' }); enterChat(); }
};

const enterChat = () => {
  inChat = true;
  // Reset — we'll update once the server sends chat-users or user-joined
  recipientOnline = false;
  rl.setPrompt(`${currentUser.username}@${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}> `);
  rl.prompt();
};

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
      // Ask server for current room occupants immediately so we know if
      // the recipient is already present before anyone sends a message.
      socket.emit('get-chat-users', { chatId, chatType });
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

  // ── History ─────────────────────────────────────────────────────────────────
  //
  // For each encrypted message we pick the bundle WE can decrypt:
  //   • Message I sent    → encryptedContentForSender (our own copy)
  //   • Message I received → encryptedContent          (recipient = us)

  socket.on('message-history', async ({ messages }) => {
    if (messages.length > 0) {
      console.log('\n📜 Previous messages:');
      console.log('-'.repeat(40));

      for (const msg of messages) {
        const isMine = msg.senderId?.toString() === currentUser.id?.toString();
        const sender = isMine ? 'You' : msg.senderName;
        const time   = new Date(msg.createdAt).toLocaleTimeString();

        if (msg.isEncrypted) {
          const rawBundle = isMine
            ? msg.encryptedContentForSender   // our sent message → our copy
            : msg.encryptedContent;            // received message → our copy as recipient

          if (rawBundle) {
            try {
              const bundle    = typeof rawBundle === 'string' ? JSON.parse(rawBundle) : rawBundle;
              const decrypted = await decryptMessage(bundle);
              if (decrypted) console.log(`[${time}] ${sender}: ${decrypted}`);
              else           console.log(`[${time}] ${sender}: [🔒 key mismatch — message from before key change]`);
            } catch {
              console.log(`[${time}] ${sender}: [🔒 could not parse bundle]`);
            }
          } else {
            console.log(`[${time}] ${sender}: [🔒 no decryptable copy — sent before history fix]`);
          }
        } else {
          console.log(`[${time}] ${sender}: ${msg.content || ''}`);
        }
      }

      console.log('━'.repeat(40));
    } else {
      console.log('No previous messages in this chat');
    }
    enterChat();
  });

  socket.on('online-users', (users) => {
    if (inChat) {
      console.clear();
      console.log(`👥 Online (${users.length}): ${users.map(u => u.username).join(', ')}`);
      console.log(`📍 Room: ${currentRoom}${currentChat.type === 'personal' ? ' 🔒' : ''}\n`);
      rl.prompt();
    }
  });

  // Incoming message from someone else
  socket.on('new-message', async (data) => {
    if (!inChat) return;
    if (data.from === currentUser.id || data.from === currentUser._id?.toString()) return;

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

  // Delivery confirmation for our own encrypted messages
  socket.on('message-sent', (data) => {
    if (!inChat) return;
    const time = new Date(data.createdAt).toLocaleTimeString();
    printMessage(`[${time}] 🔒 You: [delivered ✓]`);
  });

  socket.on('security-alert', (alert) => {
    console.log('\n' + '🔐'.repeat(20));
    const iconMap = {
      NEW_DEVICE_LOGIN:     '🆕',
      FORCE_LOGOUT:         '⚠️',
      SESSION_TERMINATED:   '🔚',
      TOKEN_THEFT_DETECTED: '🚨',
      SESSION_EXPIRING:     '⏰',
      SUSPICIOUS_ACTIVITY:  '⚠️'
    };
    const sColor = getSeverityColor(alert.severity);
    console.log(`${iconMap[alert.type] || '🔐'} ${sColor}${alert.title || alert.type}${colors.reset}`);
    console.log('🔐'.repeat(20));
    console.log(alert.message || '');
    if (alert.details?.device)              console.log(`\n💻 Device: ${alert.details.device}`);
    if (alert.details?.os)                  console.log(`🖥️  OS: ${alert.details.os}`);
    if (alert.details?.browser)             console.log(`🌐 Browser: ${alert.details.browser}`);
    if (alert.details?.location)            console.log(`📍 Location: ${alert.details.location} ${alert.details.flag || ''}`);
    if (alert.details?.ip)                  console.log(`🌍 IP: ${alert.details.ip}`);
    if (alert.details?.riskScore !== undefined) console.log(`📊 Risk Score: ${alert.details.riskScore}/100`);
    if (alert.timestamp) console.log(`🕐 Time: ${new Date(alert.timestamp).toLocaleString()}`);
    if (alert.actions?.length) {
      console.log('\n⚡ Available actions:');
      alert.actions.forEach(a => console.log(`   /respond ${alert.id} ${a.action} - ${a.label}`));
    }
    console.log('🔐'.repeat(20) + '\n');
    if (alert.severity === 'CRITICAL') {
      console.log('⚠️ CRITICAL: Please take action immediately!');
      console.log('   Type /alerts to see all alerts\n');
    }
    if (inChat) rl.prompt();
  });

  socket.on('force-disconnect', (data) => {
    console.log('\n' + '⚠️'.repeat(20));
    console.log('⚠️ FORCE DISCONNECT');
    console.log('⚠️'.repeat(20));
    console.log(data.message || '');
    if (data.terminatedBy) console.log(`Terminated by: ${data.terminatedBy}`);
    if (data.time)         console.log(`Time: ${data.time}`);
    console.log('⚠️'.repeat(20) + '\n');
    console.log('🔒 You have been logged out from this session. Please login again.\n');
    cleanup(); menu();
  });

  socket.on('rate-limit-status', (s) => {
    console.log(`\n📊 Rate Limit Status:`);
    console.log(`Messages: ${s.messages.remaining}/${s.messages.total} remaining`);
    if (s.messages.resetIn > 0) console.log(`Messages reset in: ${s.messages.resetIn}s`);
    console.log(`Joins: ${s.joins.remaining}/${s.joins.total} remaining`);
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
    const name = data.username || data.fromUsername || 'Unknown';
    printMessage(`🟢 ${name} joined the chat`);
    if (currentChat.type === 'personal') {
      recipientOnline = true;
      printMessage(`✅ ${name} is here — you can now send messages!`);
    }
  });

  socket.on('user-left', (data) => {
    if (!inChat || data.userId === currentUser.id) return;
    printMessage(`🔴 ${data.username} left the chat`);
    if (currentChat.type === 'personal') {
      recipientOnline = false;
      printMessage(`⏳ Waiting for ${data.username} to rejoin before you can send messages.`);
    }
  });

  socket.on('joined-chat', (data) => { if (inChat) printMessage(`\n✅ ${data.message}`); });

  socket.on('chat-users', (users) => {
    if (!inChat) return;
    if (users.length > 0)
      printMessage(`\n👥 Users in this chat: ${users.map(u => u.username).join(', ')}`);
    // For personal chats check if anyone other than us is present
    if (currentChat.type === 'personal') {
      const myId = currentUser.id?.toString() || currentUser._id?.toString();
      const others = users.filter(u => u.id?.toString() !== myId);
      recipientOnline = others.length > 0;
      if (!recipientOnline) {
        printMessage(`⏳ You're alone — waiting for the other person to join before you can send messages.`);
      }
    }
  });

  socket.on('user-typing', (data) => {
    if (inChat && data.userId !== currentUser.id && data.isTyping)
      printMessage(`✍️ ${data.username} is typing...`);
  });

  socket.on('error', (data) => {
    if (data.code === 'RATE_LIMITED') {
      printMessage(`⏱️ ${data.message}`);
      if (data.retryAfter) printMessage(`Please wait ${data.retryAfter} seconds before trying again.`);
    } else if (inChat) {
      printMessage(`❌ Error: ${data.message}`);
    }
  });

  socket.on('disconnect', () => {
    console.log('\n❌ Disconnected from server');
    if (inChat) { inChat = false; showAuthenticatedMenu(); }
    else menu();
  });
};

// ── Message sending ───────────────────────────────────────────────────────────
//
// For personal chats we encrypt TWICE in parallel:
//   bundleForRecipient — encrypted with recipient's public key  (stored as encryptedContent)
//   bundleForSelf      — encrypted with our own public key      (stored as encryptedContentForSender)
//
// FIX: Use currentChat.recipientId (the actual other user) for public-key lookup,
// NOT currentChat.id (which is now the sorted pair canonical ID, not a valid userId).

rl.on('line', async (input) => {
  if (!socket || !socket.connected || !inChat) return;
  if (input.startsWith('/')) { await handleCommand(input); return; }
  if (!input.trim()) { rl.prompt(); return; }

  // For personal chats, block sending until the other person is in the room.
  // Group chats and general room always allow sending.
  if (currentChat.type === 'personal' && !recipientOnline) {
    printMessage(`⏳ Can't send yet — waiting for the other person to join.`);
    rl.prompt();
    return;
  }

  const plaintext   = input.trim();
  let contentToSend = plaintext;
  let selfContent   = null;
  let isEncrypted   = false;

  if (currentChat.type === 'personal') {
    try {
      // FIX: look up the recipient's public key by recipientId, not by chatId
      const recipientId = currentChat.recipientId;
      const keyRes = await axios.get(
        `${BASE_URL}/encryption/public-key/${recipientId}`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );

      if (keyRes.data.publicKey) {
        // Encrypt for recipient AND for ourselves simultaneously
        const [bundleForRecipient, bundleForSelf] = await Promise.all([
          encryptMessage(plaintext, recipientId),     // recipient decrypts this
          encryptMessage(plaintext, currentUser.id)   // we decrypt this from history
        ]);

        if (bundleForRecipient && bundleForSelf) {
          contentToSend = JSON.stringify(bundleForRecipient);
          selfContent   = JSON.stringify(bundleForSelf);
          isEncrypted   = true;
          // Show our own message immediately in plaintext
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
      chatId:      currentChat.id,    // canonical sorted-pair ID for the room
      chatType:    currentChat.type,
      content:     contentToSend,
      selfContent,                    // sender's own bundle for history decryption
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
        await axios.post(`${BASE_URL}/logout`, {}, { headers: { Authorization: `Bearer ${accessToken}` } });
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
  socket?.disconnect();
  socket = null;
  if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
  token          = null;
  accessToken    = null;
  refreshToken   = null;
  sessionId      = null;
  currentUser    = null;
  userPrivateKey = null;
  userPublicKey  = null;
  userPassword   = null;
  currentChat    = { id: 'general', type: 'room', recipientId: null };
  currentRoom    = 'general';
  inChat         = false;
  recipientOnline = false;
  availablePersonalChats = [];
};

/**
 * FIX: exitToMenu now properly tells the server to remove us from the chat
 * room before returning to the menu.  Previously the socket stayed in the room
 * and kept receiving events (user-joined, new-message, etc.) even after /exit.
 */
const exitToMenu = () => {
  console.log('\n🔙 Returning to menu...');

  // Tell the server to remove us from the current room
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
      console.log('📱 CHAT COMMANDS:');
      console.log('  /join [room]              - Join a room (not encrypted)');
      console.log('  /personal                 - List personal chats (🔒 encrypted)');
      console.log('  /groups                   - List group chats');
      console.log('  /users                    - Show users in current chat');
      console.log('  /clear                    - Clear screen');
      console.log('  /exit                     - Leave current chat → main menu');
      console.log('  /fingerprint              - Show your encryption key fingerprint');
      console.log('  /verify <userId> <fp>     - Verify a contact\'s fingerprint');
      console.log('\n🔐 SESSION COMMANDS:');
      console.log('  /devices                  - List all active devices / sessions');
      console.log('  /devices details <id>     - Show session details');
      console.log('  /devices trust <id>       - Mark device as trusted');
      console.log('  /status                   - Show full session status');
      console.log('  /logout [id]              - Logout self or a specific session');
      console.log('  /logout-other             - Logout all other devices');
      console.log('  /refresh-token            - Manually refresh access token');
      console.log('  /show-refresh             - Show refresh token info');
      console.log('  /token                    - Show current token info');
      console.log('  /alerts                   - Show alert history');
      console.log('  /clear-alerts             - Clear all alerts');
      console.log('  /respond <id> <action>    - Respond to an alert');
      console.log('  /force-logout <id>        - Force logout a specific session');
      console.log('  /suspicious               - Check for suspicious sessions');
      console.log('  /cleanup                  - Clean up old sessions');
      console.log('  /cleanup-all              - Clean up ALL other sessions');
      console.log('  /limits                   - Show rate limit status');
      console.log('  /quit                     - Exit the application');
      console.log('━'.repeat(60) + '\n');
      break;

    case '/exit':
      exitToMenu();
      break;

    case '/join':
      if (!parts[1]) { console.log('❌ Usage: /join <roomName>'); break; }
      // Leave current chat first if in one
      if (socket?.connected && currentChat.type !== 'room') {
        socket.emit('exit-chat', { chatId: currentChat.id, chatType: currentChat.type });
      }
      currentRoom = parts[1];
      currentChat = { id: parts[1], type: 'room', recipientId: null };
      socket?.emit('join-room', currentRoom);
      console.log(`🚪 Joined room: #${currentRoom}`);
      rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
      rl.prompt();
      break;

    case '/personal':
      if (inChat) console.log('⚠️ Use /exit first to leave current chat');
      else        showPersonalChats();
      break;

    case '/groups':
      if (inChat) console.log('⚠️ Use /exit first to leave current chat');
      else        showGroups();
      break;

    case '/users':
      if (currentChat.type === 'personal' || currentChat.type === 'group')
        socket?.emit('get-chat-users', { chatId: currentChat.id, chatType: currentChat.type });
      else
        console.log('👥 In general room — use /personal or /groups for specific chats');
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

    case '/devices':
    case '/sessions':
      if (parts[1] === 'details' && parts[2])    await showSessionDetails(parts[2]);
      else if (parts[1] === 'trust' && parts[2]) await trustDevice(parts[2]);
      else                                        await listSessions();
      break;

    case '/limits':
      console.log('\n⏱️ Rate Limits:');
      console.log('  • Messages: 60 per minute');
      console.log('  • Chat joins: 10 per minute');
      console.log('  • Events: 120 per minute');
      console.log('  • Login attempts: 5 per 15 minutes');
      console.log('  • Registration: 3 per hour\n');
      if (socket?.connected) socket.emit('get-rate-limit-status');
      break;

    case '/logout':
      if (parts.length > 1) await logoutSession(parts[1]);
      else                   await logout();
      break;

    case '/logout-other':
      await logoutAllOtherDevices();
      break;

    case '/force-logout':
      if (parts.length > 1) await forceLogoutSession(parts[1]);
      else                   console.log('Usage: /force-logout <sessionId>');
      break;

    case '/suspicious':
      await checkSuspiciousSessions();
      break;

    case '/trust':
      if (parts.length > 1) await trustDevice(parts[1]);
      else                   console.log('❌ Usage: /trust <sessionId>');
      break;

    case '/cleanup':
      await cleanupOldSessions();
      break;

    case '/cleanup-all':
      await cleanupAllSessions();
      break;

    case '/refresh-token':
      console.log('🔄 Manually refreshing token...');
      await refreshAccessToken();
      break;

    case '/show-refresh':
      console.log('\n🔐 REFRESH TOKEN INFO');
      console.log('━'.repeat(40));
      console.log(`Has refresh token: ${refreshToken ? '✅ Yes' : '❌ No'}`);
      if (refreshToken) {
        try {
          const p = JSON.parse(atob(refreshToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
          console.log(`Token: ${refreshToken.substring(0, 40)}...`);
          console.log(`Length: ${refreshToken.length} characters`);
          console.log(`Token type: ${payload.type}`);
          console.log(`User ID: ${p.userId}`);
          console.log(`Session ID: ${p.sessionId}`);
          console.log(`Expires at: ${new Date(p.exp * 1000).toLocaleString()}`);
        } catch { console.log('Could not decode token'); }
      }
      console.log('━'.repeat(40) + '\n');
      break;

    case '/token':
      if (!accessToken) { console.log('❌ No token available'); break; }
      try {
        const p          = JSON.parse(atob(accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
        const expiryTime = new Date(p.exp * 1000);
        const timeLeft   = Math.round((expiryTime - new Date()) / 60000);
        console.log('\n🔐 TOKEN INFORMATION');
        console.log('━'.repeat(40));
        console.log(`User ID: ${p.userId}`);
        console.log(`Session ID: ${p.sessionId}`);
        console.log(`Token type: ${p.type}`);
        console.log(`Version: ${p.version || 1}`);
        console.log(`Issued at: ${new Date(p.iat * 1000).toLocaleString()}`);
        console.log(`Expires at: ${expiryTime.toLocaleString()}`);
        console.log(`Time left: ${timeLeft} minutes`);
        console.log(`Status: ${timeLeft < 5 ? '⚠️ Expiring soon' : '✅ Valid'}`);
        console.log('━'.repeat(40) + '\n');
      } catch { console.log('❌ Could not decode token'); }
      break;

    case '/alerts':
      await getAlertHistory();
      break;

    case '/clear-alerts':
      await clearAlerts();
      break;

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
      console.log('\n📊 SESSION STATUS');
      console.log('━'.repeat(40));
      console.log(`Logged in: ${currentUser ? '✅ Yes' : '❌ No'}`);
      console.log(`Username: ${currentUser?.username || 'N/A'}`);
      console.log(`Has accessToken: ${accessToken ? '✅' : '❌'}`);
      console.log(`Has refreshToken: ${refreshToken ? '✅' : '❌'}`);
      console.log(`Encryption ready: ${userPrivateKey ? '🔐 Yes' : '⚠️ No'}`);
      console.log(`Session ID: ${sessionId || 'N/A'}`);
      console.log(`Current room: ${currentRoom}`);
      console.log(`In chat: ${inChat ? '✅' : '❌'}`);
      console.log(`Token expires in: ${await getTokenTimeLeft()}`);
      console.log('━'.repeat(40) + '\n');
      break;

    case '/quit':
      console.log('👋 Goodbye!');
      cleanup();
      process.exit(0);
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
  if (isHealthy) console.log('✅ Server is running');
  else           console.log('❌ Server not reachable on port 3000. Make sure the server is running.');
  menu();
});

process.on('SIGINT', () => {
  console.log('\n\n👋 Goodbye!');
  cleanup();
  process.exit(0);
});