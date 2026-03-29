import userRepository from '../modules/user/user.repository.js';
import tokenUtils from '../utils/token.utils.js';
import authConfig from '../config/auth.config.js';
import jwt from 'jsonwebtoken';
import socketServer from '../config/socket.js';

class BotSessionService {
  constructor() {
    this.botToken = null;
    this.botUser = null;
    this.botSessionId = null;
  }
    async initialize() {
    try {
      const botUsername = process.env.AI_BOT_USERNAME || 'AI_Assistant';
      this.botUser = await userRepository.findByUsername(botUsername);
      
      if (!this.botUser) {
        console.log('⚠️ Bot user not found. Run "npm run create-bot" first.');
        return false;
      }
      
      const sessionId = tokenUtils.generateSessionId();
      const tokenVersion = 1;
      
      const accessToken = jwt.sign(
        {
          userId: this.botUser._id.toString(),
          sessionId,
          type: 'access',
          version: tokenVersion,
          isBot: true
        },
        authConfig.accessToken.secret,
        { expiresIn: authConfig.accessToken.expiresIn }
      );
      
      const refreshToken = jwt.sign(
        {
          userId: this.botUser._id.toString(),
          sessionId,
          type: 'refresh',
          version: tokenVersion,
          isBot: true
        },
        authConfig.refreshToken.secret,
        { expiresIn: authConfig.refreshToken.expiresIn }
      );
      
      this.botToken = accessToken;
      this.botSessionId = sessionId;
      
      // ── ADD BOT TO ONLINE USERS ──────────────────────────────────────────
      if (socketServer && socketServer.connectedUsers) {
        // Use a special socketId (e.g., 'bot_socket') – it will never be used for real messages
        socketServer.connectedUsers.set(this.botUser._id.toString(), {
          socketId: 'bot_socket',
          username: this.botUser.username,
          joinedAt: new Date(),
          ip: '127.0.0.1',
          isBot: true
        });
        // Broadcast updated online users to all clients
        socketServer.broadcastOnlineUsers();
        console.log(`🤖 Bot "${this.botUser.username}" added to online users`);
      }
      
      console.log(`🤖 Bot session initialized for ${this.botUser.username}`);
      return true;
      
    } catch (error) {
      console.error('❌ Failed to initialize bot session:', error);
      return false;
    }
  }

  /**
   * Get bot token for authentication
   */
  getBotToken() {
    return this.botToken;
  }

  /**
   * Get bot user object
   */
  getBotUser() {
    return this.botUser;
  }

  /**
   * Get bot session ID
   */
  getBotSessionId() {
    return this.botSessionId;
  }

  /**
   * Check if bot is initialized
   */
  isInitialized() {
    return this.botToken !== null && this.botUser !== null;
  }
}

export default new BotSessionService();