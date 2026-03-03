// src/modules/sessions/session.service.js
import sessionRepository from './session.repository.js';
import tokenUtils from '../../utils/token.utils.js';
import deviceUtils from '../../utils/device.utils.js';
import authConfig from '../../config/auth.config.js';
import { ObjectId } from 'mongodb';

class SessionService {

  async createSession(userId, req) {
    try {
      console.log(`Creating session for user: ${userId}`);

      // Check concurrent session limit
      const activeCount = await sessionRepository.countActiveByUser(userId);
      console.log(`Active sessions for user: ${activeCount}`);
      
      const maxConcurrent = process.env.MAX_CONCURRENT_SESSIONS || 5;
      
      if (activeCount >= maxConcurrent) {
        throw new Error(`Maximum ${maxConcurrent} concurrent sessions allowed`);
      }

      // Generate session ID
      const sessionId = tokenUtils.generateSessionId();
      
      // Generate tokens
      const { accessToken, refreshToken } = tokenUtils.generateTokens(userId, sessionId);

      // Parse device info
      console.log('Parsing user agent...');
      const deviceInfo = deviceUtils.parseUserAgent(req.headers['user-agent']);
      console.log('Device info:', deviceInfo);
      
      const ipAddress = deviceUtils.getClientIp(req);
      const fingerprint = deviceUtils.generateFingerprint(req);

      // Calculate expiry (7 days default)
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7);

      // Create session in database
      console.log('Saving session to database...');
      const session = await sessionRepository.create({
        sessionId,
        userId: new ObjectId(userId),
        accessToken,
        refreshToken,
        deviceInfo,
        ipAddress,
        userAgent: req.headers['user-agent'],
        fingerprint,
        expiresAt,
        loginMethod: 'password',
        isActive: true,
        isValid: true,
        createdAt: new Date(),
        lastActive: new Date()
      });

      console.log(`Session created: ${sessionId}`);

      return {
        sessionId: session.sessionId,
        accessToken,
        refreshToken,
        expiresAt,
        deviceInfo
      };
    } catch (error) {
      console.error('Error creating session:', error);
      throw error;
    }
  }

  // Validate an access token and return session
  async validateAccessToken(accessToken) {
    try {
      // Verify token signature
      const decoded = tokenUtils.verifyAccessToken(accessToken);
      
      // Find session in database
      const session = await sessionRepository.findByAccessToken(accessToken);
      
      if (!session) {
        throw new Error('Session not found or expired');
      }

      // Check if session is still valid
      if (!session.isActive || session.expiresAt < new Date()) {
        throw new Error('Session expired');
      }

      // Update last activity
      await sessionRepository.updateActivity(session.sessionId);

      return {
        userId: decoded.userId,
        sessionId: session.sessionId,
        session
      };
    } catch (error) {
      console.error('Error validating token:', error);
      throw new Error('Invalid session');
    }
  }

  // Refresh access token using refresh token
  async refreshTokens(refreshToken) {
    try {
      // Verify refresh token
      const decoded = tokenUtils.verifyRefreshToken(refreshToken);
      
      // Find session
      const session = await sessionRepository.findByRefreshToken(refreshToken);
      
      if (!session) {
        throw new Error('Session not found');
      }

      // Check if session is active
      if (!session.isActive || session.expiresAt < new Date()) {
        throw new Error('Session expired');
      }

      // Generate new tokens
      const { accessToken, refreshToken: newRefreshToken } = 
        tokenUtils.generateTokens(decoded.userId, session.sessionId);

      // Update session with new tokens
      await sessionRepository.updateTokens(
        session.sessionId,
        accessToken,
        newRefreshToken
      );

      return {
        accessToken,
        refreshToken: newRefreshToken,
        expiresAt: session.expiresAt
      };
    } catch (error) {
      console.error('Error refreshing tokens:', error);
      throw new Error('Invalid refresh token');
    }
  }

  // Logout - deactivate current session
  async logout(sessionId) {
    try {
      return await sessionRepository.deactivate(sessionId);
    } catch (error) {
      console.error('Error logging out:', error);
      throw error;
    }
  }

  // Logout from all devices
  async logoutAll(userId, currentSessionId = null) {
    try {
      return await sessionRepository.deactivateAllByUser(userId, currentSessionId);
    } catch (error) {
      console.error('Error logging out all:', error);
      throw error;
    }
  }

  // Get all active sessions for a user
  async getUserSessions(userId) {
    try {
      const sessions = await sessionRepository.findActiveByUser(userId);
      
      // Remove sensitive data
      return sessions.map(s => ({
        sessionId: s.sessionId,
        deviceInfo: s.deviceInfo,
        ipAddress: s.ipAddress,
        createdAt: s.createdAt,
        lastActive: s.lastActive,
        expiresAt: s.expiresAt
      }));
    } catch (error) {
      console.error('Error getting user sessions:', error);
      return [];
    }
  }

  // Terminate a specific session
  async terminateSession(sessionId, userId) {
    try {
      const session = await sessionRepository.findById(sessionId);
      
      if (!session) {
        throw new Error('Session not found');
      }

      // Check if session belongs to user
      if (session.userId.toString() !== userId.toString()) {
        throw new Error('Unauthorized');
      }

      return await sessionRepository.deactivate(sessionId);
    } catch (error) {
      console.error('Error terminating session:', error);
      throw error;
    }
  }
}

export default new SessionService();