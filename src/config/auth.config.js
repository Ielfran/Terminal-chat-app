const authConfig = {
  accessToken: {
    secret: process.env.JWT_SECRET || 'secret-access',
    expiresIn: '15m',
    algorithm: 'HS256'
  },

  refreshToken: {
    secret: process.env.JWT_REFRESH_SECRET || 'secret-refresh',
    expiresIn: '7d',
    algorithm: 'HS256'
  },

  session: {
    maxConcurrent: 5,
    extendOnActivity: true,
    cleanupInterval: 3600000
  }
};

export default authConfig;