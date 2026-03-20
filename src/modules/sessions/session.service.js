// src/modules/sessions/session.service.js
import sessionRepository from './session.repository.js';
import userRepository from '../user/user.repository.js'; // ADD THIS IMPORT
import tokenUtils from '../../utils/token.utils.js';
import geoUtils from '../../utils/geo.utils.js';
import fingerprintUtils from '../../utils/fingerprint.utils.js';
import deviceUtils from '../../utils/device.utils.js';
import authConfig from '../../config/auth.config.js';
import socketServer from '../../config/socket.js';
import { ObjectId } from 'mongodb';

class SessionService {

  // In session.service.js - createSession method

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

      // Get IP address FIRST (needed for location and fingerprint)
      const ipAddress = deviceUtils.getClientIp(req);

      // Get location from IP
      const location = geoUtils.getLocationFromIP(ipAddress);

      // Parse device info
      console.log('Parsing user agent...');
      const deviceInfo = deviceUtils.parseUserAgent(req.headers['user-agent']);
      console.log('Device info:', deviceInfo);

      // Generate server fingerprint
      const fingerprint = fingerprintUtils.generateServerFingerprint(req);

      // Get user for device tracking
      const user = await userRepository.findById(userId);

      // Check if this is a known device
      const knownDevice = user?.knownDevices?.find(d => d.fingerprint === fingerprint.fingerprint);

      const isNewDevice = !knownDevice;
      const trustScore = fingerprintUtils.calculateTrustScore(knownDevice?.locations || []);

      // Determine token version (increment for each new session or refresh)
      const tokenVersion = (knownDevice?.tokenVersion || 0) + 1;

      // If new device, update user's known devices
      if (isNewDevice) {
        if (socketServer && socketServer.io) {
          socketServer.io.to(`user:${userId}`).emit('security-alert', {
            type: 'NEW_DEVICE_LOGIN',
            message: `New device logged into your account`,
            device: deviceUtils.getDeviceSummary(deviceInfo),
            location: `${location.city}, ${location.country}`,
            time: new Date().toLocaleString(),
            trustScore: trustScore
          });
        }
        await userRepository.addKnownDevice(userId, {
          fingerprint: fingerprint.fingerprint,
          deviceInfo: deviceInfo,
          location: {
            ip: ipAddress,
            city: location.city,
            country: location.country
          }
        });

        // Send alert for new device
        if (user?.securitySettings?.alertOnNewDevice) {
          await this.sendNewDeviceAlert(user, deviceInfo, location);
        }
      } else {
        // Update existing device info
        await userRepository.updateKnownDevice(userId, fingerprint.fingerprint, {
          lastSeen: new Date(),
          location: {
            ip: ipAddress,
            city: location.city,
            country: location.country
          }
        });
      }

      // Generate session ID
      const sessionId = tokenUtils.generateSessionId();

      // Generate tokens with version
      
