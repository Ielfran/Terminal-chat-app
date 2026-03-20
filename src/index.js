import axios from 'axios';
import readline from 'readline';
import { io } from 'socket.io-client';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true
});

// Variable declarations
const BASE_URL = 'http://localhost:3000';
// FIXED: Add proper user agent for device detection
axios.defaults.headers.common['User-Agent'] = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

let token = null;              // Legacy token (24h) - for backward compatibility
let accessToken = null;        // New access token (15m) - for API calls
let refreshToken = null;       // Refresh token (7d) - for getting new access tokens
let sessionId = null;          // Current session ID
let currentUser = null;
let socket = null;
let currentRoom = 'general';
let currentChat = {
    id: 'general',
    type: 'room'
};
let inChat = false; // Flag to track if we're in a chat
let refreshInterval = null;    // For auto token refresh

// Mock data for available chats
const availablePersonalChats = [
  { id: 'user1', name: 'Alice' },
  { id: 'user2', name: 'Bob' },
  { id: 'user3', name: 'Charlie' }
];

const availableGroups = [
  { id: 'group1', name: 'General', code: 'GEN123' },
  { id: 'group2', name: 'Tech Talk', code: 'TECH456' },
  { id: 'group3', name: 'Gaming', code: 'GAME789' }
];

// Check server health before starting
const checkServerHealth = async () => {
    try {
        const response = await axios.get(`${BASE_URL}/health`);
        return response.data.status === 'ok';
    } catch (err) {
        return false;
    }
};

// Main menu
const menu = () => {
    inChat = false;
    console.log('\n=== Terminal Chat Client ===');
    console.log('1. Login');
    console.log('2. Register');
    console.log('3. Exit');
    rl.question('\nChoose an option: ', (input) => {
        if (!input || input.trim() === '') {
            console.log('❌ Please enter an option');
            menu();
            return;
        }
        handleChoice(input.trim());
    });
};

// Helper to decode JWT token
const decodeToken = (token) => {
    try {
        const base64Url = token.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        return JSON.parse(atob(base64));
    } catch (err) {
        return null;
    }
};

// Print message with proper formatting
const printMessage = (msg) => {
    const currentInput = rl.line;
    
    readline.cursorTo(process.stdout, 0);
    readline.clearLine(process.stdout, 0);
    
    console.log(msg);
    
    if (currentUser && inChat) {
        rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
        rl.prompt();
        if (currentInput) {
            rl.write(currentInput);
        }
    }
};

// Handle main menu choices
const handleChoice = async (choice) => {
    switch (choice) {
        case '1':
            promptLogin();
            break;
        case '2':
            promptRegister();
            break;
        case '3':
            console.log('Goodbye!');
            cleanup();
            process.exit(0);
        default:
            console.log('Invalid option, please try again');
            menu();
    }
};

// Login prompt
const promptLogin = () => {
    rl.question('Username: ', (username) => {
        rl.question('Password: ', async (password) => {
            try {
                const response = await axios.post(`${BASE_URL}/login`, { 
                    username, 
                    password 
                });
                
                // Store all tokens
                token = response.data.token;
                accessToken = response.data.accessToken;
                refreshToken = response.data.refreshToken;   // FIX: server now sends this
                sessionId = response.data.sessionId;
                currentUser = response.data.user;
                
                console.log('\n✅ Login successful!');
                console.log(`Welcome, ${currentUser.username}!`);
                console.log('Access Token:', accessToken.substring(0, 20) + '...');

                // Confirm refresh token was received
                if (refreshToken) {
                    console.log('✅ Refresh token stored in memory');
                } else {
                    console.log('⚠️ Warning: No refresh token received. Auto-refresh will not work.');
                }
                
                // Setup auto token refresh
                setupTokenRefresh();
                
                showAuthenticatedMenu();
            } catch (err) {
                console.error('❌ Login failed:', err.response?.data?.error || err.message);
                menu();
            }
        });
    });
};

// Register prompt
const promptRegister = () => {
    rl.question('Username: ', (username) => {
        rl.question('Password (min 6 chars): ', async (password) => {
            try {
                await axios.post(`${BASE_URL}/register`, { 
                    username, 
                    password 
                });
                
                console.log('\n✅ Registration successful!');
                console.log('You can now login with your credentials.');
                menu();
            } catch (err) {
                console.error('❌ Registration failed:', err.response?.data?.error || err.message);
                menu();
            }
        });
    });
};

