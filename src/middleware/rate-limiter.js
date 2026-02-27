import { RateLimiterMemory } from 'rate-limiter-flexible';

const config = {
  connection: {
    perIp: { points: 5, duration: 60 },
    perUser: { points: 3, duration: 60 }
  },

  messaging: {
    perUser: { points: 60, duration: 60 },
    perIp: { points: 120, duration: 60 },
  },

  registration: {
    perIp: { points: 3, duration: 3600 }
  },

  login: {
    perUser: { points: 5, duration: 900 },
    perIp: { points: 10, duration: 900 }
  },

  bypassIPs: ['127.0.0.1' , '::1', 'localhost']
};

class RateLimiterMiddleware
{
  constructor()
  {
    this.limiters = new Map();
    this.penaltyBox = new Map();
    //this.violationCount = new Map();
    
    this.initHttpLimiters();

    this.initSocketLimiters();

    //this.initializeLimiters();

    setInterval(() => this.cleanupPenaltyBox(), 3600000);
  }

  initHttpLimiters()
  {
    this.limiters.set('login_ip', new RateLimiterMemory({
      points: 10,
      duration: 900,
      blockDuration: 1800
    }));

    this.limiters.set('login_user', new RateLimiterMemory({
      points: 5,
      duration: 900,
      blockDuration: 3600
    }));

    this.limiters.set('register_ip', new RateLimiterMemory({
      points: 3,
      duration: 3600,
      blockDuration: 7200
    }));

    this.limiters.set('api', new RateLimiterMemory({
      points: 100,
      duration: 60
    }));
  }

  initSocketLimiters()
  {
    this.limiters.set('socket_messages', new RateLimiterMemory({
      points: 60,
      duration: 60,
      blockDuration: 120
    }));

    this.limiters.set('socket_joins', new RateLimiterMemory({
      points: 10,
      duration: 60,
      blockDuration: 300
    }));

    this.limiters.set('socket_events', new RateLimiterMemory({
      points: 120,
      duration: 60
    }));
  }

  initializeLimiters()
  {

  }

  getClientIP(req)
  {
    return req.headers['x-forwarded-for']?.split(',')[0] ||
          req.connection?.remoteAddress ||
          req.socket?.remoteAddress ||
          'unknown';
  }

  isLocalhost(ip)
  {
    return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost' || ip.includes('::ffff:127.0.0.1');
  }

  isBypassed(ip)
  {
    return this.isLocalhost(ip) || config.bypassIPs.includes(ip);
  }

  cleanupPenaltyBox()
  {
    const now = Date.now();
    for (const [key, value] of this.penaltyBox.entries()) {
      if (value.until < now) {
        this.penaltyBox.delete(key);
      }
    }
  }

  httpLimiter(type) {
    return async (req, res, next) => {
      try {
        if (process.env.NODE_ENV === 'development' && this.isLocalhost(this.getClientIP(req))) {
          return next();
        }

        const ip = this.getClientIP(req);
        
        // Check penalty box
        const penalty = this.checkPenalty(ip);
        if (penalty) {
          const retryAfter = Math.ceil((penalty.until - Date.now()) / 1000);
          return res.status(429).json({
            error: 'RATE_LIMITED',
            message: `Too many requests. Please try again in ${retryAfter} seconds.`,
            retryAfter
          });
        }

        const limiter = this.limiters.get(type);
        if (!limiter) return next();

        // Consume point for IP
        const result = await limiter.consume(ip);

        // Add rate limit headers
        res.setHeader('X-RateLimit-Limit', limiter.points);
        res.setHeader('X-RateLimit-Remaining', result.remainingPoints);
        res.setHeader('X-RateLimit-Reset', Math.ceil(Date.now() / 1000 + result.msBeforeNext / 1000));

        next();
      } catch (error) {
        if (error.remainingPoints !== undefined) {
          this.addToPenaltyBox(this.getClientIP(req), 'HTTP rate limit exceeded', 1800000); // 30 mins
          
          return res.status(429).json({
            error: 'RATE_LIMITED',
            message: 'Too many requests. Please try again later.',
            retryAfter: Math.ceil(error.msBeforeNext / 1000)
          });
        }
        next(error);
      }
    };
  }

