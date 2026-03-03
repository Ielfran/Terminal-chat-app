import sessionService from './session.service.js';

export const getSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;
    
    const sessions = await sessionService.getUserSessions(userId);
    
    // Mark current session
    const sessionsWithCurrent = sessions.map(s => ({
      ...s,
      isCurrent: s.sessionId === currentSessionId
    }));

    res.json({
      success: true,
      data: {
        sessions: sessionsWithCurrent,
        total: sessionsWithCurrent.length,
        currentSession: currentSessionId
      }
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