// Authenticated menu
const showAuthenticatedMenu = () => {
    inChat = false;
    console.log('\n=== Authenticated Menu ===');
    console.log('1. 💬 Start Personal Chat');
    console.log('2. 👥 Join Group Chat');
    console.log('3. 🔌 Connect to General Chat');
    console.log('4. 🔑 Verify Token');
    console.log('5. 📱 View My Devices');
    console.log('6. 🚪 Logout');
    console.log('\n💡 You can also type commands like /cleanup, /devices, /token here');
    
    rl.question('\nChoose an option: ', async (input) => {
        
        if (!input || input.trim() === '') {
            console.log('❌ Please enter an option or command');
            showAuthenticatedMenu();
            return;
        }
        
         if (input.startsWith('/')) {
            await handleCommand(input);
            showAuthenticatedMenu(); // Return to menu after command
            return;
        }
        
        switch (input) {
            case '1':
                showPersonalChats();
                break;
            case '2':
                showGroups();
                break;
            case '3':
                console.log('Connecting to WebSocket...');
                connectWebSocket();
                break;
            case '4':
                await verifyToken();
                showAuthenticatedMenu();
                break;
            case '5':
                await listSessions();
                showAuthenticatedMenu();
                break;
            case '6':
                await logout();
                break;
            default:
                console.log('Invalid option');
                showAuthenticatedMenu();
        }
    });
};

