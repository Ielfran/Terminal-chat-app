import sessionService from '../modules/sessions/session.service.js';
import tokenUtils from '../utils/token.utils.js';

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

    req.user = { id: sessionData.userId };
    req.session = {
      sessionId: sessionData.session.sessionId,
      deviceInfo: sessionData.session.deviceInfo,
      lastActive: sessionData.session.lastActive,
      expiresAt: sessionData.session.expiresAt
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
      req.user = { id: sessionData.userId };
      req.session = { sessionId: sessionData.session.sessionId };
    }
  } catch (error) {

  }
  next();
};

export const checkSessionExpiry = async (req, res, next) => {
  if (req.session && req.session.expiresAt) {
    const expiryTime = new Date(req.session.expiresAt).getTime();
    const now = Date.now();
    const timeLeft = expiryTime - now;

    if (timeLeft < 5 * 60 * 1000 && timeLeft > 0) {
      res.setHeader('X-Session-Expiring-In', Math.ceil(timeLeft/1000));
    }
  }
  next();
};