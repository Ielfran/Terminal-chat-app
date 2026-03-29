// src/server.js
import http from 'http';
import app from './app.js';
import db from './config/db.js';
import socketServer from './config/socket.js';
import rateLimiter from './middleware/rate-limiter.js';
import sessionCleanupJob from './jobs/sessionCleanup.job.js';
import cookieParser from 'cookie-parser';
import botSessionService from './services/bot-session.service.js';
import 'dotenv/config';

const PORT = process.env.PORT || 3000;
let server;

async function startServer() {
    try {
        console.log('🚀 Starting server...');
        
        // Add cookie parser
        app.use(cookieParser());
        
        // Connect to database and wait for it to complete
        console.log('📊 Attempting database connection...');
        await db.connect();
        
        // Verify connection
        if (!db.isConnected()) {
          throw new Error('Database connection verification failed');
        }
        
        console.log('📊 Database connection verified');
        console.log('📊 Connection status:', db.getStatus());
        
        // Create HTTP server
        server = http.createServer(app);
        
        // Initialize WebSocket
        socketServer.initialize(server, rateLimiter);
        await botSessionService.initialize();

        console.log('✅ WebSocket server initialized with rate limiting');
        
        // Start HTTP server
        server.listen(PORT, () => {
            console.log(`✅ Server running on port ${PORT}`);
            console.log(`📝 Environment: ${process.env.NODE_ENV || 'development'}`);
            console.log(`🔗 Local: http://localhost:${PORT}`);
            console.log(`WebSocket: ws://localhost:${PORT}`);
            console.log(`Rate limiting: Enabled`);
            console.log(`Session management: Active (${process.env.MAX_CONCURRENT_SESSIONS || 5} concurrent sessions max)`);
            console.log(`📊 Database status: Connected`);
        });

        // Start session cleanup job AFTER database is confirmed connected
        console.log('🧹 Starting session cleanup job...');
        sessionCleanupJob.start();
        console.log('✅ Session cleanup job started');

        server.on('error', (error) => {
            console.error('❌ Server error:', error);
        });
        
        if (process.env.AI_ENABLED === 'true') {
          const botInitialized = await botSessionService.initialize();
          if (botInitialized) {
            console.log('🤖 AI Bot initialized and ready');
          } else {
            console.log('⚠️ AI Bot initialization failed - run "npm run create-bot" first');
          }
        }
    } catch (err) {
        console.error('❌ Failed to start server:', err);
        process.exit(1);
    }
}

startServer();

// Graceful shutdown
process.on('SIGINT', async () => {
    console.log('\n🛑 Shutting down gracefully...');
    try {
        sessionCleanupJob.stop();
        
        if (server) {
            server.close(() => {
                console.log('✅ HTTP server closed');
            });
        }
        
        await db.close();
        console.log('👋 Goodbye!');
        process.exit(0);
    } catch (err) {
        console.error('❌ Error during shutdown:', err);
        process.exit(1);
    }
});

process.on('SIGTERM', async () => {
    console.log('\n🛑 Received SIGTERM, shutting down...');
    try {
        sessionCleanupJob.stop();
        
        if (server) {
            server.close();
        }
        
        await db.close();
        process.exit(0);
    } catch (err) {
        console.error('❌ Error during shutdown:', err);
        process.exit(1);
    }
});

process.on('uncaughtException', (err) => {
    console.error('❌ Uncaught Exception:', err);
    sessionCleanupJob.stop();
    process.exit(1);
});

process.on('unhandledRejection', (err) => {
    console.error('❌ Unhandled Rejection:', err);
    sessionCleanupJob.stop();
    process.exit(1);
});

