// src/modules/sessions/session.service.js
import sessionRepository from './session.repository.js';
import userRepository from '../user/user.repository.js'; // ADD THIS IMPORT
import tokenUtils from '../../utils/token.utils.js';
import geoUtils from '../../utils/geo.utils.js';
import fingerprintUtils from '../../utils/fingerprint.utils.js';
import deviceUtils from '../../utils/device.utils.js';
import authConfig from '../../config/auth.config.js';
import socketServer from '../../config/socket.js';
import alertService from '../../services/alert.service.js'; 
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
          const alert = alertService.newDeviceAlert(user, deviceInfo, location, trustScore);
          alertService.sendToUser(userId, alert);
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
      
      this.scheduleExpiryAlert(session.sessionId, userId, expiresAt);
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
  
   /**
   * Schedule expiry alert 5 minutes before session ends
   */
  scheduleExpiryAlert(sessionId, userId, expiresAt) {
    const now = Date.now();
    const expiryTime = new Date(expiresAt).getTime();
    const timeUntilExpiry = expiryTime - now;
    const alertTime = timeUntilExpiry - (5 * 60 * 1000); // 5 minutes before

    if (alertTime > 0) {
      setTimeout(async () => {
        const session = await this.getSessionById(sessionId, userId);
        if (session && session.isActive) {
          const minutesLeft = Math.round((expiryTime - Date.now()) / 60000);
          if (minutesLeft > 0 && minutesLeft <= 5) {
            const alert = alertService.sessionExpiringAlert(session, minutesLeft);
            alertService.sendToUser(userId, alert);
          }
        }
      }, alertTime);
    }
  }

    async refreshTokens(refreshToken) {
      try {
          console.log('🔄 Starting refresh token rotation process...');
          
          // 1. Verify refresh token signature
          let decoded;
          try {
              decoded = tokenUtils.verifyRefreshToken(refreshToken);
              console.log(`✅ Refresh token signature verified for user: ${decoded.userId}`);
          } catch (error) {
              console.error('❌ Invalid refresh token signature:', error.message);
              throw new Error('Invalid refresh token');
          }
          
          // 2. Find session by refresh token
          const session = await sessionRepository.findByRefreshToken(refreshToken);
          
          if (!session) {
              console.log('❌ Session not found with this refresh token');
              throw new Error('Invalid refresh token - session not found');
          }
          
          console.log(`📋 Found session: ${session.sessionId}, User: ${session.userId}`);
          
          // 3. Validate session state
          if (!session.isActive) {
              console.log(`❌ Session ${session.sessionId} is inactive`);
              throw new Error('Session is no longer active');
          }
          
          if (session.expiresAt < new Date()) {
              console.log(`❌ Session ${session.sessionId} expired at ${session.expiresAt}`);
              throw new Error('Session expired');
          }
          
          // 4. Security: Verify session belongs to the user from token
          if (session.userId.toString() !== decoded.userId.toString()) {
              console.error(`🚨 Session user mismatch! Token: ${decoded.userId}, Session: ${session.userId}`);
              throw new Error('Session user mismatch - possible token manipulation');
          }
          
          // 5. Check for token reuse (stolen token detection)
          const isReused = await sessionRepository.isRefreshTokenReused(
              session.sessionId,
              refreshToken
          );
          
          if (isReused) {
              // 🚨 CRITICAL SECURITY ALERT: Token reuse detected!
              console.log(`🚨🚨🚨 TOKEN REUSE DETECTED! 🚨🚨🚨`);
              console.log(`   Session ID: ${session.sessionId}`);
              console.log(`   User ID: ${session.userId}`);
              console.log(`   Username: ${session.username || 'unknown'}`);
              console.log(`   Device: ${session.deviceInfo?.browser || 'unknown'} on ${session.deviceInfo?.os || 'unknown'}`);
              console.log(`   Location: ${session.location?.city || 'unknown'}, ${session.location?.country || 'unknown'}`);
              console.log(`   IP: ${session.ipAddress || 'unknown'}`);
              console.log(`⚠️ Possible token theft - revoking ALL sessions for this user!`);
              
              // Send critical security alert
              try {
                  const alert = alertService.tokenTheftAlert(session.userId, session);
                  alertService.sendToUser(session.userId, alert);
                  console.log(`🔔 Security alert sent to user ${session.userId}`);
              } catch (alertError) {
                  console.error('Failed to send security alert:', alertError);
              }
              
              // Revoke ALL sessions for this user (immediate security response)
              const revokedCount = await sessionRepository.revokeAllUserSessions(
                  session.userId,
                  'Token reuse detected - possible theft'
              );
              console.log(`🔒 Revoked ${revokedCount} sessions for user ${session.userId}`);
              
              // Notify via WebSocket if available
              if (socketServer && socketServer.io) {
                  try {
                      socketServer.io.to(`user:${session.userId}`).emit('security-alert', {
                          type: 'TOKEN_THEFT_DETECTED',
                          severity: 'CRITICAL',
                          title: '🚨 CRITICAL SECURITY ALERT',
                          message: '⚠️ Your account may be compromised! All sessions have been terminated for your security.',
                          details: {
                              device: session.deviceInfo ? 
                                  `${session.deviceInfo.browser} on ${session.deviceInfo.os}` : 
                                  'Unknown device',
                              location: session.location ? 
                                  `${session.location.city}, ${session.location.country}` : 
                                  'Unknown location',
                              timestamp: new Date().toISOString(),
                              action: 'All sessions terminated'
                          },
                          actions: [
                              { id: 'reset_password', label: '🔐 Reset Password Now', action: 'reset_password', severity: 'danger' },
                              { id: 'acknowledge', label: '✅ I understand', action: 'acknowledge' }
                          ],
                          timestamp: new Date().toISOString()
                      });
                      console.log(`📡 WebSocket security alert sent to user ${session.userId}`);
                  } catch (wsError) {
                      console.error('Failed to send WebSocket alert:', wsError);
                  }
              }
              
              throw new Error('Security alert: Token reuse detected. Please login again.');
          }
          
          // 6. Generate NEW tokens (rotation)
          const newTokenVersion = (session.tokenVersion || 0) + 1;
          console.log(`🔄 Generating new tokens (version ${newTokenVersion})...`);
          
          const { accessToken, refreshToken: newRefreshToken } = 
              tokenUtils.generateTokens(decoded.userId, session.sessionId, newTokenVersion);
          
          // 7. Update session with new tokens (old refresh token becomes invalid)
          const updateSuccess = await sessionRepository.updateTokens(
              session.sessionId,
              accessToken,
              newRefreshToken
          );
          
          if (!updateSuccess) {
              console.error(`❌ Failed to update tokens for session ${session.sessionId}`);
              throw new Error('Failed to rotate tokens');
          }
          
          // 8. Update last activity
          await sessionRepository.updateActivity(session.sessionId);
          
          // 9. Log successful rotation
          console.log(`✅ Tokens rotated successfully for session: ${session.sessionId}`);
          console.log(`   New token version: ${newTokenVersion}`);
          console.log(`   New refresh token created: ${newRefreshToken.substring(0, 20)}...`);
          
          // 10. Optional: Clean up old sessions if needed
          if (session.visitCount && session.visitCount > 10) {
              // Clean up old inactive sessions for this user
              setImmediate(async () => {
                  try {
                      const cleaned = await sessionRepository.deleteOldInactiveSessions(30);
                      if (cleaned > 0) {
                          console.log(`🧹 Cleaned up ${cleaned} old inactive sessions for user ${session.userId}`);
                      }
                  } catch (cleanupError) {
                      console.error('Cleanup error:', cleanupError);
                  }
              });
          }
          
          return {
              success: true,
              accessToken,
              refreshToken: newRefreshToken,
              expiresAt: session.expiresAt,
              rotated: true,
              version: newTokenVersion,
              sessionId: session.sessionId
          };
          
      } catch (error) {
          console.error('❌ Error in refreshTokens:', error);
          
          // Categorize and re-throw appropriate error
          if (error.message.includes('Security alert') || error.message.includes('token reuse')) {
              throw error; // Already formatted
          } else if (error.message.includes('expired')) {
              throw new Error('Session expired. Please login again.');
          } else if (error.message.includes('not found')) {
              throw new Error('Session not found. Please login again.');
          } else {
              throw new Error('Failed to refresh token: ' + error.message);
          }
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
      
      const user = await userRepository.findById(userId);

      if (session.isActive) {
        const alert = alertService.sessionTerminatedAlert(session, user.username, 'Manual termination');
        alertService.sendToSession(sessionId, alert);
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