import jwt from 'jsonwebtoken';
import authConfig from '../config/auth.config.js';
import crypto from 'crypto';

class TokenUtils
{
  generateSessionId()
  {
    return `sess_${crypto.randomBytes(16).toString('hex')}`;
  }

  generateTokens(userId, sessionId, version = 1)
  {
    const accessToken = jwt.sign(
      {
        userId,
        sessionId,
        type: 'access',
        version
      },
      authConfig.accessToken.secret,  // Use config
      {
        expiresIn: authConfig.accessToken.expiresIn,
        algorithm: authConfig.accessToken.algorithm
      }
    );

    const refreshToken = jwt.sign(
      {
        userId,
        sessionId,
        type: 'refresh',
        version
      },
      authConfig.refreshToken.secret,  // Use config
      {
        expiresIn: authConfig.refreshToken.expiresIn,
        algorithm: authConfig.refreshToken.algorithm,
      }
    );
    return { accessToken, refreshToken };
  }

  verifyAccessToken(token)
  {
    try {
      const decoded = jwt.verify(token, authConfig.accessToken.secret);
      if (decoded.type !== 'access') throw new Error('Invalid token type');
      return decoded;
    } catch (error) {
      throw new Error('Invalid or expired access token');
    }
  }

  isBot(userAgent) {
      if (!userAgent) return false;
      
      const botPatterns = [
          'bot', 'crawler', 'spider', 'scraper', 'curl',
          'wget', 'python', 'java', 'node', 'go-http',
          'headless', 'phantom', 'selenium', 'puppet'
      ];
      
      const ua = userAgent.toLowerCase();
      return botPatterns.some(pattern => ua.includes(pattern));
  }
  verifyTokenVersion(token, expectedVersion)
  {
    try {
      const decoded = this.verifyAccessToken(token);
      if (decoded.version !== expectedVersion) {
        throw new Error('Token version mismatch');
      }
      return decoded;
    } catch (error) {
      throw new Error('Invalid token version');
    }
  }

  verifyRefreshToken(token)
  {
    try {
      const decoded = jwt.verify(token, authConfig.refreshToken.secret);
      if (decoded.type !== 'refresh') throw new Error('Invalid token type');
      return decoded;
    } catch (error) {
      throw new Error('Invalid or expired refresh token');
    }
  } 

  // Add this method for legacy token verification
  verifyLegacyToken(token)
  {
    try {
      const decoded = jwt.verify(token, authConfig.accessToken.secret);
      return decoded;
    } catch (error) {
      throw new Error('Invalid or expired token');
    }
  }

  extractTokenFromHeader(req)
  {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;

    const parts = authHeader.split(' ');

    if (parts.length !== 2 || parts[0] !== 'Bearer') return null;

    return parts[1];
  }

  calculateExpiry(duration)
  {
    const now = new Date();
    if (duration.endsWith('m')) {
      const minutes = parseInt(duration);
      return new Date(now.getTime() + minutes * 60000);
    } else if (duration.endsWith('h')) {
      const hours = parseInt(duration);
      return new Date(now.getTime() + hours * 3600000)
    } else if (duration.endsWith('d')) {
      const days = parseInt(duration);
      return new Date(now.getTime() + days * 86400000);
    }
    return new Date(now.getTime() + 7 * 864000000);
  }
}

export default new TokenUtils();