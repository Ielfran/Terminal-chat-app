import { Server } from 'socket.io';
import authService from '../modules/auth/auth.service.js';
import messageRepository from '../modules/message/message.repository.js';
import rateLimiter from '../middleware/rate-limiter.js';
class SocketServer
{
  constructor()
  {
    this.io = null;
    this.connectedUsers = new Map();
    this.activeRooms = new Map();
  }

  initialize(server)
  {
    this.rateLimiter = rateLimiter;
    this.io = new Server(server, {
      cors: {
        origin: '*',
        methods: ['GET', 'POST']
      }
    });
    
    this.io.use(async (socket, next) => {
      try {
        const token = socket.handshake.auth.token;
        if (!token) {
          console.log('❌ WebSocket: No token provided');
          return next(new Error('Authentication required'));
        }

        console.log('🔑 WebSocket: Verifying token...');
        console.log('Token prefix:', token.substring(0, 20) + '...');

        // Try to decode without verification to see what's in it
        try {
          const base64Url = token.split('.')[1];
          const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
          const payload = JSON.parse(atob(base64));
          console.log('Token payload:', payload);
        } catch (e) {
          console.log('Could not decode token payload');
        }

        const user = await authService.verifyToken(token);

        socket.userId = user.id || user.userId;
        socket.username = user.username;

        console.log(`✅ WebSocket authenticated for user: ${socket.username}`);
        next();
      } catch (err) {
        console.error('❌ WebSocket auth error:', err.message);
        next(new Error('Invalid token'));
      }
    });

    this.io.on('connection', (socket) => {
      this.handleConnection(socket);
    });
    console.log('WebSocket server initialized');
    return this.io;
  }

  async checkRateLimit(socket, event, limitKey)
  {
    const allowed = await this.rateLimiter.checkSocketLimiter(socket, event, limitKey);
    if (!allowed) {
      console.log(`Rate limit exceeded: ${socket.username} - ${event}`);
    }
    return allowed;
  }

