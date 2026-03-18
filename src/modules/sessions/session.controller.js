
import socketServer from '../../config/socket.js';
import sessionService from './session.service.js';
import userRepository from '../user/user.repository.js'; // ADD THIS IMPORT
import sessionRepository from './session.repository.js'; // ADD THIS IMPORT

export const getSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;
    
    const sessionsData = await sessionService.getUserSessionsWithDetails(
      userId, 
      currentSessionId
    );

    res.json({
      success: true,
      data: sessionsData
    });
  } catch (error) {
    console.error('Error in getSessions:', error);
    res.status(500).json({ 
      error: 'Failed to get sessions',
      message: error.message 
    });
  }
};

// FIXED: Get session by ID
export const getSessionById = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    
    const session = await sessionService.getSessionById(sessionId, userId);
    
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    // Format session for display
    const location = session.location || { country: 'Unknown', city: 'Unknown', countryCode: 'XX' };
    
    const formattedSession = {
      sessionId: session.sessionId,
      device: {
        icon: session.deviceInfo?.type === 'mobile' ? '📱' : 
              session.deviceInfo?.type === 'tablet' ? '📟' : '🖥️',
        name: `${session.deviceInfo?.os || 'Unknown'} · ${session.deviceInfo?.browser || 'Unknown'}`,
        fullOs: `${session.deviceInfo?.os || 'Unknown'} ${session.deviceInfo?.osVersion || ''}`.trim(),
        fullBrowser: `${session.deviceInfo?.browser || 'Unknown'} ${session.deviceInfo?.browserVersion || ''}`.trim()
      },
      location: {
        formatted: location.city === 'Localhost' ? 'Local Development' : `${location.city}, ${location.country}`,
        flag: location.countryCode === 'LO' ? '🏳️' : String.fromCodePoint(...location.countryCode.toUpperCase().split('').map(c => 127397 + c.charCodeAt())),
        country: location.country,
        city: location.city
      },
      ipAddress: session.ipAddress,
      loggedInAt: session.createdAt,
      lastActive: session.lastActive,
      loggedInAgo: timeAgo(session.createdAt),
      lastActiveAgo: timeAgo(session.lastActive),
      expiresIn: timeUntil(session.expiresAt),
      isTrusted: session.isTrusted || false,
      visitCount: session.visitCount || 1,
      firstSeen: session.firstSeen || session.createdAt
    };
    
    res.json({
      success: true,
      data: formattedSession
    });
  } catch (error) {
    console.error('Error in getSessionById:', error);
    res.status(500).json({ error: error.message });
  }
};

// Helper functions for time formatting
const timeAgo = (date) => {
  const seconds = Math.floor((new Date() - new Date(date)) / 1000);
  
  const intervals = {
    year: 31536000, month: 2592000, week: 604800,
    day: 86400, hour: 3600, minute: 60, second: 1
  };
  
  for (const [unit, secondsInUnit] of Object.entries(intervals)) {
    const interval = Math.floor(seconds / secondsInUnit);
    if (interval >= 1) {
      return interval === 1 ? `1 ${unit} ago` : `${interval} ${unit}s ago`;
    }
  }
  return 'just now';
};

const timeUntil = (date) => {
  const seconds = Math.floor((new Date(date) - new Date()) / 1000);
  if (seconds < 0) return 'expired';
  
  const intervals = { day: 86400, hour: 3600, minute: 60 };
  for (const [unit, secondsInUnit] of Object.entries(intervals)) {
    const interval = Math.floor(seconds / secondsInUnit);
    if (interval >= 1) {
      return interval === 1 ? `in 1 ${unit}` : `in ${interval} ${unit}s`;
    }
  }
  return 'in less than a minute';
};

