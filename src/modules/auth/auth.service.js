// src/modules/auth/auth.service.js
import userRepository from '../user/user.repository.js';
import sessionService from '../sessions/session.service.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const JWT_SECRET = process.env.JWT_SECRET || 'secret-key';
const JWT_EXPIRES = '24h';

class AuthService
{
  async register(username, password)
  {
    try {
      console.log('📝 Registering user:', username);
      
      if (!username || !password) {
        throw new Error('Username and password are required');
      }

      // Check if user exists
      const existing = await userRepository.findByUsername(username);
      console.log('Existing user check result:', existing ? 'Found' : 'Not found');

      if (existing) {
        console.log('❌ User already exists:', username);
        throw new Error('Username already exists');
      }

      // Create user
      console.log('Creating user in repository...');
      const user = await userRepository.createUser({ username, password });
      console.log('✅ User created in repository:', user);

      return {
        id: user._id,
        username: user.username,
        createdAt: user.createdAt
      };
    } catch (error) {
      console.error('❌ Registration service error:', error.message);
      throw error;
    }
  }

  async login(username, password, req)
  {
    try {
      console.log('🔐 Login attempt for user:', username);
      
      const user = await userRepository.findByUsername(username);
      if (!user) {
        console.log('❌ User not found:', username);
        throw new Error('Invalid credentials');
      }

      console.log('✅ User found, verifying password...');
      const isValid = await bcrypt.compare(password, user.password);
      
      if (!isValid) {
        console.log('❌ Invalid password for user:', username);
        throw new Error('Invalid credentials');
      }

      console.log('✅ Password verified for user:', username);
      console.log('🔄 Creating session for user:', user._id);
      
      // Create session for this login
      const session = await sessionService.createSession(user._id, req);
      console.log('✅ Session created successfully');

      // Generate legacy token for backward compatibility
      const legacyToken = jwt.sign(
        {
          id: user._id,
          username: user.username
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES }
      );

      console.log('✅ Login successful for user:', username);

      return {
        token: legacyToken,
        accessToken: session.accessToken,
        refreshToken: session.refreshToken,
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
        user: {
          id: user._id,
          username: user.username
        }
      };
    } catch (error) {
      console.error('❌ Login service error:', error.message);
      throw error;
    }
  }

  async verifyToken(token)
  {
    try {
      console.log('🔍 Verifying token...');
      
      const decoded = jwt.verify(token, JWT_SECRET);

      const user = await userRepository.findById(decoded.id);
      if (!user) {
        console.log('❌ User no longer exists:', decoded.id);
        throw new Error('User no longer exists');
      }

      console.log('✅ Token verified for user:', decoded.username);
      return decoded;
    } catch (err) {
      console.error('❌ Token verification failed:', err.message);
      throw new Error('Invalid or expired token');
    }
  }

  async refreshToken(refreshToken)
  {
    try {
      console.log('🔄 Refreshing token...');
      const result = await sessionService.refreshTokens(refreshToken);
      console.log('✅ Token refreshed successfully');
      return result;
    } catch (error) {
      console.error('❌ Token refresh failed:', error);
      throw error;
    }
  }

  async logout(sessionId)
  {
    try {
      console.log('🚪 Logging out session:', sessionId);
      const result = await sessionService.logout(sessionId);
      console.log('✅ Logout successful');
      return result;
    } catch (error) {
      console.error('❌ Logout failed:', error);
      throw error;
    }
  }

  async logoutAll(userId, currentSessionId)
  {
    try {
      console.log('🚪 Logging out all sessions for user:', userId);
      const count = await sessionService.logoutAll(userId, currentSessionId);
      console.log(`✅ Logged out from ${count} other devices`);
      return count;
    } catch (error) {
      console.error('❌ Logout all failed:', error);
      throw error;
    }
  }

  async getUserSessions(userId, currentSessionId)
  {
    try {
      console.log('📋 Getting sessions for user:', userId);
      const sessions = await sessionService.getUserSessions(userId);
      
      // Mark current session
      const sessionsWithCurrent = sessions.map(s => ({
        ...s,
        isCurrent: s.sessionId === currentSessionId
      }));
      
      console.log(`✅ Found ${sessions.length} active sessions`);
      return sessionsWithCurrent;
    } catch (error) {
      console.error('❌ Failed to get user sessions:', error);
      throw error;
    }
  }

  // NEW: Get sessions with detailed formatting
  async getUserSessionsWithDetails(userId, currentSessionId)
  {
    try {
      console.log('📋 Getting detailed sessions for user:', userId);
      const sessionsData = await sessionService.getUserSessionsWithDetails(userId, currentSessionId);
      console.log(`✅ Found ${sessionsData.total} active sessions with details`);
      return sessionsData;
    } catch (error) {
      console.error('❌ Failed to get detailed user sessions:', error);
      throw error;
    }
  }

  async terminateSession(sessionId, userId)
  {
    try {
      console.log('🔚 Terminating session:', sessionId);
      const result = await sessionService.terminateSession(sessionId, userId);
      console.log('✅ Session terminated successfully');
      return result;
    } catch (error) {
      console.error('❌ Failed to terminate session:', error);
      throw error;
    }
  }
}

export default new AuthService();