      const { accessToken, refreshToken } = tokenUtils.generateTokens(userId, sessionId, tokenVersion);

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
        location,
        userAgent: req.headers['user-agent'],
        fingerprint: fingerprint.fingerprint,
        fingerprintConfidence: fingerprint.confidence,
        isNewDevice,
        trustScore,
        expiresAt,
        loginMethod: 'password',
        isActive: true,
        isValid: true,
        createdAt: new Date(),
        lastActive: new Date(),
        isTrusted: knownDevice?.isTrusted || false,
        trustScore: trustScore,
        firstSeen: knownDevice?.firstSeen || new Date(),
        visitCount: (knownDevice?.visitCount || 0) + 1,
        tokenVersion: tokenVersion,  // ← Add token version
      });

      console.log(`Session created: ${sessionId} (New device: ${isNewDevice}, Version: ${tokenVersion})`);

      return {
        sessionId: session.sessionId,
        accessToken,
        refreshToken,
        expiresAt,
        deviceInfo,
        location,
        isNewDevice,
        trustScore,
        tokenVersion
      };
    } catch (error) {
      console.error('Error creating session:', error);
      throw error;
    }
  }
  
  // Send alert for new device
  async sendNewDeviceAlert(user, deviceInfo, location) {
    try {
      console.log('\n' + '🔐'.repeat(20));
      console.log('🔐 SECURITY ALERT: New Device Login');
      console.log('🔐'.repeat(20));
      console.log(`User: ${user.username}`);
      console.log(`Device: ${deviceUtils.getDeviceSummary(deviceInfo)}`);
      console.log(`Location: ${location.city}, ${location.country} ${geoUtils.getFlagEmoji(location.countryCode)}`);
      console.log(`Time: ${new Date().toLocaleString()}`);
      console.log(`IP: ${location.ip || 'Unknown'}`);
      console.log('🔐'.repeat(20) + '\n');
      
      // Here you would integrate with email/SMS/push notification service
      // await emailService.sendNewDeviceAlert(user.email, deviceInfo, location);
      // await notificationService.sendPushNotification(user.id, {
      //   title: 'New Device Login',
      //   body: `New login from ${deviceInfo.fullBrowser} in ${location.city}`
      // });
    } catch (error) {
      console.error('Error sending new device alert:', error);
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
  
  async refreshTokens(refreshToken) {
    try {
       // 1. Verify signature first
      const decoded = tokenUtils.verifyRefreshToken(refreshToken);
        
      // 2. Look up session by sessionId from the token payload (not by RT value)
      //    This finds the session even if the RT was already rotated out
      const session = await sessionRepository.findById(decoded.sessionId);
        
      if (!session || !session.isActive || session.expiresAt < new Date()) {
        throw new Error('Session not found or expired');
      }
    
      // 3. NOW check for reuse — comparing incoming RT vs what's stored
      const isReused = await sessionRepository.isRefreshTokenReused(
        session.sessionId,
        refreshToken
      );

      if (isReused) {
        // 🚨 SECURITY ALERT: Token reuse detected!
        console.log(`🚨 TOKEN REUSE DETECTED! Session: ${session.sessionId}, User: ${session.userId}`);
        console.log(`⚠️ Possible token theft - revoking ALL sessions for this user!`);

        // Revoke ALL sessions for this user
        await sessionRepository.revokeAllUserSessions(
          session.userId,
          'Token reuse detected - possible theft'
        );

        // Send security alert (if you have WebSocket setup)
        if (socketServer && socketServer.io) {
          socketServer.io.to(`user:${session.userId}`).emit('security-alert', {
            type: 'TOKEN_THEFT_DETECTED',
            message: '⚠️ CRITICAL: Your account may be compromised! All sessions have been terminated. Please login again immediately.',
            severity: 'HIGH',
            timestamp: new Date().toISOString(),
            action: 'force_relogin'
          });
        }

        throw new Error('Security alert: Token reuse detected. Please login again.');
      }

      // 5. Generate NEW tokens (rotate!)
      const { accessToken, refreshToken: newRefreshToken } = 
        tokenUtils.generateTokens(decoded.userId, session.sessionId);

      // 6. Update session with new tokens (old refresh token becomes invalid)
      await sessionRepository.updateTokens(
        session.sessionId,
        accessToken,
        newRefreshToken
      );

      // 7. Update last activity
      await sessionRepository.updateActivity(session.sessionId);

      console.log(`✅ Tokens rotated successfully for session: ${session.sessionId}`);

      return {
        accessToken,
        refreshToken: newRefreshToken,
        expiresAt: session.expiresAt,
        rotated: true,
        version: (session.tokenVersion || 0) + 1
      };

    } catch (error) {
      console.error('Error refreshing tokens:', error);
      throw error;
    }
  }

  // Add method to track token versions (optional but good)
  async incrementTokenVersion(sessionId) {
    try {
      await sessionRepository.collection().updateOne(
        { sessionId },
        { $inc: { tokenVersion: 1 } }
      );
    } catch (error) {
      console.error('Error incrementing token version:', error);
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

  // Get all active sessions for a user with formatted details
  async getUserSessionsWithDetails(userId, currentSessionId) {
    try {
      console.log('📋 Getting sessions with details for user:', userId);
      
      const sessions = await sessionRepository.findActiveByUserWithDetails(userId);
      
      // Format each session for display
      const formattedSessions = sessions.map(session => {
        const isCurrent = session.sessionId === currentSessionId;
        const location = session.location || { country: 'Unknown', city: 'Unknown', countryCode: 'XX' };
        
        // Calculate relative times
        const loggedInAgo = this.timeAgo(session.createdAt);
        const lastActiveAgo = this.timeAgo(session.lastActive);
        const expiresIn = this.timeUntil(session.expiresAt);
        
        return {
          sessionId: session.sessionId,
          isCurrent,
          
          // Device info
          device: {
            type: session.deviceInfo?.type || 'unknown',
            icon: deviceUtils.getDeviceIcon(session.deviceInfo || {}),
            name: deviceUtils.formatDeviceName(session.deviceInfo || {}),
            os: session.deviceInfo?.os || 'unknown',
            osVersion: session.deviceInfo?.osVersion,
            browser: session.deviceInfo?.browser || 'unknown',
            browserVersion: session.deviceInfo?.browserVersion,
            model: session.deviceInfo?.model,
            fullOs: session.deviceInfo?.fullOs,
            fullBrowser: session.deviceInfo?.fullBrowser
          },
          
          // Location info
          location: {
            country: location.country,
            city: location.city,
            flag: geoUtils.getFlagEmoji(location.countryCode),
            formatted: geoUtils.formatLocation(location),
            timezone: location.timezone,
          },
          
          // Timing
          loggedInAt: session.createdAt,
          lastActive: session.lastActive,
          expiresAt: session.expiresAt,
          
          // Relative times (for display)
          loggedInAgo,
          lastActiveAgo,
          expiresIn,
          
          // Status
          isTrusted: session.isTrusted || false,
          ipAddress: session.ipAddress,
          visitCount: session.visitCount || 1,
          firstSeen: session.firstSeen,
          
          // Fingerprint info
          fingerprint: session.fingerprint,
          isNewDevice: session.isNewDevice,
          trustScore: session.trustScore
        };
      });
      
      return {
        sessions: formattedSessions,
        total: formattedSessions.length,
        currentSession: currentSessionId
      };
    } catch (error) {
      console.error('Error getting user sessions:', error);
      throw error;
    }
  }

  // Get basic user sessions (for backward compatibility)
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
        expiresAt: s.expiresAt,
        isTrusted: s.isTrusted,
        fingerprint: s.fingerprint
      }));
    } catch (error) {
      console.error('Error getting user sessions:', error);
      return [];
    }
  }

  // Get session by ID
  async getSessionById(sessionId, userId) {
    try {
      const session = await sessionRepository.findById(sessionId);
      
      if (!session) {
        return null;
      }

      // Check if session belongs to user
      if (session.userId.toString() !== userId.toString()) {
        return null;
      }

      return session;
    } catch (error) {
      console.error('Error getting session by ID:', error);
      return null;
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

  // Helper: Format time ago (e.g., "2 hours ago")
  timeAgo(date) {
    const seconds = Math.floor((new Date() - new Date(date)) / 1000);
    
    const intervals = {
      year: 31536000,
      month: 2592000,
      week: 604800,
      day: 86400,
      hour: 3600,
      minute: 60,
      second: 1
    };
    
    for (const [unit, secondsInUnit] of Object.entries(intervals)) {
      const interval = Math.floor(seconds / secondsInUnit);
      if (interval >= 1) {
        return interval === 1 ? `1 ${unit} ago` : `${interval} ${unit}s ago`;
      }
    }
    
    return 'just now';
  }

  // Helper: Format time until (e.g., "in 5 days")
  timeUntil(date) {
    const seconds = Math.floor((new Date(date) - new Date()) / 1000);
    
    if (seconds < 0) return 'expired';
    
    const intervals = {
      day: 86400,
      hour: 3600,
      minute: 60
    };
    
    for (const [unit, secondsInUnit] of Object.entries(intervals)) {
      const interval = Math.floor(seconds / secondsInUnit);
      if (interval >= 1) {
        return interval === 1 ? `in 1 ${unit}` : `in ${interval} ${unit}s`;
      }
    }
    
    return 'in less than a minute';
  }
}

export default new SessionService();