  handleConnection(socket)
  {
    console.log(`User connected: ${socket.username} (${socket.userId})`);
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

    socket.on('join-chat', async ({ chatId, chatType }) => {

      if (!await this.checkRateLimit(socket, 'join-chat', 'socket_joins')) {
        return;
      }

      try {
        const roomName = `${chatType}:${chatId}`;

        // Leave old rooms
        Array.from(socket.rooms).forEach(room => {
          if (room !== socket.id) socket.leave(room);
        });

        socket.join(roomName);

        if (!this.activeRooms.has(roomName)) {
          this.activeRooms.set(roomName, new Set());
        }
        this.activeRooms.get(roomName).add(socket.userId);

        const messages =
          chatType === 'room'
            ? await messageRepository.getRoomMessages(chatId, 50)
            : await messageRepository.getChatMessages(chatId, chatType, 50);

        socket.emit('message-history', { chatId, chatType, messages });

        socket.to(roomName).emit('user-joined', {
          userId: socket.userId,
          username: socket.username
        });

        socket.emit('joined-chat', {
          chatId,
          chatType,
          message: `You joined ${chatType} chat: ${chatId}`
        });

      } catch (err) {
        socket.emit('error', { message: 'Failed to join chat: ' + err.message });
      }
    });


    socket.on('join-room', async (roomId) => {

      if (!await this.checkRateLimit(socket, 'join-room', 'socket_joins')) {
        return;
      }

      try{
        socket.join(roomId);
        console.log(`${socket.username} joined room: ${roomId}`);

        const roomName = `room:${roomId}`;
        if (!this.activeRooms.has(roomName)) {
          this.activeRooms.set(roomName, new Set());
        }

        const messageHistory = await messageRepository.getRoomMessages(roomId, 50);

        socket.emit('message-history', {
          chatId: roomId,
          chatType: 'room',
          messages: messageHistory
        });

        socket.to(roomId).emit('user-joined', {
          userId: socket.userId,
          username: socket.username,
          roomId
        });
      } catch (err) {
        socket.emit('error', { message: 'Failed to join room:' + err.message });
      }
    });

    socket.on('send-message', async ({ chatId, chatType, content }) => {

      if (!await this.checkRateLimit(socket, 'send-message', 'socket_messages')) {
        return;
      }

      try {
        const roomName = `${chatType}:${chatId}`;

        if (!this.activeRooms.has(roomName) ||
            !this.activeRooms.get(roomName).has(socket.userId)) {
          return socket.emit('error', {
            message: 'You are not part of this chat'
          });
        }

        const savedMessage = await messageRepository.createMessage({
          content,
          senderId: socket.userId,
          senderName: socket.username,
          chatId,
          chatType
        });

        this.io.to(roomName).emit('new-message', {
          from: socket.userId,
          fromUsername: socket.username,
          content: savedMessage.content,
          chatType,
          chatId,
          createdAt: savedMessage.createdAt
        });

      } catch (err) {
        socket.emit('error', {
          message: 'Failed to send message: ' + err.message
        });
      }
    });


    socket.on('private-message', async (data) => {

      if (!await this.checkRateLimit(socket, 'private-message', 'socket_messages')) {
        return;
      }

      try{
        // FIXED: destructure 'content' instead of 'message'
        const { to, content } = data;
        const recipient = this.connectedUsers.get(to);

        const messageData = {
          content,
          senderId: socket.userId,
          senderName: socket.username,
          chatId: to,
          chatType: 'private',
          recipientId: to
        };
        
        await messageRepository.createMessage(messageData);

        if (recipient) {
          this.io.to(recipient.socketId).emit('private-message', {
            from: socket.userId,
            fromUsername: socket.username,
            content, // FIXED: emit as 'content' instead of 'message'
            timestamp: new Date()
          });
        } else {
          socket.emit('error', { message: 'User is offline' });
        }
      } catch (err) {
        socket.emit('error', { message: 'Failed to send private message:' + err.message });
      }
    });

    socket.on('room-message', async (data) => {

      if (!await this.checkRateLimit(socket, 'room-message', 'socket_messages')) {
        return;
      }

      try{
        // FIXED: destructure 'content' instead of 'message'
        const { roomId, content } = data;

        if (!socket.rooms.has(roomId)) {
          // Auto-join the room if not already joined
          socket.join(roomId);
          console.log(`${socket.username} auto-joined room: ${roomId}`);
        }

        await messageRepository.createMessage({
          content, // FIXED: was 'content: message'
          senderId: socket.userId,
          senderName: socket.username,
          roomId,
          chatType: 'room',
          chatId: roomId
        });

        this.io.to(roomId).emit('room-message', {
          from: socket.userId,
          fromUsername: socket.username,
          content, // FIXED: emit as 'content' instead of 'message'
          roomId,
          timestamp: new Date()
        });
      } catch (err) {
        socket.emit('error', {message: 'Failed to send room message:' + err.message });
      }
    });

    socket.on('get-rate-limit-status', async () => {
      const status = await this.rateLimiter.getUserStatus(
        socket.userId,
        socket.handshake.address
      );
      socket.emit('rate-limit-status', status);
    });

    // Add handler for get-chat-users
    socket.on('get-chat-users',async (data) => {

      if (!await this.checkRateLimit(socket, 'get-chat-users', 'socket_events')) {
        return;
      }

      try {
        const { chatId, chatType } = data;
        const roomName = `${chatType}:${chatId}`;
        
        const usersInChat = this.activeRooms.get(roomName) || new Set();
        const userList = Array.from(usersInChat).map(userId => ({
          id: userId,
          username: this.connectedUsers.get(userId)?.username
        })).filter(u => u.username);

        socket.emit('chat-users', userList);
      } catch (err) {
        socket.emit('error', { message: 'Failed to get chat users: ' + err.message });
      }
    });

    socket.on('get-room-users', async (data) => {
      try {
        const { chatId, chatType, limit = 50 } = data;

        let messages;

        if (chatType === 'room') {
          messages = await messageRepository.getRoomMessages(chatId, limit);
        } else {
          messages = await messageRepository.getChatMessages(chatId, chatType, limit);
        }
      } catch (err) {
        socket.emit('error', { message: 'Failed to get room users: ' + err.message });
      }
    });


    socket.on('typing', (data) => {

      if (!this.checkRateLimit(socket, 'typing', 'socket_events')) {
        return;
      }

      try {
        const { roomId, chatId, chatType, isTyping } = data;
        if (roomId) {
          socket.to(roomId).emit('user-typing', {
            userId: socket.userId,
            username: socket.username,
            isTyping
          });
        } else if (chatId && chatType) {
          const roomName = `${chatType}:${chatId}`;
          socket.to(roomName).emit('user-typing', {
            userId: socket.userId,
            username: socket.username,
            isTyping,
            chatId,
            chatType
          });
        }
      } catch (err) {
        socket.emit('error', { message: 'Failed to send typing status:' + err.message });
      }
    });

    socket.on('exit-chat',(data) => {
      try {
        const { chatId, chatType } = data;
        const roomName = `${chatType}:${chatId}`;

        socket.leave(roomName);

        if (this.activeRooms.has(roomName)) {
          this.activeRooms.get(roomName).delete(socket.userId);

          if (this.activeRooms.get(roomName).size === 0) {
            this.activeRooms.delete(roomName);
          }

          socket.to(roomName).emit('user-left', {
            userId: socket.userId,
            username: socket.username,
            roomName,
            chatId,
            chatType
          });
        }

        console.log(`${socket.username} left ${chatType} chat:${chatId}`);
      } catch (err) {
        socket.emit('error', { message: 'Failed to exit chat: ' + err.message });
      }
    });

    socket.on('leave-room', (roomId) => {
      try {
        socket.leave(roomId);
        
        const roomName = `room:${roomId}`;
        if (this.activeRooms.has(roomName)) {
          this.activeRooms.get(roomName).delete(socket.userId);
          
          if (this.activeRooms.get(roomName).size === 0) {
            this.activeRooms.delete(roomName);
          }
        }
        
        socket.to(roomId).emit('user-left', {
          userId: socket.userId,
          username: socket.username,
          roomId
        });
        
        console.log(`${socket.username} left room: ${roomId}`);
      } catch (err) {
        socket.emit('error', { message: 'Failed to leave room: ' + err.message });
      }
    });

    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.username}`);

      this.activeRooms.forEach((users, roomName) => {
        if (users.has(socket.userId)) {
          users.delete(socket.userId);

          if (users.size === 0) {
            this.activeRooms.delete(roomName);
          }

          this.io.to(roomName).emit('user-left', {
            userId: socket.userId,
            username: socket.username
          });
        }
      });

      this.connectedUsers.delete(socket.userId);
      this.broadcastOnlineUsers();
    });
  }

  async sendRateLimitStatus(socket)
  {
    const status = await this.rateLimiter.getUserStatus(
      socket.userId,
      socket.handshake.address
    );

    socket.emit('rate-limit-info', {
      limits: {
        messages: '60 per minute',
        joins: '10 per minute',
        events: '120 per minute'
      },
      current: status,
      message: 'Rate limiting is active. Use /limits to check your status.'
    });
  }

  getOnlineUsers()
  {
    return Array.from(this.connectedUsers.entries()).map(([id, data]) => ({
      id,
      username: data.username
    }));
  }

  broadcastOnlineUsers()
  {
    const users = this.getOnlineUsers();
    this.io.emit('online-users', users);
  }
}

export default new SocketServer();