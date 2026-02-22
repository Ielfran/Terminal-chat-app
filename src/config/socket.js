import { Server } from 'socket.io';
import authService from '../modules/auth/auth.service.js';

class SocketServer
{
  constructor()
  {
    this.io = null;
    this.connectedUsers = new Map();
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

    this.broadcastOnlineUsers();

    socket.on('join-room', (roomId) => {
      socket.join(roomId);
      console.log(`${socket.username} joined room: ${roomId}`);

      socket.to(roomId).emit('user-joined', {
        userId: socket.userId,
        username: socket.username,
        roomId
      });
    });

    socket.on('private-message', async (data) => {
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
    });

    socket.on('room-message', async (data) => {
      const { roomId, message } = data;

      this.io.to(roomId).emit('room-message', {
        from: socket.userId,
        fromUsername: socket.username,
        message,
        roomId,
        timestamp: new Date()
      });
    });

    socket.on('typing', (data) => {
      const { roomId, isTyping } = data;
      socket.to(roomId).emit('user-typing', {
        userId: socket.userId,
        username: socket.username,
        isTyping
      });
    });

    socket.on('disconnect', () => {
      console.log(`User disconnected: ${socket.username}`);
      this.connectedUsers.delete(socket.userId);
      this.broadcastOnlineUsers();
    });
  }
  broadcastOnlineUsers()
  {
    const users = Array.from(this.connectedUsers.entries()).map(([id, data]) => ({
      id,
      username: data.username
    }));

    this.io.emit('online-users', users);
  }
}

export default new SocketServer();