// List all active sessions
const listSessions = async () => {
    console.log('🔍 Debug - accessToken exists:', !!accessToken);
    console.log('🔍 Debug - currentUser:', currentUser?.username);
    
    if (!accessToken) {
        console.log('❌ You need to login first');
        console.log('💡 Debug info:', { 
            hasToken: !!accessToken, 
            hasUser: !!currentUser,
            tokenPreview: accessToken?.substring(0, 20) + '...'
        });
        return;
    }
    console.log('\n📊 Fetching your active sessions...');
    
    try {
        const response = await axios.get(`${BASE_URL}/sessions`, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        const data = response.data.data;
        
        console.log('\n' + '━'.repeat(60));
        console.log(`📊 YOUR ACTIVE SESSIONS (${data.total})`);
        console.log('━'.repeat(60));
        
        if (data.sessions.length === 0) {
            console.log('No active sessions found');
        } else {
            data.sessions.forEach(session => {
                const current = session.isCurrent ? ' (CURRENT) ' : '';
                
                console.log(`\n${session.device.icon} ${session.device.name}${current}`);
                console.log(`   • Location: ${session.location.formatted} ${session.location.flag}`);
                console.log(`   • Logged in: ${session.loggedInAgo}`);
                console.log(`   • Last active: ${session.lastActiveAgo}`);
                console.log(`   • Session ID: ${session.sessionId.substring(0, 8)}...`);
                console.log(`   • Status: ${session.isTrusted ? '✓ Trusted device' : '⚠️ New device'}`);
            });
        }
        
        console.log('\n' + '━'.repeat(60));
        console.log('Commands:');
        console.log('  /logout <sessionId>     - Terminate specific session');
        console.log('  /logout-other           - Logout all other devices');
        console.log('  /trust <sessionId>      - Mark device as trusted');
        console.log('  /devices details <id>   - Show detailed device info');
        console.log('━'.repeat(60) + '\n');
        
    } catch (err) {
        if (err.response?.status === 401) {
            console.log('🔄 Token expired. Attempting to refresh...');
            
            const refreshed = await refreshAccessToken();
            
            if (refreshed) {
                console.log('✅ Token refreshed. Retrying...');
                await listSessions();
            } else {
                console.log('❌ Session expired. Please login again.');
            }
        } else {
            console.log('❌ Failed to get sessions:', err.response?.data?.error || err.message);
        }
    }
};

// Show detailed session information
const showSessionDetails = async (sessionId) => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    try {
        const response = await axios.get(`${BASE_URL}/sessions/${sessionId}`, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        const session = response.data.data;
        
        console.log('\n' + '━'.repeat(60));
        console.log('📋 SESSION DETAILS');
        console.log('━'.repeat(60));
        console.log(`Session ID: ${session.sessionId}`);
        console.log(`Device: ${session.device.icon} ${session.device.name}`);
        console.log(`OS: ${session.device.fullOs}`);
        console.log(`Browser: ${session.device.fullBrowser}`);
        console.log(`Location: ${session.location.formatted} ${session.location.flag}`);
        console.log(`IP Address: ${session.ipAddress}`);
        console.log(`Logged in: ${session.loggedInAgo} (${new Date(session.loggedInAt).toLocaleString()})`);
        console.log(`Last active: ${session.lastActiveAgo}`);
        console.log(`Expires: ${session.expiresIn}`);
        console.log(`Status: ${session.isTrusted ? '✓ Trusted device' : '⚠️ Not trusted'}`);
        console.log(`Visit count: ${session.visitCount}`);
        console.log(`First seen: ${new Date(session.firstSeen).toLocaleString()}`);
        console.log('━'.repeat(60) + '\n');
        
    } catch (err) {
        if (err.response?.status === 404) {
            console.log('❌ Session not found');
        } else {
            console.log('❌ Failed to get session details:', err.response?.data?.error || err.message);
        }
    }
};

// Logout a specific session
const logoutSession = async (sessionId) => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log(`🚪 Logging out session: ${sessionId}...`);
    
    try {
        await axios.delete(`${BASE_URL}/sessions/${sessionId}`, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        console.log('✅ Session terminated successfully');
        
        await listSessions();
    } catch (err) {
        if (err.response?.status === 400) {
            console.log('❌ Cannot terminate current session. Use /logout instead.');
        } else {
            console.log('❌ Failed to terminate session:', err.response?.data?.error || err.message);
        }
    }
};

// Logout from all other devices
const logoutAllOtherDevices = async () => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log('🚪 Logging out from all other devices...');
    
    try {
        const response = await axios.post(`${BASE_URL}/sessions/logout-all`, {}, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        console.log(`✅ ${response.data.message}`);
        
        await listSessions();
    } catch (err) {
        console.log('❌ Failed to logout other devices:', err.response?.data?.error || err.message);
    }
};

// Show personal chats
const showPersonalChats = () => {
    console.log('\n=== Available Users for Personal Chats ===');
    availablePersonalChats.forEach((user, index) => {
        console.log(`${index + 1}. ${user.name} (ID: ${user.id})`);
    });

    console.log('0. Back to Menu');

    rl.question('\nSelect user number or enter user ID: ', (input) => {
        if (input === '0') {
            showAuthenticatedMenu();
            return;
        }

        let userId = input;
        if (!isNaN(input) && input > 0 && input <= availablePersonalChats.length) {
            userId = availablePersonalChats[parseInt(input) - 1].id;
        }
        startPersonalChat(userId);
    });
};

// Start personal chat
const startPersonalChat = (userId) => {
    const user = availablePersonalChats.find(u => u.id === userId);
    
    if (!user) {
        console.log(`\n❌ User with ID "${userId}" not found. Please select from the list.`);
        showPersonalChats();
        return;
    }

    currentChat = {
        id: userId,
        type: 'personal'
    };
    currentRoom = `personal:${userId}`;
    console.log(`\nStarting personal chat with ${user.name} (ID: ${userId})...`);

    if (!socket || !socket.connected) {
        connectWebSocket(true, userId, 'personal');
    } else {
        socket.emit('join-chat', {
            chatId: userId,
            chatType: 'personal'  
        });
        socket.emit('get-chat-users', {
            chatId: userId,
            chatType: 'personal'  
        });
        enterChat();
    }
};

// Show groups
const showGroups = () => {
    console.log('\n=== Available Group Chats ===');
    availableGroups.forEach((group, index) => {
        console.log(`${index + 1}. ${group.name} (ID: ${group.id}, Code: ${group.code})`);
    });

    console.log('0. Back to Menu');

    rl.question('\nSelect group number or enter group code: ', (input) => {
        if (input === '0') {
            showAuthenticatedMenu();
            return;
        }

        let groupId = input;
        if (!isNaN(input) && input > 0 && input <= availableGroups.length) {
            groupId = availableGroups[parseInt(input) - 1].id;
        }
        joinGroupChat(groupId);
    });
};

// Join group chat
const joinGroupChat = (groupId) => {
    const group = availableGroups.find(g => g.id === groupId) || { name: groupId };

    currentChat = {
        id: groupId,
        type: 'group'
    };
    currentRoom = `group:${groupId}`;

    console.log(`\nJoining group chat: ${group.name} (ID: ${groupId})...`);

    if (!socket || !socket.connected) {
        connectWebSocket(true, groupId, 'group');
    } else {
        socket.emit('join-chat', {
            chatId: groupId,
            chatType: 'group'
        });
        socket.emit('get-chat-users', {
            chatId: groupId,
            chatType: 'group'
        });
        enterChat();
    }
};

// Enter chat mode
const enterChat = () => {
    inChat = true;
    rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
    rl.prompt();
};

// Trust a device
const trustDevice = async (sessionId) => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log(`🔐 Marking device as trusted: ${sessionId}...`);
    
    try {
        await axios.post(`${BASE_URL}/sessions/${sessionId}/trust`, {}, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        console.log('✅ Device marked as trusted');
        
        await listSessions();
    } catch (err) {
        console.log('❌ Failed to trust device:', err.response?.data?.error || err.message);
    }
};

// Verify token
const verifyToken = async () => {
    try {
        const tokenToVerify = accessToken || token;
        
        if (!tokenToVerify) {
            console.log('❌ No token available');
            return;
        }
        
        const response = await axios.post(`${BASE_URL}/verify`, {}, {
            headers: { Authorization: `Bearer ${tokenToVerify}` }
        });
        console.log('✅ Token is valid!');
        console.log('User:', response.data.user);
        
    } catch (err) {
        console.log('❌ Token is invalid or expired');
        
        if (refreshToken) {
            console.log('🔄 Attempting to refresh token...');
            const success = await refreshAccessToken();
            if (success) {
                console.log('✅ Please try your command again');
            }
        }
    }
};

// Cleanup old sessions
const cleanupOldSessions = async () => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log('🧹 Cleaning up old sessions...');
    
    try {
        const response = await axios.post(`${BASE_URL}/sessions/cleanup`, {}, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        console.log(`✅ ${response.data.message}`);
        await listSessions();
    } catch (err) {
        console.log('❌ Failed to cleanup sessions:', err.response?.data?.error || err.message);
    }
};

// Cleanup all sessions
const cleanupAllSessions = async () => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log('🧹 Cleaning up ALL sessions...');
    
    try {
        const response = await axios.post(`${BASE_URL}/sessions/cleanup-all`, {}, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        console.log(`✅ ${response.data.message}`);
        await listSessions();
    } catch (err) {
        console.log('❌ Failed to cleanup sessions:', err.response?.data?.error || err.message);
    }
};

// FIX: Properly stores the rotated refresh token, and forces re-login if the
// server doesn't return a new one (which would mean the old token is now invalid
// server-side and the next call would trigger a false "token reuse" security alert).
const refreshAccessToken = async () => {
    if (!refreshToken) {
        console.log('❌ No refresh token available');
        return false;
    }

    try {
        console.log('🔄 Attempting to refresh token...');
        
        const response = await axios.post(`${BASE_URL}/refresh`, {
            refreshToken: refreshToken
        });
        
        // Update access token
        accessToken = response.data.accessToken;
        
        // FIX: Always update stored refreshToken with the newly rotated one.
        // If the server doesn't return one, the old token is already invalidated
        // server-side — continuing to use it would trigger a token-reuse security
        // alert and revoke all sessions. Force re-login instead.
        if (response.data.refreshToken) {
            refreshToken = response.data.refreshToken;
            console.log('✅ Refresh token rotated and stored successfully');
        } else {
            console.log('⚠️ Server did not return a new refresh token.');
            console.log('The old token is now invalid. Please login again.');
            cleanup();
            menu();
            return false;
        }
        
        console.log('✅ Token refreshed successfully!');
        console.log('New access token:', accessToken.substring(0, 20) + '...');

        if (response.data.expiresAt) {
            console.log(`New token expires at: ${new Date(response.data.expiresAt).toLocaleString()}`);
        }
        return true;
    } catch (err) {
        console.log('❌ Failed to refresh token:', err.response?.data?.error || err.message);
        if (err.response?.data?.error?.includes('Security alert') || 
            err.response?.data?.error?.includes('token reuse')) {
            console.log('\n🔐 SECURITY ALERT: Possible token theft detected!');
            console.log('All sessions have been terminated for security.');
            console.log('Please login again.\n');
            cleanup();
            menu();
        } else if (err.response?.status === 401) {
            console.log('⚠️ Session expired. Please login again.');
            cleanup();
            menu();
        }
        return false;
    }
};

const setupTokenRefresh = () => {
    if (refreshInterval) {
        clearInterval(refreshInterval);
    }
    
    refreshInterval = setInterval(async () => {
        if (refreshToken) {
            console.log('\n🔄 Checking token status...');
            console.log('Current token valid:', !!accessToken);
            
            const tokenExpired = await isTokenExpired();
            
            if (tokenExpired) {
                console.log('🔄 Token expired or about to expire, refreshing...');
                await refreshAccessToken();
            } else {
                console.log('✅ Token still valid');
            }
        } else {
            console.log('⚠️ No refresh token available');
        }
    }, 5 * 60 * 1000);
};

const isTokenExpired = () => {
    if (!accessToken) return true;
    
    try {
        const base64Url = accessToken.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(base64));
        
        const expiryTime = payload.exp * 1000;
        const currentTime = Date.now();
        const timeLeft = expiryTime - currentTime;
        
        console.log(`⏱️ Token expires in ${Math.round(timeLeft / 60000)} minutes`);
        
        return timeLeft < 5 * 60 * 1000;
    } catch (err) {
        console.log('⚠️ Could not decode token');
        return true;
    }
};

