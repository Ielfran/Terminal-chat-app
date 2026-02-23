import { Server } from 'socket.io';
import authService from '../modules/auth/auth.service.js';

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
            return next(new Error('Authentication required'));
        }
        const user = await authService.verifyToken(token);
        socket.userId = user.id;
        socket.username = user.username;
        next();
      } catch (err) {
        next(new Error('Invalid token'));
      }
    });

    this.io.on('connection', (socket) => {
      this.handleConnection(socket);
    });
    console.log('WebSocket server initialized');
    return this.io;
  }


  handleConnection(socket)
  {
    console.log(`User connected: ${socket.username} (${socket.userId})`);

    this.connectedUsers.set(socket.userId, {
      socketId: socket.id,
      username: socket.username,
      joinedAt: new Date()
    });

    socket.emit('online-users', this.getOnlineUsers());

    this.broadcastOnlineUsers();

    socket.on('join-chat', (data) => {
      try{
        const { chatId, chatType } = data;

        const rooms = Array.from(socket.rooms);
        rooms.forEach(room => {
          if (room !== socket.id) {
            socket.leave(room);
          }
        });

        const roomName = `${chatType}:${chatId}`;
        socket.join(roomName);

        if (!this.activeRooms.has(roomName)) {
          this.activeRooms.set(roomName, new Set());
        }    

        this.activeRooms.get(roomName).add(socket.userId);

        socket.to(roomName).emit('user-joined', {
          userId: socket.userId,
          username: socket.username,
          chatId,
          chatType
        });

        socket.emit('joined-chat', {
          chatId,
          chatType,
          message: `You joined ${chatType} chat: ${chatId}`
        });

        console.log(`${socket.username} joined ${chatType} chat: ${chatId}`);
      } catch (err) {
        socket.emit('error', { message: 'Failed to join chat:' + err.message });
      }
    });

    socket.on('join-room', (roomId) => {
      try{
        socket.join(roomId);
        console.log(`${socket.username} joined room: ${roomId}`);

        const roomName = `room:${roomId}`;
        if (!this.activeRooms.has(roomName)) {
          this.activeRooms.set(roomName, new Set());
        }

        socket.to(roomId).emit('user-joined', {
          userId: socket.userId,
          username: socket.username,
          roomId
        });
      } catch (err) {
        socket.emit('error', { message: 'Failed to join room:' + err.message });
      }
    });

    //send message handler - FIXED: Emit 'new-message' instead of 'room-message'
    socket.on('send-message', (data) => {
      try {
        const { chatId, chatType , message } = data;
        const roomName = `${chatType}:${chatId}`;

        if (!this.activeRooms.has(roomName) || !this.activeRooms.get(roomName).has(socket.userId)) {  
          socket.emit('error', { message: 'You are not part of this chat or chat room does not exist' });
          return;
        }

        const messageData = {
          id: Date.now().toString(),
          from: socket.userId,
          fromUsername: socket.username,
          message,
          timestamp: new Date(),
          chatId,
          chatType
        };

        // FIXED: Emit 'new-message' instead of 'room-message'
        this.io.to(roomName).emit('new-message', messageData);
      } catch (err) {
        socket.emit('error', { message: 'Failed to send message:' + err.message });
      }
    });

    socket.on('private-message', async (data) => {
      try{
        const { to, message } = data;
        const recipient = this.connectedUsers.get(to);

        if (recipient) {
          this.io.to(recipient.socketId).emit('private-message', {
            from: socket.userId,
            fromUsername: socket.username,
            message,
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
      try{
        const { roomId, message } = data;

        if (!socket.rooms.has(roomId)) {
          // Auto-join the room if not already joined
          socket.join(roomId);
          console.log(`${socket.username} auto-joined room: ${roomId}`);
        }
        this.io.to(roomId).emit('room-message', {
          from: socket.userId,
          fromUsername: socket.username,
          message,
          roomId,
          timestamp: new Date()
        });
      } catch (err) {
        socket.emit('error', {message: 'Failed to send room message:' + err.message });
      }
    });

    // Add handler for get-chat-users
    socket.on('get-chat-users', (data) => {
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

    socket.on('typing', (data) => {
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
            username: socket.username,
            roomName
          });
        }
      });
      this.connectedUsers.delete(socket.userId);
      this.broadcastOnlineUsers();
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