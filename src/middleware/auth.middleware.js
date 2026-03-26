// src/middleware/auth.middleware.js
import sessionService from '../modules/sessions/session.service.js';
import tokenUtils from '../utils/token.utils.js';
import userRepository from '../modules/user/user.repository.js';

export const requireAuth = async (req, res, next) => {
  try {
    const token = tokenUtils.extractTokenFromHeader(req);

    if (!token) {
      return res.status(401).json({
        error: 'Authentication required',
        code: 'NO_TOKEN'
      });
    }

    const sessionData = await sessionService.validateAccessToken(token);

    // FIX Bug 5: look up username so req.user.username is always available.
    // session.controller.js (forceLogoutSession) and auth.controller.js
    // (terminateSession) both reference req.user.username, which was always
    // undefined because the old code only set req.user = { id }.
    const user = await userRepository.findById(sessionData.userId);

    req.user = {
      id:       sessionData.userId,
      username: user?.username || null,
    };

    req.session = {
      sessionId:  sessionData.session.sessionId,
      deviceInfo: sessionData.session.deviceInfo,
      lastActive: sessionData.session.lastActive,
      expiresAt:  sessionData.session.expiresAt
    };

    next();
  } catch (error) {
    if (error.message.includes('expires')) {
      return res.status(401).json({
        error: 'Token expired',
        code: 'TOKEN_EXPIRED'
      });
    }

    return res.status(401).json({
      error: error.message,
      code: 'INVALID_TOKEN'
    });
  }
};

export const optionalAuth = async (req, res, next) => {
  try {
    const token = tokenUtils.extractTokenFromHeader(req);

    if (token) {
      const sessionData = await sessionService.validateAccessToken(token);
      const user        = await userRepository.findById(sessionData.userId);
      req.user    = { id: sessionData.userId, username: user?.username || null };
      req.session = { sessionId: sessionData.session.sessionId };
    }
  } catch (error) {
    // optional — swallow errors
  }
  next();
};

export const checkSessionExpiry = async (req, res, next) => {
  if (req.session && req.session.expiresAt) {
    const expiryTime = new Date(req.session.expiresAt).getTime();
    const now        = Date.now();
    const timeLeft   = expiryTime - now;

    if (timeLeft < 5 * 60 * 1000 && timeLeft > 0) {
      res.setHeader('X-Session-Expiring-In', Math.ceil(timeLeft / 1000));
    }
  }
  next();
};