import authService from './auth.service.js';
import socketServer from '../../config/socket.js';
import sessionService from '../sessions/session.service.js';

export const register = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      console.log('❌ Missing username or password');
      return res.status(400).json({
        error: 'Username and password are required'
      });
    }

    // Trim username
    const trimmedUsername = username.trim();
    
    if (trimmedUsername.length < 3) {
      return res.status(400).json({
        error: 'Username must be at least 3 characters'
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        error: 'Password must be at least 6 characters'
      });
    }

    console.log(`📝 Registering user: ${trimmedUsername}`);
    const user = await authService.register(trimmedUsername, password);
    console.log(`✅ User registered: ${trimmedUsername}`);

    res.status(201).json({
      message: 'User created successfully',
      user
    });
  } catch (err) {
    console.error('❌ Registration error:', err.message);
    res.status(400).json({ 
      error: err.message || 'Registration failed' 
    });
  }
};

export const login = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        error: 'Username and password are required'
      });
    }

    const trimmedUsername = username.trim();
    console.log(`🔐 Login attempt for user: ${trimmedUsername}`);
    
    const result = await authService.login(trimmedUsername, password, req);

    // Set refresh token as HTTP-only cookie for browser clients
    if (result.refreshToken) {
      res.cookie('refreshToken', result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
      });
    }

    console.log(`✅ Login successful for user: ${trimmedUsername}`);

    // FIX: Include refreshToken in body so terminal/non-browser clients can store it.
    // Browser clients should rely on the httpOnly cookie instead.
    res.json({
      message: 'Login successful',
      token: result.token,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,   // ← was stripped before; now included
      sessionId: result.sessionId,
      expiresAt: result.expiresAt,
      user: result.user
    });
  } catch (err) {
    console.error('❌ Login error:', err.message);
    res.status(401).json({ 
      error: err.message || 'Login failed' 
    });
  }
};

export const verify = async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const decoded = await authService.verifyToken(token);

    res.json({
      valid: true,
      user: decoded
    });
  } catch (err) {
    console.error('❌ Verify error:', err.message);
    res.status(401).json({ 
      error: err.message || 'Invalid token' 
    });
  }
};

export const refresh = async (req, res) => {
  try {
    // Get refresh token from body or cookie
    const refreshToken = req.body.refreshToken || req.cookies?.refreshToken;

    if (!refreshToken) {
      return res.status(401).json({ error: 'No refresh token provided' });
    }

    const result = await authService.refreshToken(refreshToken);

    // Update HTTP-only cookie with the newly rotated refresh token
    if (result.refreshToken) {
      res.cookie('refreshToken', result.refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        maxAge: 7 * 24 * 60 * 60 * 1000
      });
    }

    // FIX: Return the rotated refreshToken in the body so terminal/non-browser
    // clients can update their stored token and avoid false "token reuse" errors.
    res.json({
      message: 'Token refreshed successfully',
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,   // ← was missing before; caused token reuse cascade
      expiresAt: result.expiresAt,
      rotated: result.rotated
    });
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
};

export const logout = async (req, res) => {
  try {
    // Get session ID from the request (set by requireAuth middleware)
    const sessionId = req.session.sessionId;
    
    if (sessionId) {
      await authService.logout(sessionId);
    }

    // Clear refresh token cookie
    res.clearCookie('refreshToken');

    res.json({
      message: 'Logged out successfully'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

export const logoutAll = async (req, res) => {
  try {
    const userId = req.user?.id;
    const currentSessionId = req.session?.sessionId;

    if (!userId) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const count = await authService.logoutAll(userId, currentSessionId);

    // Clear refresh token cookie
    res.clearCookie('refreshToken');

    res.json({
      message: `Logged out from ${count} other devices`,
      data: { terminatedCount: count }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

// UPDATED: Get all active sessions with details
export const getSessions = async (req, res) => {
  try {
    const userId = req.user.id;
    const currentSessionId = req.session.sessionId;

    // Use the new detailed method
    const sessionsData = await authService.getUserSessionsWithDetails(userId, currentSessionId);

    res.json({
      success: true,
      data: sessionsData
    });
  } catch (err) {
    console.error('❌ Error in getSessions:', err);
    res.status(500).json({ error: err.message });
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
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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

    const session = await sessionService.getSessionById(sessionId, userId);
    await sessionService.terminateSession(sessionId, userId);

    if (session && session.sessionId !== currentSessionId) {
      socketServer.io.to(`session:${sessionId}`).emit('force-disconnect', {
        message: 'Your session was terminated from another device',
        terminatedBy: req.user.username,
        time: new Date().toLocaleString()
      });
    }

    res.json({
      success: true,
      message: 'Session terminated successfully'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};