import { Server } from 'socket.io';
import authService from '../modules/auth/auth.service.js';
import messageRepository from '../modules/message/message.repository.js';
import rateLimiter from '../middleware/rate-limiter.js';

class SocketServer {
  constructor() {
    this.io = null;
    this.connectedUsers = new Map();
    this.activeRooms    = new Map();
  }

  // ── Initialization ──────────────────────────────────────────────────────────

  initialize(server) {
    this.rateLimiter = rateLimiter;

    this.io = new Server(server, {
      cors: { origin: '*', methods: ['GET', 'POST'] }
    });

    // Authentication middleware
    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth.token;
        if (!token) {
          console.log('❌ WebSocket: No token provided');
          return next(new Error('Authentication required'));
        }

        console.log('🔑 WebSocket: Verifying token...');
        console.log('Token prefix:', token.substring(0, 20) + '...');

        try {
          const base64Url = token.split('.')[1];
          const base64    = base64Url.replace(/-/g, '+').replace(/_/g, '/');
          const payload   = JSON.parse(atob(base64));
          console.log('Token payload:', payload);
        } catch (e) {
          console.log('Could not decode token payload');
        }

        const user = await authService.verifyToken(token);

        socket.userId    = user.id || user.userId;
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

    // Join user and session rooms so security alerts can reach this socket
    socket.join(`user:${socket.userId}`);
    socket.join(`session:${socket.sessionId}`);

    this.connectedUsers.set(socket.userId, {
      socketId: socket.id,
      username: socket.username,
      joinedAt: new Date(),
      ip: socket.handshake.address
    });

    socket.emit('online-users', this.getOnlineUsers());
    this.sendRateLimitStatus(socket);
    this.broadcastOnlineUsers();

    // ── join-chat ─────────────────────────────────────────────────────────────

    socket.on('join-chat', async ({ chatId, chatType }) => {
      if (!await this.checkRateLimit(socket, 'join-chat', 'socket_joins')) return;

      try {
        const roomName = `${chatType}:${chatId}`;

        // Leave all rooms except the socket's own room
        Array.from(socket.rooms).forEach(room => {
          if (room !== socket.id) socket.leave(room);
        });

        socket.join(roomName);
        // Re-join user/session rooms so security alerts still reach this socket
        socket.join(`user:${socket.userId}`);
        socket.join(`session:${socket.sessionId}`);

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

        // Proactively tell the joining socket who else is already in the room.
        // This is more reliable than the client sending a separate get-chat-users
        // request (which races against the async join-chat processing and often
        // returns an empty list before activeRooms is updated).
        const usersInRoom = this.activeRooms.get(roomName) || new Set();
        const userList = Array.from(usersInRoom)
          .map(uid => ({
            id:       uid,
            username: this.connectedUsers.get(uid)?.username
          }))
          .filter(u => u.username);
        socket.emit('chat-users', userList);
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
    //
    // For encrypted personal messages the client sends TWO bundles:
    //
    //   content     — encrypted with the RECIPIENT's public key
    //                 (only the recipient can decrypt this)
    //
    //   selfContent — encrypted with the SENDER's own public key
    //                 (the sender decrypts this when viewing history)
    //
    // Both are stored in the message document so history is readable by
    // both parties without any server-side decryption.

    socket.on('send-message', async ({ chatId, chatType, content, selfContent, isEncrypted }) => {
      if (!await this.checkRateLimit(socket, 'send-message', 'socket_messages')) return;

      try {
        const roomName = `${chatType}:${chatId}`;

        if (!this.activeRooms.has(roomName) || !this.activeRooms.get(roomName).has(socket.userId)) {
          return socket.emit('error', { message: 'You are not part of this chat' });
        }

        let savedMessage;

        if (isEncrypted && chatType === 'personal' && content && content.startsWith('{')) {
          // ── Encrypted personal message ──────────────────────────────────
          console.log(`🔒 Storing encrypted message in ${chatType} chat: ${chatId}`);

          savedMessage = await messageRepository.createEncryptedMessage({
            content:                   null,          // plaintext never stored
            encryptedContent:          content,       // recipient's copy
            encryptedContentForSender: selfContent,   // sender's own copy for history
            senderId:   socket.userId,
            senderName: socket.username,
            chatId,
            chatType,
            isEncrypted: true
          });

          // For personal chats, deliver exclusively via user:<recipientId>.
          // Every socket joins user:<userId> on connect and never leaves it,
          // so this reaches the recipient whether they are in the chat room
          // or browsing the menu — with no duplicates.
          // (Sending to both the room AND the user room caused each message
          //  to appear twice when the recipient was inside the chat.)
          // Parse the sorted-pair chatId to find the recipient's userId.
          // socket.userId may be a MongoDB ObjectId object, not a plain string,
          // so convert it before comparing — otherwise !== always returns true
          // and .find() returns the first element regardless of value.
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

          // Delivery confirmation to the sender.
          // The sender already displayed their message locally in plaintext,
          // so we only need to confirm the message was saved.
          socket.emit('message-sent', {
            chatId,
            chatType,
            senderName: socket.username,
            createdAt:  savedMessage.createdAt,
            status:     'delivered'
          });

        } else {
          // ── Plain text message ──────────────────────────────────────────
          savedMessage = await messageRepository.createMessage({
            content,
            senderId:   socket.userId,
            senderName: socket.username,
            chatId,
            chatType
          });

          // Broadcast to everyone in the room including the sender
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
          senderId:   socket.userId,
          senderName: socket.username,
          roomId,
          chatType:   'room',
          chatId:     roomId,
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

    // ── Message history (also used by get-room-users) ─────────────────────────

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
      // Not awaited — typing is fire-and-forget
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

    // In socket.js - add file share event handler
    socket.on('share-file', async (data) => {
      try {
        const { chatId, chatType, fileId, shareCode, fileName, fileSize } = data;
        
        // Broadcast file share notification to room
        this.io.to(`${chatType}:${chatId}`).emit('file-shared', {
          from: socket.userId,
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