const forceLogoutSession = async (sessionId) => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log(`🔒 Force logging out session: ${sessionId}...`);
    
    try {
        const response = await axios.post(`${BASE_URL}/sessions/${sessionId}/force-logout`, {}, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        console.log(`✅ ${response.data.message}`);
        await listSessions();
    } catch (err) {
        console.log('❌ Failed to force logout session:', err.response?.data?.error || err.message);
    }
};

const checkSuspiciousSessions = async () => {
    if (!accessToken) {
        console.log('❌ You need to login first');
        return;
    }
    
    console.log('🔍 Checking for suspicious sessions...');
    
    try {
        const response = await axios.get(`${BASE_URL}/sessions/suspicious`, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        
        const sessions = response.data.data;
        
        if (sessions.length === 0) {
            console.log('✅ No suspicious sessions found');
        } else {
            console.log('\n' + '━'.repeat(60));
            console.log('⚠️ SUSPICIOUS SESSIONS FOUND');
            console.log('━'.repeat(60));
            
            sessions.forEach(session => {
                console.log(`\n🔴 Session ID: ${session.sessionId}`);
                console.log(`   Device: ${session.deviceInfo?.type} · ${session.deviceInfo?.browser}`);
                console.log(`   Location: ${session.location?.city}, ${session.location?.country}`);
                console.log(`   Risk Score: ${session.riskScore}/100`);
                console.log('   Reasons:');
                session.reasons.forEach(reason => {
                    console.log(`     • ${reason}`);
                });
            });
            console.log('━'.repeat(60) + '\n');
        }
    } catch (err) {
        console.log('❌ Failed to check suspicious sessions:', err.response?.data?.error || err.message);
    }
};

// Connect to WebSocket
const connectWebSocket = (joinSpecific = false, chatId = null, chatType = null) => {
    console.log('Connecting to chat server...');

    if (!accessToken) {
        console.log('❌ No access token available. Please login again.');
        return;
    }

    socket = io('http://localhost:3000', {
        auth: { token: accessToken },
        transports: ['websocket', 'polling'] // Better fallback
    });
    
    socket.on('connect', () => {
        console.log('✅ Connected to chat server');
        
        if (joinSpecific && chatId && chatType) {
            socket.emit('join-chat', {
                chatId,
                chatType
            });
            currentChat = { id: chatId, type: chatType };
            currentRoom = `${chatType}:${chatId}`;
        } else {
            socket.emit('join-room', currentRoom);
        }
    });

    socket.on('connect_error', (err) => {
        console.log('❌ Connection error:', err.message);
        if (err.message.includes('auth') || err.message.includes('token')) {
            console.log('🔄 Token may be invalid, attempting refresh...');
            refreshAccessToken().then(refreshed => {
                if (refreshed) {
                    console.log('✅ Token refreshed, reconnecting...');
                    socket.auth = { token: accessToken };
                    socket.connect();
                }
            });
        }
    });

    socket.on('message-history', (data) => {
        const { chatId, chatType, messages } = data;

        if (messages.length > 0) {
            console.log('\n📜 Previous messages in this chat:');
            console.log('-'.repeat(40));

            messages.forEach(msg => {
                const sender = msg.senderId === currentUser.id ? 'You' : msg.senderName;
                const time = new Date(msg.createdAt).toLocaleTimeString();
                console.log(`[${time}] ${sender}: ${msg.content}`);
            });
            
            console.log('━'.repeat(40));
            console.log('📝 New messages:\n');
        } else {
            console.log('No previous messages in this chat');
        }
        enterChat();
    });

    socket.on('online-users', (users) => {
        if (inChat) {
            console.clear();
            console.log(`👥 Online (${users.length}): ${users.map(u => u.username).join(', ')}`);
            console.log(`📍 Current: ${currentRoom}\n`);
            rl.prompt();
        }
    });

    socket.on('new-message', (data) => {
        if (inChat && data.from !== currentUser.id) {
            const username = data.fromUsername || data.username || data.senderName || 'Unknown';
            printMessage(`💬 [${data.chatType}] ${username}: ${data.content}`);
        }
    });

    // SINGLE security-alert handler (consolidated)
    socket.on('security-alert', (data) => {
        console.log('\n' + '🔐'.repeat(20));
        
        let icon = '🔐';
        if (data.type === 'NEW_DEVICE_LOGIN') icon = '🆕';
        if (data.type === 'FORCE_LOGOUT') icon = '⚠️';
        if (data.type === 'SESSION_TERMINATED') icon = '🔚';
        if (data.type === 'TOKEN_THEFT_DETECTED') {
            icon = '🚨';
            console.log('🚨 CRITICAL SECURITY ALERT!');
        }

        console.log(`${icon} SECURITY ALERT: ${data.type || 'General Alert'}`);
        console.log('🔐'.repeat(20));
        console.log(data.message);
        
        if (data.device) console.log(`Device: ${data.device}`);
        if (data.location) console.log(`Location: ${data.location}`);
        if (data.time) console.log(`Time: ${data.time}`);
        if (data.severity === 'HIGH') {
            console.log('\n⚠️ Action required: Please login again immediately!');
            setTimeout(() => {
                console.log('Force logging out for security...');
                cleanup();
                menu();
            }, 3000);
        }
        
        console.log('🔐'.repeat(20) + '\n');
        
        if (inChat) {
            rl.prompt();
        }
    });

    socket.on('rate-limit-status', (status) => {
        console.log('\n📊 Your Rate Limit Status:');
        console.log(`Messages: ${status.messages.remaining}/${status.messages.total} remaining`);
        if (status.messages.resetIn > 0) {
            console.log(`Messages reset in: ${status.messages.resetIn}s`);
        }
        console.log(`Joins: ${status.joins.remaining}/${status.joins.total} remaining`);
        if (status.penalized) {
            console.log('⚠️ Your account is temporarily restricted due to rate limit violations');
        }
        console.log('');
    });
    
    socket.on('rate-limit-info', (info) => {
        console.log(`\n${info.message}`);
    });

    socket.on('room-message', (data) => {
        if (inChat && data.from !== currentUser.id) {
            printMessage(`💬 [#${data.roomId}] ${data.fromUsername}: ${data.content}`);
        }
    });

    socket.on('force-disconnect', (data) => {
        console.log('\n' + '⚠️'.repeat(20));
        console.log('⚠️ FORCE DISCONNECT');
        console.log('⚠️'.repeat(20));
        console.log(data.message);
        console.log(`Terminated by: ${data.terminatedBy}`);
        console.log(`Time: ${data.time}`);
        console.log('⚠️'.repeat(20) + '\n');

        // Clean up and return to menu
        cleanup();
        menu();
    });

    socket.on('private-message', (data) => {
        if (inChat && data.from !== currentUser.id) {
            printMessage(`📨 [Private from ${data.fromUsername}]: ${data.content}`);
        }
    });

    socket.on('user-joined', (data) => {
        if (inChat && data.userId !== currentUser.id) {
            const username = data.username || data.fromUsername || 'Unknown';
            printMessage(`🟢 ${username} joined the chat`);
        }
    });

    socket.on('user-left', (data) => {
        if (inChat && data.userId !== currentUser.id) {
            printMessage(`🔴 ${data.username} left the chat`);
        }
    });

    socket.on('joined-chat', (data) => {
        if (inChat) {
            printMessage(`\n✅ ${data.message}`);
        }
    });

    socket.on('chat-users', (users) => {
        if (inChat && users.length > 0) {
            printMessage(`\n👥 Users in this chat: ${users.map(u => u.username).join(', ')}`);
        }
    });

    socket.on('user-typing', (data) => {
        if (inChat && data.userId !== currentUser.id && data.isTyping) {
            printMessage(`✍️ ${data.username} is typing...`);
        }
    });

    socket.on('error', (data) => {
        if (data.code === 'RATE_LIMITED') {
            printMessage(`⏱️ ${data.message}`);
            if (data.retryAfter) {
                printMessage(`Please wait ${data.retryAfter} seconds before trying again.`);
            }
        } else if (inChat) {
            printMessage(`❌ Error: ${data.message}`);
        }
    });

    socket.on('disconnect', () => {
        console.log('\n❌ Disconnected from server');
        if (inChat) {
            inChat = false;
            showAuthenticatedMenu();
        } else {
            menu();
        }
    });
};

// Handle input in chat
rl.on('line', async (input) => {
    if (!socket || !socket.connected || !inChat) return;

    if (input.startsWith('/')) {
        await handleCommand(input);
    } else if (input.trim()) {
        if (currentChat.type === 'personal' || currentChat.type === 'group') {
            socket.emit('send-message', {
                chatId: currentChat.id,
                chatType: currentChat.type,
                content: input.trim()
            });
            rl.prompt();
        } else {
            socket.emit('room-message', {
                roomId: currentRoom,
                content: input.trim()
            });
            rl.prompt();
        }
    }
});

// Logout function
const logout = async () => {
    console.log('🚪 Logging out...');
    
    try {
        if (accessToken) {
            try {
                await axios.post(`${BASE_URL}/logout`, {}, {
                    headers: { Authorization: `Bearer ${accessToken}` }
                });
                console.log('✅ Server session terminated');
            } catch (err) {
                if (err.response?.status === 401) {
                    console.log('⚠️ Token already expired, cleaning up locally...');
                } else {
                    console.log('⚠️ Error during server logout:', err.response?.data?.error || err.message);
                }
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
        const base64Url = accessToken.split('.')[1];
        const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
        const payload = JSON.parse(atob(base64));
        const timeLeft = Math.round((payload.exp * 1000 - Date.now()) / 60000);
        return timeLeft > 0 ? `${timeLeft} minutes` : 'Expired';
    } catch {
        return 'Unknown';
    }
};

// Cleanup function
const cleanup = () => {
    if (socket) {
        socket.disconnect();
    }
    if (refreshInterval) {
        clearInterval(refreshInterval);
        refreshInterval = null;
    }
    
    token = null;
    accessToken = null;
    refreshToken = null;
    sessionId = null;
    currentUser = null;
    currentChat = { id: 'general', type: 'room' };
    currentRoom = 'general';
    inChat = false;
};

// Exit to menu
const exitToMenu = () => {
    console.log('\n🔙 Returning to main menu...');
    inChat = false;
    showAuthenticatedMenu();
};

// Handle commands
const handleCommand = async (command) => {
    const parts = command.split(' ');
    const cmd = parts[0].toLowerCase();

    switch (cmd) {
        case '/help':
            console.log('\n' + '━'.repeat(60));
            console.log('📋 AVAILABLE COMMANDS');
            console.log('━'.repeat(60));
            console.log('📱 CHAT COMMANDS (type these while in a chat):');
            console.log('  /join [room]       - Join a room');
            console.log('  /personal          - List personal chats');
            console.log('  /groups            - List group chats');
            console.log('  /users             - Show users in current chat');
            console.log('  /clear             - Clear screen');
            console.log('\n🔐 SESSION COMMANDS (available anywhere with /):');
            console.log('  /devices           - List all active devices');
            console.log('  /devices details <id> - Show device details');
            console.log('  /devices trust <id>   - Mark device as trusted');
            console.log('  /status            - Shows the session detail');
            console.log('  /logout <id>       - Logout specific device');
            console.log('  /logout-other      - Logout all other devices');
            console.log('  /refresh-token     - Refresh token and show it');
            console.log('  /show-refresh      - Show current refresh token info');
            console.log('  /save-token        - Save token');
            console.log('  /force-logout <id> - Force logout a session');
            console.log('  /suspicious        - Check for suspicious sessions');
            console.log('  /cleanup           - Clean up old sessions');
            console.log('  /cleanup-all       - Clean up ALL other sessions');
            console.log('  /limits            - Show rate limit status');
            console.log('  /token             - Show token information');
            console.log('  /help              - Show this help');
            console.log('  /quit              - Exit application');
            console.log('━'.repeat(60) + '\n');
            break;

        case '/exit':
            exitToMenu();
            break;

        case '/join':
            if (parts[1]) {
                currentRoom = parts[1];
                currentChat = { id: parts[1], type: 'room' };
                socket.emit('join-room', currentRoom);
                console.log(`🚪 Joined room: #${currentRoom}`);
                rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
                rl.prompt();
            } else {
                console.log('❌ Please specify a room. Usage: /join <roomName>');
            }
            break;

        case '/personal':
            if (inChat) {
                console.log('⚠️ Use /exit first to leave current chat');
            } else {
                showPersonalChats();
            }
            break;

        case '/groups':
            if (inChat) {
                console.log('⚠️ Use /exit first to leave current chat');
            } else {
                showGroups();
            }
            break;

        case '/users':
            if (currentChat.type === 'personal' || currentChat.type === 'group') {
                socket.emit('get-chat-users', {
                    chatId: currentChat.id,
                    chatType: currentChat.type
                });
            } else {
                console.log('👥 Users in general chat - use /personal or /groups for specific chats');
            }
            break;

        case '/clear':
            console.clear();
            break;
        
        case '/devices':
        case '/sessions':
            if (parts.length > 1 && parts[1] === 'details') {
                if (parts[2]) {
                    await showSessionDetails(parts[2]);
                } else {
                    console.log('❌ Please provide a session ID. Usage: /devices details <sessionId>');
                }
            } else if (parts.length > 1 && parts[1] === 'trust') {
                if (parts[2]) {
                    await trustDevice(parts[2]);
                } else {
                    console.log('❌ Please provide a session ID. Usage: /devices trust <sessionId>');
                }
            } else {
                await listSessions();
            }
            break;

        case '/limits':
            console.log('\n⏱️ Rate Limits:');
            console.log('  • Messages: 60 per minute');
            console.log('  • Chat joins: 10 per minute');
            console.log('  • Events: 120 per minute');
            console.log('  • Login attempts: 5 per 15 minutes');
            console.log('  • Registration: 3 per hour\n');
            if (socket && socket.connected) {
                socket.emit('get-rate-limit-status');
            }
            break;

        case '/logout':
            if (parts.length > 1) {
                await logoutSession(parts[1]);
            } else {
                await logout();
            }
            break;

        case '/logout-other':
            await logoutAllOtherDevices();
            break;

        case '/force-logout':
            if (parts.length > 1) {
                await forceLogoutSession(parts[1]);
            } else {
                console.log('Please provide a session ID, Usage: /force-logout <sessionId>');
            }
            break;

        case '/suspicious':
            await checkSuspiciousSessions();
            break;
        
        case '/trust':
            if (parts.length > 1) {
                await trustDevice(parts[1]);
            } else {
                console.log('❌ Please provide a session ID. Usage: /trust <sessionId>');
            }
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
            console.log(`Has refresh token: ${!!refreshToken ? '✅ Yes' : '❌ No'}`);
            if (refreshToken) {
                console.log(`Token: ${refreshToken.substring(0, 40)}...`);
                console.log(`Length: ${refreshToken.length} characters`);
                // Try to decode it
                try {
                    const base64Url = refreshToken.split('.')[1];
                    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
                    const payload = JSON.parse(atob(base64));
                    console.log(`Token type: ${payload.type}`);
                    console.log(`User ID: ${payload.userId}`);
                    console.log(`Session ID: ${payload.sessionId}`);
                    const expiryTime = new Date(payload.exp * 1000);
                    console.log(`Expires at: ${expiryTime.toLocaleString()}`);
                } catch (e) {
                    console.log('Could not decode token');
                }
            }
            console.log('━'.repeat(40) + '\n');
            break;
        
        case '/save-token':
            console.log('💾 Saving old refresh token for testing...');
            console.log('Old refresh token:', refreshToken);
            break;

        case '/token':
            if (!accessToken) {
                console.log('❌ No token available');
                return;
            }

            try {
                const base64Url = accessToken.split('.')[1];
                const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
                const payload = JSON.parse(atob(base64));

                const expiryTime = new Date(payload.exp * 1000);
                const currentTime = new Date();
                const timeLeft = Math.round((expiryTime - currentTime) / 60000);

                console.log('\n🔐 TOKEN INFORMATION');
                console.log('━'.repeat(40));
                console.log(`User ID: ${payload.userId}`);
                console.log(`Session ID: ${payload.sessionId}`);
                console.log(`Token type: ${payload.type}`);
                console.log(`Version: ${payload.version || 1}`);
                console.log(`Issued at: ${new Date(payload.iat * 1000).toLocaleString()}`);
                console.log(`Expires at: ${expiryTime.toLocaleString()}`);
                console.log(`Time left: ${timeLeft} minutes`);
                console.log(`Status: ${timeLeft < 5 ? '⚠️ Expiring soon' : '✅ Valid'}`);
                console.log('━'.repeat(40) + '\n');

            } catch (err) {
                console.log('❌ Could not decode token');
            }
            break;
        
        case '/status':
            console.log('\n📊 SESSION STATUS');
            console.log('━'.repeat(40));
            console.log(`Logged in: ${!!currentUser ? '✅ Yes' : '❌ No'}`);
            console.log(`Username: ${currentUser?.username || 'N/A'}`);
            console.log(`Has accessToken: ${!!accessToken ? '✅' : '❌'}`);
            console.log(`Has refreshToken: ${!!refreshToken ? '✅' : '❌'}`);
            console.log(`Session ID: ${sessionId || 'N/A'}`);
            console.log(`In chat: ${inChat ? '✅' : '❌'}`);
            console.log(`Token expires in: ${await getTokenTimeLeft()}`);
            console.log('━'.repeat(40) + '\n');
            break;

        case '/quit':
            console.log('👋 Goodbye!');
            cleanup();
            process.exit(0);

        default:
            console.log('❌ Unknown command. Type /help for available commands.');
    }
};

// Start the application
console.log('Welcome to Terminal Chat!');
console.log('🔍 Checking server connection...');

checkServerHealth().then(isHealthy => {
    if (isHealthy) {
        console.log('✅ Server is running');
    } else {
        console.log('❌ Server is not reachable. Make sure the server is running on port 3000.');
    }
    menu();
});

// Handle exit
process.on('SIGINT', () => {
    console.log('\n\n👋 Goodbye!');
    cleanup();
    process.exit(0);
});