import axios from 'axios';
import readline from 'readline';
import { io } from 'socket.io-client';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true
});

// At the top of your index.js, update the variable declarations:

const BASE_URL = 'http://localhost:3000';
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

const menu = () => {
    inChat = false;
    console.log('\n=== Terminal Chat Client ===');
    console.log('1. Login');
    console.log('2. Register');
    console.log('3. Exit');
    rl.question('\nChoose an option: ', handleChoice);
};

const printMessage = (msg) => {
    // Save current input
    const currentInput = rl.line;
    
    // Move cursor to the beginning of the line and clear it
    readline.cursorTo(process.stdout, 0);
    readline.clearLine(process.stdout, 0);
    
    // Print the actual message
    console.log(msg);
    
    // Restore prompt and input
    if (currentUser && inChat) {
        rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
        rl.prompt();
        if (currentInput) {
            rl.write(currentInput);
        }
    }
};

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
            rl.close();
            process.exit(0);
        default:
            console.log('Invalid option, please try again');
            menu();
    }
};

const promptLogin = () => {
    rl.question('Username: ', (username) => {
        rl.question('Password: ', async (password) => {
            try {
                const response = await axios.post(`${BASE_URL}/login`, { 
                    username, 
                    password 
                });
                
                // Store BOTH tokens
                token = response.data.token;              // Legacy token (for backward compatibility)
                accessToken = response.data.accessToken;  // New short-lived token
                refreshToken = response.data.refreshToken; // For refreshing
                sessionId = response.data.sessionId;
                
                currentUser = response.data.user;
                
                console.log('\n✅ Login successful!');
                console.log(`Welcome, ${currentUser.username}!`);
                console.log('Access Token:', accessToken.substring(0, 20) + '...');
                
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

const showAuthenticatedMenu = () => {
    inChat = false;
    console.log('\n=== Authenticated Menu ===');
    console.log('1. 💬 Start Personal Chat');
    console.log('2. 👥 Join Group Chat');
    console.log('3. 🔌 Connect to General Chat');
    console.log('4. 🔑 Verify Token');
    console.log('5. 🚪 Logout');
    
    rl.question('\nChoose an option: ', async (choice) => {
        switch (choice) {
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
                logout();
                break;
            default:
                console.log('Invalid option');
                showAuthenticatedMenu();
        }
    });
};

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

const startPersonalChat = (userId) => {
    // Check if user exists in available chats
    const user = availablePersonalChats.find(u => u.id === userId);
    
    if (!user) {
        console.log(`\n❌ User with ID "${userId}" not found. Please select from the list.`);
        showPersonalChats(); // Show the menu again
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

const enterChat = () => {
    inChat = true;
    rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
};

const verifyToken = async () => {
    try {
        // Try with accessToken first, fall back to legacy token
        const tokenToVerify = accessToken || token;
        
        const response = await axios.post(`${BASE_URL}/verify`, {}, {
            headers: { Authorization: `Bearer ${tokenToVerify}` }
        });
        console.log('✅ Token is valid!');
        console.log('User:', response.data.user);
        
        // If legacy token was used and it worked, we're good
        // If access token was used, it's also good
    } catch (err) {
        console.log('❌ Token is invalid or expired');
        
        // Try to refresh if we have refresh token
        if (refreshToken) {
            console.log('🔄 Attempting to refresh token...');
            await refreshAccessToken();
        }
    }
};

const refreshAccessToken = async () => {
    try {
        const response = await axios.post(`${BASE_URL}/refresh`, {
            refreshToken: refreshToken
        });
        
        accessToken = response.data.accessToken;
        refreshToken = response.data.refreshToken; // New refresh token (if rotated)
        
        console.log('✅ Token refreshed successfully!');
        return true;
    } catch (err) {
        console.log('❌ Failed to refresh token:', err.response?.data?.error || err.message);
        return false;
    }
};

const connectWebSocket = (joinSpecific = false, chatId = null, chatType = null) => {
    console.log('Connecting to chat server...');

    socket = io('http://localhost:3000', {
        auth: { token: accessToken }
    });
    
    socket.on('connect', () => {
        
        if (joinSpecific && chatId && chatType) {
            socket.emit('join-chat', {
                chatId,
                chatType
            });
            currentChat = { id: chatId, type: chatType };
            currentRoom = `${chatType}:${chatId}`;
        } else {
            // For general chat, we need to join the room properly
            socket.emit('join-room', currentRoom);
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
            // FIXED: read 'content' instead of 'message'
            printMessage(`💬 [${data.chatType}] ${data.fromUsername}: ${data.content}`);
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
            // FIXED: read 'content' instead of 'message'
            printMessage(`💬 [#${data.roomId}] ${data.fromUsername}: ${data.content}`);
        }
    });

    socket.on('private-message', (data) => {
        if (inChat && data.from !== currentUser.id) {
            // FIXED: read 'content' instead of 'message'
            printMessage(`📨 [Private from ${data.fromUsername}]: ${data.content}`);
        }
    });

    socket.on('user-joined', (data) => {
        if (inChat && data.userId !== currentUser.id) {
            printMessage(`🟢 ${data.username} joined the chat`);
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

// Handles input globally once connected
rl.on('line', async (input) => {
    if (!socket || !socket.connected || !inChat) return;

    if (input.startsWith('/')) {
        handleCommand(input);
    } else if (input.trim()) {
        if (currentChat.type === 'personal' || currentChat.type === 'group') {
            socket.emit('send-message', {
                chatId: currentChat.id,
                chatType: currentChat.type,
                content: input.trim()
            });
            rl.prompt();
        } else {
            // For general chat, use room-message
            // FIXED: emit as 'content' instead of 'message'
            socket.emit('room-message', {
                roomId: currentRoom,
                content: input.trim()
            });
            rl.prompt();
        }
    }
});

const logout = async () => {
    console.log('🚪 Logging out...');
    
    try {
        // Use accessToken for authentication
        if (accessToken) {
            await axios.post(`${BASE_URL}/logout`, {}, {
                headers: { Authorization: `Bearer ${accessToken}` }
            });
            console.log('✅ Server session terminated');
        }
    } catch (err) {
        console.log('⚠️ Error during server logout:', err.response?.data?.error || err.message);
    } finally {
        // Disconnect WebSocket
        if (socket) {
            socket.disconnect();
        }
        
        // Clear ALL tokens
        token = null;
        accessToken = null;
        refreshToken = null;
        sessionId = null;
        currentUser = null;
        currentChat = { id: 'general', type: 'room' };
        currentRoom = 'general';
        inChat = false;
        
        console.log('✅ Logged out successfully!');
        menu();
    }
};

const exitToMenu = () => {
    console.log('\n🔙 Returning to main menu...');
    inChat = false;
    showAuthenticatedMenu();
};

const handleCommand = (command) => {
    const parts = command.split(' ');
    const cmd = parts[0].toLowerCase();

    switch (cmd) {
        case '/help':
            console.log('\n📋 Available commands:');
            console.log('  /help        - Show this help');
            console.log('  /exit        - Exit to main menu');
            console.log('  /rooms       - List available rooms');
            console.log('  /join [room] - Join a room');
            console.log('  /personal    - List personal chats');
            console.log('  /groups      - List group chats');
            console.log('  /users       - Show users in current chat');
            console.log('  /clear       - Clear screen');
            console.log('  /logout      - Disconnect and logout');
            console.log('  /quit        - Exit application\n');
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
            logout();
            break;

        case '/quit':
            console.log('👋 Goodbye!');
            process.exit(0);

        default:
            console.log('❌ Unknown command. Type /help for available commands.');
    }
};

console.log('Welcome to Terminal Chat!');
menu();