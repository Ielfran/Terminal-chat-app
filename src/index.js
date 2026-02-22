import axios from 'axios';
import readline from 'readline';
import  { io } from 'socket.io-client';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const BASE_URL = 'http://localhost:3000';
let token = null;
let currentUser = null;
let socket = null;
let currentRoom = 'general';

const menu = () => {
    console.log('\n=== Terminal Chat Client ===');
    console.log('1. Login');
    console.log('2. Register');
    console.log('3. Exit');
    rl.question('\nChoose an option: ', handleChoice);
};

const printMessage = (msg) => {
    // 1. Move cursor to the beginning of the line and clear it
    process.stdout.clearLine(0);
    process.stdout.cursorTo(0);
    
    // 2. Print the actual message
    console.log(msg);
    
    // 3. Redraw the prompt so the user can keep typing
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
                const response = await axios.post(`${BASE_URL}/register`, { 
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
    console.log('1. Connect to Chat (WebSocket)');
    console.log('2. Verify Token');
    console.log('3. Logout');
    
    rl.question('\nChoose an option: ', async (choice) => {
        switch (choice) {
            case '1':
                console.log('Connecting to WebSocket...');
                connectWebSocket();
                break;
            case '2':
                await verifyToken();
                showAuthenticatedMenu();
                break;
            case '3':
                token = null;
                currentUser = null;
                console.log('Logged out successfully');
                menu();
                break;
            default:
                console.log('Invalid option');
                showAuthenticatedMenu();
        }
    });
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

const connectWebSocket = () => {
    console.log('Connecting to chat server...');

    socket = io('http://localhost:3000', {
        auth: {token}
    });
    
    socket.on('connect', () => {
        console.log('✅ Connected to chat!');
        console.log('📝 Type your messages (type /help for commands)');
        
        // Join default room
        socket.emit('join-room', currentRoom);
        
        showChatInterface();
    });

    socket.on('online-users', (users) => {
        console.clear();
        console.log(`👥 Online (${users.length}): ${users.map(u => u.username).join(', ')}`);
        console.log(`📍 Current room: #${currentRoom}\n`);
    });

    socket.on('room-message', (data) => {
        printMessage(`💬 [#${data.roomId}] ${data.fromUsername}: ${data.message}`);
    });

    socket.on('private-message', (data) => {
        printMessage(`📨 [Private from ${data.fromUsername}]: ${data.message}`);
    });

    socket.on('user-joined', (data) => {
        printMessage(`🟢 ${data.username} joined #${data.roomId}`);
    });

    socket.on('user-typing', (data) => {
        if (data.isTyping) {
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

}

const showChatInterface = () => {
    rl.setPrompt(`${currentUser.username}@${currentRoom}> `);
    rl.prompt();
   /*  rl.question('', (input) => {
        if (input.startsWith('/')) {
            handleCommand(input);
        } else if (input.trim()) {
            socket.emit('room-message', {
                roomId: currentRoom,
                message: input
            });
        }
        rl.prompt();
        //showChatInterface();
    }); */
};
//Handles input globally once connected
rl.on('line', async (input) => {
    if (!socket || !socket.connected) return;

    if (input.startsWith('/')) {
        handleCommand(input);
    } else if (input.trim()) {
        socket.emit('room-message', {
            roomId: currentRoom,
            message: input
        });
    }
    rl.prompt();
});

const handleCommand = (command) => {
    const parts = command.split(' ');
    const cmd = parts[0].toLowerCase();

    switch (cmd) {
        case '/help':
            console.log('\n📋 Available commands:');
            console.log('  /help     - Show this help');
            console.log('  /rooms    - List available rooms');
            console.log('  /join [room] - Join a room');
            console.log('  /msg [user] [message] - Send private message');
            console.log('  /users    - Show online users');
            console.log('  /clear    - Clear screen');
            console.log('  /logout   - Disconnect and logout');
            console.log('  /quit     - Exit application\n');
            break;

        case '/join':
            if (parts[1]) {
                currentRoom = parts[1];
                socket.emit('join-room', currentRoom);
                console.log(`🚪 Joined room: #${currentRoom}`);
            }
            break;

        case '/msg':
            if (parts.length >= 3) {
                const targetUser = parts[1];
                const message = parts.slice(2).join(' ');
                
                // You'd need to map username to userId
                // For now, we'll emit with username
                socket.emit('private-message', {
                    to: targetUser, // This should be userId
                    message
                });
            }
            break;

        case '/users':
            break;

        case '/clear':
            console.clear();
            break;

        case '/logout':
            socket.disconnect();
            token = null;
            currentUser = null;
            menu();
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