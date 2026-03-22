// src/modules/auth/auth.service.js
import userRepository from '../user/user.repository.js';
import sessionService from '../sessions/session.service.js';
import authConfig from '../../config/auth.config.js';
import sessionRepository from '../sessions/session.repository.js';
import alertService from '../../services/alert.service.js';
import deviceUtils from '../../utils/device.utils.js';
import socketServer from '../../config/socket.js';

import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Remove these hardcoded values
// const JWT_SECRET = process.env.JWT_SECRET || 'secret-key';
// const JWT_EXPIRES = '24h';

class AuthService
{
  async register(username, password)
  {
    try {
      console.log('📝 Registering user:', username);
      
      if (!username || !password) {
        throw new Error('Username and password are required');
      }

      const existing = await userRepository.findByUsername(username);
      console.log('Existing user check result:', existing ? 'Found' : 'Not found');

      if (existing) {
        console.log('❌ User already exists:', username);
        throw new Error('Username already exists');
      }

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
      
      const session = await sessionService.createSession(user._id, req);
      console.log('✅ Session created successfully');

      // Generate legacy token using the SAME secret as access tokens
      const legacyToken = jwt.sign(
        {
          id: user._id,
          username: user.username
        },
        authConfig.accessToken.secret,  // USE THE SAME SECRET
        { expiresIn: '24h' }  // Keep longer expiry for legacy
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
      
      // First try to verify as access token
      try {
        const decoded = jwt.verify(token, authConfig.accessToken.secret);
        console.log('✅ Token verified as access token');
        
        const user = await userRepository.findById(decoded.userId || decoded.id);
        if (!user) {
          throw new Error('User no longer exists');
        }
        return {
          id: user._id,
          userId: user._id,
          username: user.username,
          ...decoded
        };
      } catch (accessErr) {
        console.log('Not an access token, trying as legacy...');
      }
      
      // Then try as legacy token (using the same secret)
      const decoded = jwt.verify(token, authConfig.accessToken.secret);
      
      const user = await userRepository.findById(decoded.id);
      if (!user) {
        console.log('❌ User no longer exists:', decoded.id);
        throw new Error('User no longer exists');
      }

      console.log('✅ Token verified for user:', decoded.username);
      return {
        id: user._id,
        username: user.username,
        ...decoded
      };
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

  async detectSuspiciousSessions(userId, currentSession) {
    try {
      console.log(`🔍 Checking for suspicious sessions for user: ${userId}`);
      
      const user = await userRepository.findById(userId);
      const activeSessions = await sessionRepository.findActiveByUser(userId);
      
      const suspiciousSessions = [];
      
      for (const session of activeSessions) {
        // Skip current session
        if (session.sessionId === currentSession?.sessionId) continue;
        
        const reasons = [];
        
        // Check 1: Impossible travel (same user, different locations in short time)
        if (currentSession && session.location?.country !== currentSession.location?.country) {
          const timeDiff = Math.abs(new Date(session.lastActive) - new Date(currentSession.lastActive)) / (1000 * 60); // minutes
          
          if (timeDiff < 60) { // Less than 1 hour between logins from different countries
            reasons.push(`Impossible travel: ${session.location?.country} and ${currentSession.location?.country} within ${Math.round(timeDiff)} minutes`);
          }
        }
        
        // Check 2: Old device, new location
        if (session.visitCount > 5 && session.location?.country !== user.lastKnownLocation?.country) {
          reasons.push('Known device from new location');
        }
        
        // Check 3: Multiple failed attempts before this session
        if (session.failedAttempts > 3) {
          reasons.push(`Multiple failed attempts: ${session.failedAttempts}`);
        }
        
        // Check 4: Unusual user agent
        const botDetected = deviceUtils.isBot(session.userAgent);
        if (botDetected) {
          reasons.push('Bot/crawler detected');
        }
        
        // Check 5: VPN/Proxy detected (if you have that service)
        if (session.ipType === 'vpn' || session.ipType === 'proxy') {
          reasons.push('VPN/Proxy detected');
        }
        
        if (reasons.length > 0) {
          suspiciousSessions.push({
            sessionId: session.sessionId,
            deviceInfo: session.deviceInfo,
            location: session.location,
            reasons,
            riskScore: reasons.length * 20 // 20 points per reason
          });
          
          // Auto-force logout high-risk sessions
          if (reasons.length >= 2) {
            console.log(`⚠️ Auto-force logging out suspicious session: ${session.sessionId}`);
            await this.forceLogoutSession(session.sessionId, userId, 'Suspicious activity detected');
          }
        }
      }
      
      return suspiciousSessions;
    } catch (error) {
      console.error('Error detecting suspicious sessions:', error);
      return [];
    }
  }

  async checkForSuspiciousActivity(userId, newSession)
  {
    try {
      const suspicious = await this.detectSuspiciousSessions(userId, newSession);

      if (suspicious.length > 0) {
        console.log(`Found ${suspicious.length} suspicious sessions for user ${userId}`);
        //websocket stuff here and also send alert to users current session

        return suspicious;
      }
    } catch (error) {
      console.error('Error checking suspicious activity:', error);
      return [];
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
    async forceLogoutSession(sessionId, userId, reason = 'No reason provided') {
    try {
      const session = await sessionRepository.findById(sessionId);

      if (!session) {
        throw new Error('Session not found');
      }

      const user = await userRepository.findById(userId);
      
      // 🔔 Send force logout alert
      const alert = alertService.forceLogoutAlert(session, user?.username || 'System', reason);
      alertService.sendToSession(sessionId, alert);

      await sessionRepository.deactivate(sessionId);

      console.log(`🔒 Force logout: Session ${sessionId} for user ${userId} - Reason: ${reason}`);
      return true;
    } catch (error) {
      console.error('Error force logging out session:', error);
      return false;
    }
  }

  async detectSuspiciousSessions(userId, currentSession) {
    try {
      console.log(`🔍 Checking for suspicious sessions for user: ${userId}`);
      
      const user = await userRepository.findById(userId);
      const activeSessions = await sessionRepository.findActiveByUser(userId);
      
      const suspiciousSessions = [];
      
      for (const session of activeSessions) {
        if (session.sessionId === currentSession?.sessionId) continue;
        
        const reasons = [];
        
        if (currentSession && session.location?.country !== currentSession.location?.country) {
          const timeDiff = Math.abs(new Date(session.lastActive) - new Date(currentSession.lastActive)) / (1000 * 60);
          if (timeDiff < 60) {
            reasons.push(`Impossible travel: ${session.location?.country} and ${currentSession.location?.country} within ${Math.round(timeDiff)} minutes`);
          }
        }
        
        if (session.visitCount > 5 && session.location?.country !== user?.lastKnownLocation?.country) {
          reasons.push('Known device from new location');
        }
        
        if (session.failedAttempts > 3) {
          reasons.push(`Multiple failed attempts: ${session.failedAttempts}`);
        }
        
        const botDetected = deviceUtils.isBot(session.userAgent);
        if (botDetected) {
          reasons.push('Bot/crawler detected');
        }
        
        if (reasons.length > 0) {
          suspiciousSessions.push({
            sessionId: session.sessionId,
            deviceInfo: session.deviceInfo,
            location: session.location,
            reasons,
            riskScore: reasons.length * 20
          });
          
          // 🔔 Send suspicious activity alert
          if (reasons.length >= 1) {
            const alert = alertService.suspiciousActivityAlert({
              sessionId: session.sessionId,
              deviceInfo: session.deviceInfo,
              location: session.location,
              reasons,
              riskScore: reasons.length * 20
            });
            alertService.sendToUser(userId, alert);
          }
          
          // Auto-force logout high-risk sessions
          if (reasons.length >= 2) {
            console.log(`⚠️ Auto-force logging out suspicious session: ${session.sessionId}`);
            await this.forceLogoutSession(session.sessionId, userId, 'Suspicious activity detected');
          }
        }
      }
      
      return suspiciousSessions;
    } catch (error) {
      console.error('Error detecting suspicious sessions:', error);
      return [];
    }
  }
}

export default new AuthService();