import axios from 'axios';
import readline from 'readline';
import { io } from 'socket.io-client';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: true
});

const BASE_URL = 'http://localhost:3000';
let token = null;
let currentUser = null;
let socket = null;
let currentRoom = 'general';
let currentChat = {
    id: 'general',
    type: 'room'
};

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
    console.log('\n=== Terminal Chat Client ===');
    console.log('1. Login');
    console.log('2. Register');
    console.log('3. Exit');
    rl.question('\nChoose an option: ', handleChoice);
};

const printMessage = (msg) => {
    rl.pause();

    // Move cursor to the beginning of the line and clear it
    process.stdout.clearLine(0);
    process.stdout.cursorTo(0);
    
    // Print the actual message
    console.log(msg);
    rl.resume();
    if (currentUser) {
        rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
    }
    // Redraw the prompt so the user can keep typing
    rl.prompt(true); 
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
                
                token = response.data.token;
                currentUser = response.data.user;
                
                console.log('\n✅ Login successful!');
                console.log(`Welcome, ${currentUser.username}!`);
                console.log('Token:', token.substring(0, 20) + '...');
                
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
    console.log('\n=== Authenticated Menu ===');
    console.log('1. 💬 Start Personal Chat');
    console.log('2. 👥 Join Group Chat');
    console.log('3. 🔌 Connect to General Chat (WebSocket)');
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
    const user = availablePersonalChats.find(u => u.id === userId) || { name: userId };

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
    }
};

const verifyToken = async () => {
    try {
        const response = await axios.post(`${BASE_URL}/verify`, {}, {
            headers: { Authorization: `Bearer ${token}` }
        });
        console.log('✅ Token is valid!');
        console.log('User:', response.data.user);
    } catch (err) {
        console.log('❌ Token is invalid or expired');
    }
};

const connectWebSocket = (joinSpecific = false, chatId = null, chatType = null) => {
    console.log('Connecting to chat server...');

    socket = io('http://localhost:3000', {
        auth: { token }
    });
    
    socket.on('connect', () => {
        console.log('✅ Connected to chat!');
        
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
        
        console.log('📝 Type your messages (type /help for commands)');
        rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
        rl.prompt();
    });

    socket.on('online-users', (users) => {
        console.clear();
        console.log(`👥 Online (${users.length}): ${users.map(u => u.username).join(', ')}`);
        console.log(`📍 Current: ${currentRoom}\n`);
        rl.prompt();
    });

    socket.on('new-message', (data) => {
        if (data.from !== currentUser.id) {
            printMessage(`💬 [${data.chatType}] ${data.fromUsername}: ${data.message}`);
        }
    });

    socket.on('room-message', (data) => {
        if (data.from !== currentUser.id) {
            printMessage(`💬 [#${data.roomId}] ${data.fromUsername}: ${data.message}`);
        }
    });

    socket.on('private-message', (data) => {
        if (data.from !== currentUser.id) {
            printMessage(`📨 [Private from ${data.fromUsername}]: ${data.message}`);
        }
    });

    socket.on('user-joined', (data) => {
        if (data.userId !== currentUser.id) {
            printMessage(`🟢 ${data.username} joined the chat`);
        }
    });

    socket.on('user-left', (data) => {
        if (data.userId !== currentUser.id) {
            printMessage(`🔴 ${data.username} left the chat`);
        }
    });

    socket.on('joined-chat', (data) => {
        printMessage(`\n✅ ${data.message}`);
    });

    socket.on('chat-users', (users) => {
        if (users.length > 0) {
            printMessage(`\n👥 Users in this chat: ${users.map(u => u.username).join(', ')}`);
        }
    });

    socket.on('user-typing', (data) => {
        if (data.userId !== currentUser.id && data.isTyping) {
            printMessage(`✍️ ${data.username} is typing...`);
        }
    });

    socket.on('error', (data) => {
        printMessage(`❌ Error: ${data.message}`);
    });

    socket.on('disconnect', () => {
        console.log('\n❌ Disconnected from server');
        menu();
    });
};

//Handles input globally once connected
rl.on('line', async (input) => {
    if (!socket || !socket.connected) return;

    if (input.startsWith('/')) {
        handleCommand(input);
    } else if (input.trim()) {
        if (currentChat.type === 'personal' || currentChat.type === 'group') {
            socket.emit('send-message', {
                chatId: currentChat.id,
                chatType: currentChat.type,
                message: input
            });
        } else {
            // For general chat, we need to use room-message
            socket.emit('room-message', {
                roomId: currentRoom,
                message: input
            });
        }
    }
    // Don't call rl.prompt() here as it's called in printMessage
});

const logout = () => {
    if (socket) {
        socket.disconnect();
    }
    token = null;
    currentUser = null;
    currentChat = { id: 'general', type: 'room' };
    currentRoom = 'general';
    console.log('✅ Logged out successfully!');
    menu();
};

const handleCommand = (command) => {
    const parts = command.split(' ');
    const cmd = parts[0].toLowerCase();

    switch (cmd) {
        case '/help':
            console.log('\n📋 Available commands:');
            console.log('  /help        - Show this help');
            console.log('  /rooms       - List available rooms');
            console.log('  /join [room] - Join a room');
            console.log('  /personal    - List personal chats');
            console.log('  /groups      - List group chats');
            console.log('  /users       - Show users in current chat');
            console.log('  /clear       - Clear screen');
            console.log('  /back        - Return to main menu');
            console.log('  /logout      - Disconnect and logout');
            console.log('  /quit        - Exit application\n');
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
            showPersonalChats();
            break;

        case '/groups':
            showGroups();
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

        case '/back':
            if (socket) {
                socket.disconnect();
            }
            showAuthenticatedMenu();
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