export const terminateSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;

    if (sessionId === currentSessionId) {
      return res.status(400).json({ 
        error: 'Cannot terminate current session. Use logout instead.' 
      });
    }

    await sessionService.terminateSession(sessionId, userId);

    res.json({
      success: true,
      message: 'Session terminated successfully'
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const terminateAllSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;

    const count = await sessionService.logoutAll(userId, currentSessionId);

    res.json({
      success: true,
      message: `Logged out from ${count} other devices`,
      data: { terminatedCount: count }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const getCurrentSession = async (req, res) => {
  try {
    res.json({
      success: true,
      data: {
        sessionId: req.session.sessionId,
        userId: req.user.id,
        deviceInfo: req.session.deviceInfo,
        lastActive: req.session.lastActive,
        expiresAt: req.session.expiresAt
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

// FIXED: Trust device endpoint
export const trustDevice = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    
    // Get session to find fingerprint
    const session = await sessionService.getSessionById(sessionId, userId);
    
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    // Mark device as trusted in user record
    await userRepository.trustDevice(userId, session.fingerprint);
    
    // Update session trust status
    await sessionRepository.updateTrustStatus(sessionId, true);
    
    res.json({
      success: true,
      message: 'Device marked as trusted'
    });
  } catch (error) {
    console.error('Error trusting device:', error);
    res.status(500).json({ error: error.message });
  }
};

// Get known devices
export const getKnownDevices = async (req, res) => {
  try {
    const userId = req.user.id;
    
    const devices = await userRepository.getKnownDevices(userId);
    
    const formattedDevices = devices.map(device => ({
      fingerprint: device.fingerprint,
      deviceInfo: device.deviceInfo,
      firstSeen: device.firstSeen,
      lastSeen: device.lastSeen,
      visitCount: device.visitCount,
      isTrusted: device.isTrusted,
      locations: device.locations?.slice(-5) || []
    }));
    
    res.json({
      success: true,
      data: formattedDevices
    });
  } catch (error) {
    console.error('Error getting known devices:', error);
    res.status(500).json({ error: error.message });
  }
};

// FIXED: Clean up old sessions (keep newest 3)
export const cleanupOldSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;
    
    const sessions = await sessionRepository.findActiveByUser(userId);
    
    const sessionsToKeep = 3;
    let cleaned = 0;
    
    if (sessions.length > sessionsToKeep) {
      sessions.sort((a, b) => b.lastActive - a.lastActive);
      const sessionsToDelete = sessions.slice(sessionsToKeep);
      
      for (const session of sessionsToDelete) {
        if (session.sessionId !== currentSessionId) {
          await sessionRepository.deactivate(session.sessionId);
          cleaned++;
        }
      }
    }
    
    res.json({
      success: true,
      message: `Cleaned up ${cleaned} old sessions`,
      cleaned
    });
  } catch (error) {
    console.error('Error cleaning up sessions:', error);
    res.status(500).json({ error: error.message });
  }
};



export const forceLogoutSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const requestingUserId = req.user.id;
    const isAdmin = req.user.isAdmin || false;

    const session = await sessionRepository.findById(sessionId);

    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }

    if (!isAdmin && session.userId.toString() !== requestingUserId.toString()) {
      return res.status(403).json({ error: 'Forbidden' });
    }

    await sessionRepository.deactivate(sessionId);

    const user = await userRepository.findById(session.userId);

    console.log(`Force logout: Session ${sessionId} for user ${user?.username || 'unknown'} terminated by ${req.user.username}`);

    if (session.userId.toString() !== requestingUserId.toString()) {
      socketServer.io.to(`user:${session.userId}`).emit('security-alert', {
        type: 'FORCE_LOGOUT',
        message: `Your session was force logged out by ${req.user.username}`,
        device: session.deviceInfo ? 
          `${session.deviceInfo.browser} on ${session.deviceInfo.os}` : 
          'Unknown device',
        location: session.location ? 
          `${session.location.city}, ${session.location.country}` : 
          'Unknown location',
        time: new Date().toLocaleString(),
        sessionId: session.sessionId
      });
    }

    res.json({
      success: true,
      message: 'Session force logged out successfully',
      data: {
        sessionId,
        userId: session.userId,
        forcedBy: req.user.username,
        timestamp: new Date()
      }
    });
  } catch (error) {
    console.error('Error force logging out session:', error);
    res.status(500).json({ error: error.message });
  }
};

export const forceLogoutAllUserSessions = async (req, res) => {
  try {
    const { userId } = req.params;
    const requestingUserId = req.user.id;
    const isAdmin = req.user.isAdmin || false;
    
    // Only admins can force logout all sessions of another user
    if (!isAdmin && userId !== requestingUserId) {
      return res.status(403).json({ error: 'Forbidden: Admin access required' });
    }
    
    // Get all active sessions for the user
    const sessions = await sessionRepository.findActiveByUser(userId);
    
    // Deactivate all sessions
    let terminatedCount = 0;
    for (const session of sessions) {
      await sessionRepository.deactivate(session.sessionId);
      terminatedCount++;
    }
    
    // Get user info for logging
    const user = await userRepository.findById(userId);
    
    console.log(`🔒 Force logout all: ${terminatedCount} sessions for user ${user?.username || 'unknown'} terminated by ${req.user.username}`);
    
    res.json({
      success: true,
      message: `Force logged out ${terminatedCount} sessions`,
      data: {
        userId,
        terminatedCount,
        forcedBy: req.user.username,
        timestamp: new Date()
      }
    });
  } catch (error) {
    console.error('Error force logging out user sessions:', error);
    res.status(500).json({ error: error.message });
  }
};


export const cleanupAllSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;
    
    const result = await sessionRepository.deactivateAllByUser(userId, currentSessionId);
    
    res.json({
      success: true,
      message: `Cleaned up ${result} sessions`,
      cleaned: result
    });
  } catch (error) {
    console.error('Error cleaning up all sessions:', error);
    res.status(500).json({ error: error.message });
  }
};