const WebSocket = require('ws');
const readline = require('readline');

const WS_URL = 'ws://localhost:8081/chat';

console.log(`Connecting to ${WS_URL}...`);

const ws = new WebSocket(WS_URL, {
    headers: {
        'User-Agent': 'TerminalChat/1.0',
    },
    handshakeTimeout: 10000
});

let username = null;
let isNamePrompt = true;

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: ''
});

const colors = {
    reset: '\x1b[0m',
    bright: '\x1b[1m',
    dim: '\x1b[2m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    magenta: '\x1b[35m',
    cyan: '\x1b[36m',
    red: '\x1b[31m'
};
ws.on('open', () => {
    console.log(`${colors.green}✓ Connected to chat server!${colors.reset}\n`);
});


ws.on('message', (data) => {
    try {
        const message = JSON.parse(data);
        
        // Clear current line
        process.stdout.clearLine();
        process.stdout.cursorTo(0);

        switch (message.type) {
            case 'system':
                if (message.history) {
                    // Show chat history
                    console.log(`\n${colors.cyan}═══════════════════════════════════════${colors.reset}`);
                    console.log(`${colors.bright}📜 Chat History (last ${message.history.length} messages):${colors.reset}`);
                    console.log(`${colors.cyan}═══════════════════════════════════════${colors.reset}`);
                    
                    message.history.forEach(msg => {
                        const time = colors.dim + msg.timestampStr + colors.reset;
                        if (msg.sender === 'System') {
                            console.log(`${time} ${colors.yellow}${msg.message}${colors.reset}`);
                        } else {
                            console.log(`${time} ${colors.green}${msg.sender}:${colors.reset} ${msg.message}`);
                        }
                    });
                    console.log(`${colors.cyan}═══════════════════════════════════════${colors.reset}\n`);
                } else {
                    console.log(`${colors.yellow}${message.message}${colors.reset}`);
                }
                break;

            case 'error':
                console.log(`${colors.red}❌ ${message.message}${colors.reset}`);
                break;

            case 'join':
                console.log(`${colors.green}🟢 ${message.message}${colors.reset}`);
                break;

            case 'leave':
                console.log(`${colors.red}🔴 ${message.message}${colors.reset}`);
                break;

            case 'chat':
                console.log(`${colors.dim}[${message.timestamp}]${colors.reset} ${colors.green}${message.sender}:${colors.reset} ${message.message}`);
                break;

            case 'userlist':
                console.log(`\n${colors.cyan}👥 Online users: ${message.users.join(', ')}${colors.reset}\n`);
                break;
        }

        // Show prompt if not in name registration
        if (username) {
            rl.prompt();
        }
    } catch (e) {
        // Handle plain text messages (backward compatibility)
        if (!username) {
            console.log(data.toString());
        } else {
            process.stdout.clearLine();
            process.stdout.cursorTo(0);
            console.log(`\r${data}`);
            rl.prompt();
        }
    }
});


rl.on('line', async (input) => {
    const trimmedInput = input.trim();
    
    if (!username) {
        if (trimmedInput) {
            ws.send(trimmedInput);
        }
        return;
    }
    if (trimmedInput.toLowerCase() === '/exit' || trimmedInput.toLowerCase() === '/quit') {
        console.log(`${colors.yellow}Disconnecting...${colors.reset}`);
        ws.close();
        process.exit(0);
    } else if (trimmedInput.toLowerCase() === '/help') {
        console.log(`\n${colors.cyan}Available commands:${colors.reset}`);
        console.log('  /help  - Show this help message');
        console.log('  /exit  - Exit the chat');
        console.log('  /quit  - Exit the chat');
        console.log('  Just type your message to chat\n');
        rl.prompt();
    } else if (trimmedInput) {
        ws.send(trimmedInput);
    } else {
        rl.prompt();
    }
});

ws.on('error', (error) => {
    console.error(`${colors.red}WebSocket error:${colors.reset}`, error.message);
});

ws.on('close', (code, reason) => {
    console.log(`\n${colors.yellow}Disconnected from server${colors.reset}`);
    process.exit(0);
});

process.on('SIGINT', () => {
    console.log(`\n${colors.yellow}Disconnecting ....${colors.reset}`);
    ws.close();
    process.exit(0);
});




























/* const WebSocket = require('ws');
const readline = require('readline');

// Try different connection options
const WS_URL = 'ws://localhost:8081/chat';  // Match the new port and path

console.log(`Connecting to ${WS_URL}...`);

const ws = new WebSocket(WS_URL, {
    // Add headers to avoid proxy detection
    headers: {
        'User-Agent': 'Mozilla/5.0',
        'Upgrade': 'websocket',
        'Connection': 'Upgrade'
    },
    // Increase timeout
    handshakeTimeout: 10000,
    // Don't follow redirects
    followRedirects: false
});

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    prompt: 'You: '
});

ws.on('open', () => {
    console.log('✓ Connected to chat server!');
    console.log('Type your messages (type "exit" to quit):\n');
    rl.prompt();
});

ws.on('message', (data) => {
    process.stdout.clearLine();
    process.stdout.cursorTo(0);
    console.log(`\r${data}`);
    rl.prompt();
});

rl.on('line', (input) => {
    if (input.toLowerCase() === 'exit') {
        console.log('Disconnecting...');
        ws.close();
        process.exit(0);
    }
    
    if (input.trim()) {
        ws.send(input);
    }
    
    rl.prompt();
});

ws.on('error', (error) => {
    console.error('WebSocket error:', error.message);
});

ws.on('close', (code, reason) => {
    console.log(`\nDisconnected from server (Code: ${code}, Reason: ${reason})`);
    process.exit(0);
}); */