/*const WebSocket = require('ws');
const readline = require('readline');
const http = require('http');
const db = require('./db');

const PORT = 8081;

const server = http.createServer((req, res) => {
    if (req.url === '/users') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        db.getOnlineUsers().then(users => {
            res.end(JSON.stringify(users));
        });
    } else {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.end('Websocket chat server is running');
    }
});

const wss = new WebSocket.Server({
    server,
    path: '/chat'
});

const clients = new Map();

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

async function startServer()
{
    await db.connect();
    server.listen(PORT, () => {
        console.log(`HTTP server running on http://localhost:${PORT}`);
        console.log(`Web socket running on ws://localhost:${PORT}/chat`);
        console.log(`Online users : http://localhost:${PORT}/users`);
    });

    console.log('\n=== SERVER TERMINAL CHAT !!!!!!!');
    console.log('Type your messages here to broadcast to all clients:\n');
}

wss.on('connection', (ws) => {
    const clientId = Date.now().toString() + Math.random().toString(36).slice(2,5);

    let clientName = null;

    console.log(`\nNew Client connecting .....(ID: ${clientId})`);

    ws.send(JSON.stringify({
        type: 'system',
        message: 'Please enter your name:'
    }));

    ws.on('message', async (data) => {
        try {

            const message = data.toString();
            if (!clientName) {
    
                const name = message.trim();
                const result = await db.registerUser(name, clientId);
                
                if ( result.success ) {
                    clientName = name;
                    clients.set(clientId, { ws, name: clientName });
                
                    await db.updateUserStatus(clientId, true);
                    const recentMessages = await db.getRecentMessages(20);
                
                    ws.send(JSON.stringify({
                        type: 'system',
                        message: `Welcome ${clientName}, Here is the recent chat history:`,
                        history: recentMessages.reverse()
                    }));
                
                    const joinMessage = await db.saveMessage('System', `${clientName} joined the chat` ,'join');
                    broadcastToAll(JSON.stringify({
                        type: 'join',
                        sender: 'System',
                        message: `${clientName} joined the chat`,
                        timestamp: joinMessage.timestampStr
                    }), clientId);
                
                    await broadcastUserList();
                } else {
                    ws.send(JSON.stringify({
                        type: 'error',
                        message: result.message + '.Please choose another name:'
                    }));
                }
                return;
            }

            if (message.trim()) {
                const savedMessage = await db.saveMessage(clientName, message);
                if (savedMessage) {
                    broadcastToAll(JSON.stringify({
                        type: 'chat',
                        sender: clientName,
                        message: message,
                        timestamp: savedMessage.timestampStr
                    }), clientId);
                
                    console.log(`\n[${savedMessage.timestampStr}] ${clientName}; ${message}`);
                }
            }
        } catch (error) {
            console.error('Error processing message: ', error);
            ws.send(JSON.stringify({
                type: 'error',
                message: 'Server error processing your message'
            }));
        }
    });

    ws.on('close', async () => {
        if (clientName) {
            console.log(`\n${clientName} disconnected`);

            await db.updateUserStatus(clientId, false);

            const leaveMessage = await db.saveMessage('System', `${clientName} left the chat`,'leave');

            broadcastToAll(JSON.stringify({
                type: 'leave',
                sender: 'System',
                message: `${clientName} left the chat`,
                timestamp: leaveMessage.timestampStr
            }));

            clients.delete(clientId);
            await broadcastUserList();
        }
    });

    ws.on('error', (error) => {
        console.error(`Websocket error for client ${clientId}:`, error);
    });
});


function broadcastToAll(message, excludeClientId = null)
{
    clients.forEach((client, id) => {
        if (id !== excludeClientId && client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(message);
        }
    });
}

async function broadcastUserList()
{
    const onlineUsers = await db.getOnlineUsers();
    const userListMessage = JSON.stringify({
        type: 'userlist',
        users: onlineUsers.map(u => u.name)
    });
    clients.forEach((client) => {
        if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.send(userListMessage);
        }
    });
}

rl.on('line', async (input) => {
    if (input.toLowerCase() === 'exit' || input.toLowerCase() === '/quit') {
        console.log('Shutting down server ....');
        await db.close();
        process.exit(0);
    }

    if (input.trim()) {
        const savedMessage = await db.saveMessage('Server', input);

        if (savedMessage) {
            broadcastToAll(JSON.stringify({
                type: 'chat',
                sender: 'Server',
                message: input,
                timestamp: savedMessage.timestampStr
            }));

            console.log(`[${savedMessage.timestampStr}] Server: ${input}`);
        }
    }
});

startServer().catch(console.error);
































const WebSocket = require('ws');
const readline = require('readline');
const http = require('http');

// Create HTTP server first
const server = http.createServer((req, res) => {
    res.writeHead(200, {'Content-Type': 'text/plain'});
    res.end('WebSocket server is running');
});

// Attach WebSocket to HTTP server
const wss = new WebSocket.Server({ 
    server,
    // Add path to avoid conflicts
    path: '/chat'
});

const PORT = 8081; // Try a different port

server.listen(PORT, () => {
    console.log(`HTTP server running on http://localhost:${PORT}`);
    console.log(`WebSocket server running on ws://localhost:${PORT}/chat`);
});

let clients = [];

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

wss.on('connection', (ws) => {
    const clientId = Date.now().toString().slice(-4);
    clients.push({ id: clientId, ws });
    console.log(`\nClient ${clientId} connected! Total clients: ${clients.length}`);
    
    ws.send('Connected to server! You can start chatting.');

    ws.on('message', (message) => {
        const timestamp = new Date().toLocaleTimeString();
        console.log(`\n[${timestamp}] Client ${clientId}: ${message}`);
        
        clients.forEach(client => {
            if (client.id !== clientId) {
                client.ws.send(`Client ${clientId}: ${message}`);
            }
        });
    });

    ws.on('close', () => {
        clients = clients.filter(client => client.id !== clientId);
        console.log(`\nClient ${clientId} disconnected. Total clients: ${clients.length}`);
    });
    
    ws.on('error', (error) => {
        console.error(`WebSocket error for client ${clientId}:`, error);
    });
});

console.log('\n=== SERVER TERMINAL CHAT ===');
console.log('Type your messages here to broadcast to all clients:\n');

rl.on('line', (input) => {
    if (input.toLowerCase() === 'exit') {
        console.log('Shutting down server...');
        process.exit(0);
    }
    
    if (input.trim()) {
        const timestamp = new Date().toLocaleTimeString();
        console.log(`[${timestamp}] Server: ${input}`);
        
        clients.forEach(client => {
            client.ws.send(`Server: ${input}`);
        });
    }
}); */