  checkPenalty(key)
  {
    const penalty = this.penaltyBox.get(key);
    if (penalty && penalty.until > Date.now()) {
      return penalty;
    }
    return null;
  }
// In rate-limiter.js - add debug logging to checkSocketLimiter
async checkSocketLimiter(socket, event, key)
{
  try {
    console.log(`Checking rate limit for ${socket.username} - ${event} (${key})`); // Debug log
    
    if (process.env.NODE_ENV === 'development' && 
        this.isLocalhost(socket.handshake.address)) {
      console.log('Localhost bypassed'); // Debug log
      return true;
    }

    const limiter = this.limiters.get(key);
    if (!limiter) {
      console.log(`No limiter found for key: ${key}`); // Debug log
      return true;
    }

    // Check user-specific limit
    const userKey = `user:${socket.userId}:${event}`;
    const ipKey = `ip:${socket.handshake.address}:${event}`;

    try {
      await Promise.all([
        limiter.consume(userKey),
        limiter.consume(ipKey)
      ]);
      console.log(`Rate limit OK for ${socket.username}`); // Debug log
      return true;
    } catch (error) {
      if (error.remainingPoints !== undefined) {
        console.log(`Rate limit exceeded for ${socket.username}`); // Debug log
        // Track violations
        this.addViolation(socket.userId || socket.handshake.address);

        socket.emit('error', {
          code: 'RATE_LIMITED',
          message: 'You are doing that too often. Please slow down.',
          retryAfter: Math.ceil(error.msBeforeNext / 1000)
        });
        return false;
      }
      throw error;
    }
  } catch (error) {
    console.error('Rate limiter error: ', error);
    return true;
  }
}
  async addViolation(key)
  {
    const violationKey = `violations:${key}`;
    const count = (this.penaltyBox.get(violationKey)?.count || 0) + 1;
    
    this.penaltyBox.set(violationKey, {
      count,
      until: Date.now() + 86400000
    });
    if (count >= 10) {
      this.addToPenaltyBox(key, 'Multiple violations', 86400000);
    }
  }

  async checkConnection(req, username = null)
  {

  }

  async checkMessage(ip, username)
  {

  }

  async checkRegistration(req)
  {

  }

  async checkLogin(req, username)
  {

  }

  async getUserStatus(userId, ip)
  {
    const status = {
      messages: {},
      joins: {},
      penalized: false
    };

    try {
      const msgLimiter = this.limiters.get('socket_messages');
      const msgUser = await msgLimiter?.get(`user:${userId}:send-message`);
      status.messages = {
        remaining: msgUser?.remainingPoints || 60,
        total: 60,
        resetIn: msgUser ? Math.ceil(msgUser.msBeforeNext / 1000) : 0
      };

      const joinLimiter = this.limiters.get('socket_joins');
      const joinUser = await joinLimiter?.get(`user:${userId}:join-chat`);
      status.joins = {
        remaining: joinUser?.remainingPoints || 10,
        total: 10,
        resetIn: joinUser ? Math.ceil(joinUser.msBeforeNext / 1000) : 0
      };
      status.penalized = !!this.checkPenalty(userId) || !!this.checkPenalty(ip);
    } catch (error) {
      console.log('Error getting user status:', error);
    }

    return status;
  }

  addToPenaltyBox(key, reason, duration = 3600000)
  {
    this.penaltyBox.set(key, {
      until: Date.now() + duration,
      reason
    });
  }

  async resetUser(username)
  {
    
  }


  getStats()
  {

  }
}


const rateLimiter = new RateLimiterMiddleware();
export default rateLimiter;