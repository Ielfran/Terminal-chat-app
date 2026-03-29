// src/config/socket.js
import { Server } from 'socket.io';
import authService       from '../modules/auth/auth.service.js';
import messageRepository from '../modules/message/message.repository.js';
import rateLimiter       from '../middleware/rate-limiter.js';
import { registerCallEvents } from '../modules/calls/call.signaling.js';
import aiMessageHandler from '../modules/ai/ai.message.handler.js';   // ← only once
import botSessionService from '../services/bot-session.service.js';
import aiService from '../services/ai.service.js';

class SocketServer {
  constructor() {
    this.io             = null;
    this.connectedUsers = new Map();
    this.activeRooms    = new Map();
  }

  // ── Initialization ──────────────────────────────────────────────────────────

  initialize(server) {
    this.rateLimiter = rateLimiter;

    this.io = new Server(server, {
      cors: { origin: '*', methods: ['GET', 'POST'] }
    });

    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth.token;
        if (!token) {
          console.log('❌ WebSocket: No token provided');
          return next(new Error('Authentication required'));
        }

        console.log('🔑 WebSocket: Verifying token...');
        const user = await authService.verifyToken(token);

        socket.userId    = (user.id || user.userId).toString();
        socket.username  = user.username;
        socket.sessionId = user.sessionId;

        console.log(`✅ WebSocket authenticated for user: ${socket.username}`);
        next();
      } catch (err) {
        console.error('❌ WebSocket auth error:', err.message);
        next(new Error('Invalid token'));
      }
    });

    this.io.on('connection', (socket) => this.handleConnection(socket));

    console.log('WebSocket server initialized');
    return this.io;
  }

  // ── Rate limiting helper ────────────────────────────────────────────────────

  async checkRateLimit(socket, event, limitKey) {
    const allowed = await this.rateLimiter.checkSocketLimiter(socket, event, limitKey);
    if (!allowed) console.log(`Rate limit exceeded: ${socket.username} - ${event}`);
    return allowed;
  }

  // ── Connection handler ──────────────────────────────────────────────────────

  handleConnection(socket) {
    console.log(`User connected: ${socket.username} (${socket.userId})`);

    socket.join(`user:${socket.userId}`);
    socket.join(`session:${socket.sessionId}`);

    this.connectedUsers.set(socket.userId, {
      socketId: socket.id,
      username: socket.username,
      joinedAt: new Date(),
      ip:       socket.handshake.address
    });

    socket.emit('online-users', this.getOnlineUsers());
    this.sendRateLimitStatus(socket);
    this.broadcastOnlineUsers();

    // ── WebRTC call signaling ─────────────────────────────────────────────────
    registerCallEvents(socket, this.io);

    // ── join-chat ─────────────────────────────────────────────────────────────

    socket.on('join-chat', async ({ chatId, chatType }) => {
      if (!await this.checkRateLimit(socket, 'join-chat', 'socket_joins')) return;

      try {
        const roomName = `${chatType}:${chatId}`;

        // Leave chat rooms but keep user:, session:, call: rooms intact
        Array.from(socket.rooms).forEach(room => {
          if (room === socket.id)          return;
          if (room.startsWith('user:'))    return;
          if (room.startsWith('session:')) return;
          if (room.startsWith('call:'))    return;
          socket.leave(room);
        });

        socket.join(roomName);

        if (!this.activeRooms.has(roomName)) this.activeRooms.set(roomName, new Set());
        this.activeRooms.get(roomName).add(socket.userId);

        const messages = chatType === 'room'
          ? await messageRepository.getRoomMessages(chatId, 50)
          : await messageRepository.getChatMessages(chatId, chatType, 50);

        socket.emit('message-history', { chatId, chatType, messages });

        socket.to(roomName).emit('user-joined', {
          userId:   socket.userId,
          username: socket.username
        });

        socket.emit('joined-chat', {
          chatId,
          chatType,
          message: `You joined ${chatType} chat: ${chatId}`
        });

        const usersInRoom = this.activeRooms.get(roomName) || new Set();
        const userList = Array.from(usersInRoom)
          .map(uid => ({
            id:       uid,
            username: this.connectedUsers.get(uid)?.username
          }))
          .filter(u => u.username);
        socket.emit('chat-users', userList);
        
          if (chatType === 'personal') {
    const botUser = botSessionService.getBotUser();
    if (botUser) {
      const userIds = chatId.split('_');
      const otherUserId = userIds.find(id => id !== socket.userId);
      if (otherUserId === botUser._id.toString()) {
        // This is a chat with the bot – add the bot to the room's active set
        if (!this.activeRooms.has(roomName)) {
          this.activeRooms.set(roomName, new Set());
        }
        this.activeRooms.get(roomName).add(botUser._id.toString());
        
        // Notify the user that the bot is present
        socket.emit('chat-users', [{
          id: botUser._id.toString(),
          username: botUser.username
        }]);
        
        console.log(`🤖 Bot automatically joined room ${roomName}`);
      }
    }
  }
      } catch (err) {
        socket.emit('error', { message: 'Failed to join chat: ' + err.message });
      }
    });

    // ── join-room ─────────────────────────────────────────────────────────────

    socket.on('join-room', async (roomId) => {
      if (!await this.checkRateLimit(socket, 'join-room', 'socket_joins')) return;

      try {
        socket.join(roomId);
        console.log(`${socket.username} joined room: ${roomId}`);

        const roomName = `room:${roomId}`;
        if (!this.activeRooms.has(roomName)) this.activeRooms.set(roomName, new Set());

        const messageHistory = await messageRepository.getRoomMessages(roomId, 50);

        socket.emit('message-history', {
          chatId:   roomId,
          chatType: 'room',
          messages: messageHistory
        });

        socket.to(roomId).emit('user-joined', {
          userId:   socket.userId,
          username: socket.username,
          roomId
        });
      } catch (err) {
        socket.emit('error', { message: 'Failed to join room: ' + err.message });
      }
    });

    // ── send-message (personal / group) ──────────────────────────────────────

    socket.on('send-message', async ({ chatId, chatType, content, selfContent, isEncrypted }) => {
      if (!await this.checkRateLimit(socket, 'send-message', 'socket_messages')) return;

      try {
        const roomName = `${chatType}:${chatId}`;

        if (!this.activeRooms.has(roomName) || !this.activeRooms.get(roomName).has(socket.userId)) {
          return socket.emit('error', { message: 'You are not part of this chat' });
        }

        let savedMessage;

        if (isEncrypted && chatType === 'personal' && content && content.startsWith('{')) {
          console.log(`🔒 Storing encrypted message in ${chatType} chat: ${chatId}`);

          savedMessage = await messageRepository.createEncryptedMessage({
            content:                   null,
            encryptedContent:          content,
            encryptedContentForSender: selfContent,
            senderId:    socket.userId,
            senderName:  socket.username,
            chatId,
            chatType,
            isEncrypted: true
          });

          const myId        = socket.userId.toString();
          const userIds     = chatId.split('_');
          const recipientId = userIds.find(id => id !== myId);
          if (recipientId) {
            socket.to(`user:${recipientId}`).emit('new-message', {
              from:         socket.userId,
              fromUsername: socket.username,
              content:      savedMessage.encryptedContent,
              isEncrypted:  true,
              chatType,
              chatId,
              createdAt:    savedMessage.createdAt
            });
          }

          socket.emit('message-sent', {
            chatId,
            chatType,
            senderName: socket.username,
            createdAt:  savedMessage.createdAt,
            status:     'delivered'
          });

        } else {
          savedMessage = await messageRepository.createMessage({
            content,
            senderId:   socket.userId,
            senderName: socket.username,
            chatId,
            chatType
          });

          this.io.to(roomName).emit('new-message', {
            from:         socket.userId,
            fromUsername: socket.username,
            content:      savedMessage.content,
            isEncrypted:  false,
            chatType,
            chatId,
            createdAt:    savedMessage.createdAt
          });
        }

        // ── AI message handling ──────────────────────────────────────────────
        // After saving the message, check if it's intended for the AI bot
        const isAIMessage = await aiMessageHandler.handleMessage(socket, {
          chatId, chatType, content, selfContent, isEncrypted
        });

      } catch (err) {
        console.error('Failed to send message:', err);
        socket.emit('error', { message: 'Failed to send message: ' + err.message });
      }
    });

    // ── private-message ───────────────────────────────────────────────────────

    socket.on('private-message', async (data) => {
      if (!await this.checkRateLimit(socket, 'private-message', 'socket_messages')) return;

      try {
        const { to, content, isEncrypted } = data;
        const recipient = this.connectedUsers.get(to);

        const messageData = {
          senderId:    socket.userId,
          senderName:  socket.username,
          chatId:      to,
          chatType:    'private',
          recipientId: to
        };

        let savedMessage;

        if (isEncrypted && content && content.startsWith('{')) {
          savedMessage = await messageRepository.createEncryptedMessage({
            ...messageData,
            content:          null,
            encryptedContent: content,
            isEncrypted:      true
          });
        } else {
          savedMessage = await messageRepository.createMessage({ ...messageData, content });
        }

        if (recipient) {
          this.io.to(recipient.socketId).emit('private-message', {
            from:         socket.userId,
            fromUsername: socket.username,
            content:      savedMessage.content || savedMessage.encryptedContent,
            isEncrypted:  isEncrypted || false,
            timestamp:    new Date()
          });
        } else {
          socket.emit('error', { message: 'User is offline' });
        }
      } catch (err) {
        console.error('Failed to send private message:', err);
        socket.emit('error', { message: 'Failed to send private message: ' + err.message });
      }
    });

    // ── room-message ──────────────────────────────────────────────────────────

    socket.on('room-message', async (data) => {
      if (!await this.checkRateLimit(socket, 'room-message', 'socket_messages')) return;

      try {
        const { roomId, content } = data;

        if (!socket.rooms.has(roomId)) {
          socket.join(roomId);
          console.log(`${socket.username} auto-joined room: ${roomId}`);
        }

        const savedMessage = await messageRepository.createMessage({
          content,
          senderId:    socket.userId,
          senderName:  socket.username,
          roomId,
          chatType:    'room',
          chatId:      roomId,
          isEncrypted: false
        });

        this.io.to(roomId).emit('room-message', {
          from:         socket.userId,
          fromUsername: socket.username,
          content:      savedMessage.content,
          isEncrypted:  false,
          roomId,
          timestamp:    new Date()
        });
      } catch (err) {
        console.error('Failed to send room message:', err);
        socket.emit('error', { message: 'Failed to send room message: ' + err.message });
      }
    });

    // ── Rate limit status ─────────────────────────────────────────────────────

    socket.on('get-rate-limit-status', async () => {
      const status = await this.rateLimiter.getUserStatus(
        socket.userId,
        socket.handshake.address
      );
      socket.emit('rate-limit-status', status);
    });

    // ── Chat users ────────────────────────────────────────────────────────────

    socket.on('get-chat-users', async (data) => {
      if (!await this.checkRateLimit(socket, 'get-chat-users', 'socket_events')) return;

      try {
        const { chatId, chatType } = data;
        const roomName    = `${chatType}:${chatId}`;
        const usersInChat = this.activeRooms.get(roomName) || new Set();

        const userList = Array.from(usersInChat)
          .map(userId => ({
            id:       userId,
            username: this.connectedUsers.get(userId)?.username
          }))
          .filter(u => u.username);

        socket.emit('chat-users', userList);
      } catch (err) {
        socket.emit('error', { message: 'Failed to get chat users: ' + err.message });
      }
    });

    // ── Message history ───────────────────────────────────────────────────────

    socket.on('get-room-users', async (data) => {
      try {
        const { chatId, chatType, limit = 50 } = data;
        const messages = chatType === 'room'
          ? await messageRepository.getRoomMessages(chatId, limit)
          : await messageRepository.getChatMessages(chatId, chatType, limit);
        socket.emit('message-history', { chatId, chatType, messages });
      } catch (err) {
        socket.emit('error', { message: 'Failed to get messages: ' + err.message });
      }
    });

    // ── Typing indicator ──────────────────────────────────────────────────────

    socket.on('typing', (data) => {
      this.checkRateLimit(socket, 'typing', 'socket_events').then(allowed => {
        if (!allowed) return;
        try {
          const { roomId, chatId, chatType, isTyping } = data;
          if (roomId) {
            socket.to(roomId).emit('user-typing', {
              userId:   socket.userId,
              username: socket.username,
              isTyping
            });
          } else if (chatId && chatType) {
            socket.to(`${chatType}:${chatId}`).emit('user-typing', {
              userId:   socket.userId,
              username: socket.username,
              isTyping,
              chatId,
              chatType
            });
          }
        } catch (err) {
          socket.emit('error', { message: 'Failed to send typing status: ' + err.message });
        }
      });
    });

    // ── Exit chat ─────────────────────────────────────────────────────────────

    socket.on('exit-chat', (data) => {
      try {
        const { chatId, chatType } = data;
        const roomName = `${chatType}:${chatId}`;

        socket.leave(roomName);

        if (this.activeRooms.has(roomName)) {
          this.activeRooms.get(roomName).delete(socket.userId);
          if (this.activeRooms.get(roomName).size === 0) this.activeRooms.delete(roomName);

          socket.to(roomName).emit('user-left', {
            userId:   socket.userId,
            username: socket.username,
            roomName,
            chatId,
            chatType
          });
        }

        console.log(`${socket.username} left ${chatType} chat: ${chatId}`);
      } catch (err) {
        socket.emit('error', { message: 'Failed to exit chat: ' + err.message });
      }
    });

    // ── Leave room ────────────────────────────────────────────────────────────

    socket.on('leave-room', (roomId) => {
      try {
        socket.leave(roomId);

        const roomName = `room:${roomId}`;
        if (this.activeRooms.has(roomName)) {
          this.activeRooms.get(roomName).delete(socket.userId);
          if (this.activeRooms.get(roomName).size === 0) this.activeRooms.delete(roomName);
        }

        socket.to(roomId).emit('user-left', {
          userId:   socket.userId,
          username: socket.username,
          roomId
        });

        console.log(`${socket.username} left room: ${roomId}`);
      } catch (err) {
        socket.emit('error', { message: 'Failed to leave room: ' + err.message });
      }
    });

    // ── AI specific events ────────────────────────────────────────────────────

    socket.on('ai:reset', async (data) => {
      try {
        const { chatId } = data;
        const result = await aiMessageHandler.resetConversation(chatId, socket.userId);
        socket.emit('ai:reset-confirm', result);
      } catch (error) {
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('ai:stats', async (data) => {
      try {
        const { chatId } = data;
        const stats = await aiMessageHandler.getConversationStats(chatId, socket.userId);
        socket.emit('ai:stats', stats || { message: 'No active conversation' });
      } catch (error) {
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('ai:stream-request', async (data) => {
      try {
        const { chatId, message, streamId } = data;

        if (!aiService.isAvailable()) {
          socket.emit('ai:stream-error', { streamId, error: 'AI service unavailable' });
          return;
        }

        const settings = await aiService.getUserSettings(socket.userId);

        if (!settings.enabled) {
          socket.emit('ai:stream-error', { streamId, error: 'AI features disabled' });
          return;
        }

        await aiService.generateStreamingResponse(
          chatId,
          socket.userId,
          message,
          socket.username,
          socket,
          streamId
        );
      } catch (error) {
        socket.emit('ai:stream-error', { streamId, error: error.message });
      }
    });

    socket.on('ai:stream-cancel', (data) => {
      const { streamId } = data;
      aiService.cancelStream(streamId);
      socket.emit('ai:stream-cancelled', { streamId });
    });

    socket.on('ai:stream-error', (data) => {
      if (data.streamId === currentStreamId) {
        console.log(`\n❌ AI error: ${data.error}`);
        currentStreamId = null;
        if (inChat) rl.prompt();
      }
    });

    socket.on('ai:history', async (data) => {
      try {
        const { chatId, limit = 20 } = data;
        const history = await aiMessageHandler.getConversationHistory(chatId, socket.userId, limit);
        socket.emit('ai:history', { success: true, data: history });
      } catch (error) {
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('ai:get-settings', async () => {
      try {
        const settings = await aiMessageHandler.getSettings(socket.userId);
        socket.emit('ai:settings', { success: true, data: settings });
      } catch (error) {
        socket.emit('error', { message: error.message });
      }
    });

    socket.on('ai:update-settings', async (data) => {
      try {
        const result = await aiMessageHandler.updateSettings(socket.userId, data);
        socket.emit('ai:settings-updated', { success: result });
      } catch (error) {
        socket.emit('error', { message: error.message });
      }
    });

    // ── Disconnect ────────────────────────────────────────────────────────────

    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.username}`);

      this.activeRooms.forEach((users, roomName) => {
        if (users.has(socket.userId)) {
          users.delete(socket.userId);
          if (users.size === 0) this.activeRooms.delete(roomName);

          this.io.to(roomName).emit('user-left', {
            userId:   socket.userId,
            username: socket.username
          });
        }
      });

      this.connectedUsers.delete(socket.userId);
      this.broadcastOnlineUsers();
    });

    // ── File sharing ──────────────────────────────────────────────────────────

    socket.on('share-file', async (data) => {
      try {
        const { chatId, chatType, fileId, shareCode, fileName, fileSize } = data;

        this.io.to(`${chatType}:${chatId}`).emit('file-shared', {
          from:         socket.userId,
          fromUsername: socket.username,
          fileId,
          shareCode,
          fileName,
          fileSize,
          chatId,
          chatType,
          timestamp: new Date()
        });
      } catch (err) {
        socket.emit('error', { message: 'Failed to share file: ' + err.message });
      }
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  async sendRateLimitStatus(socket) {
    const status = await this.rateLimiter.getUserStatus(
      socket.userId,
      socket.handshake.address
    );
    socket.emit('rate-limit-info', {
      limits: {
        messages: '60 per minute',
        joins:    '10 per minute',
        events:   '120 per minute'
      },
      current: status,
      message: 'Rate limiting is active. Use /limits to check your status.'
    });
  }

  getOnlineUsers() {
    return Array.from(this.connectedUsers.entries()).map(([id, data]) => ({
      id,
      username: data.username
    }));
  }

  broadcastOnlineUsers() {
    this.io.emit('online-users', this.getOnlineUsers());
  }
}

export default new SocketServer();