// src/modules/sessions/session.controller.js
import sessionService from './session.service.js';

export const getSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;
    
    // Use the new method with formatted details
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

export const getSessionDetails = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    
    // You'll need to implement this method
    const session = await sessionService.getSessionDetails(sessionId, userId);
    
    if (!session) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    res.json({
      success: true,
      data: session
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};

export const terminateSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;

    // Prevent terminating current session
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
    res.status(500).json({ error: error.message });
  }
};

// Get known devices
export const getKnownDevices = async (req, res) => {
  try {
    const userId = req.user.id;
    
    const devices = await userRepository.getKnownDevices(userId);
    
    // Format for display
    const formattedDevices = devices.map(device => ({
      fingerprint: device.fingerprint,
      deviceInfo: device.deviceInfo,
      firstSeen: device.firstSeen,
      lastSeen: device.lastSeen,
      visitCount: device.visitCount,
      isTrusted: device.isTrusted,
      locations: device.locations.slice(-5) // Last 5 locations
    }));
    
    res.json({
      success: true,
      data: formattedDevices
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
};