const UserSchema = {
  username: { type: 'string', required: true, unique: true},
  password: { type: 'string', required: true},
  createdAt: { type: 'date', default: new Date()},

  publicKey: { type: 'string' },
  keyFingerprint: { type: 'string' },
  keyUpdatedAt: { type: 'date' },

  knownDevices : [{
      fingerprint: { type: 'string', required: true },
    firstSeen: { type: 'date', default: new Date() },
    lastSeen: { type: 'date', default: new Date() },
    visitCount: { type: 'number', default: 1 },
    isTrusted: { type: 'boolean', default: false },
    trustedAt: { type: 'date' },
    deviceInfo: {
      type: { type: 'string' },
      os: { type: 'string' },
      browser: { type: 'string' },
      model: { type: 'string' }
    },
    locations: [{
      ip: { type: 'string' },
      city: { type: 'string' },
      country: { type: 'string' },
      timestamp: { type: 'date' }
    }]
  }],

  securitySettings: {
    alertOnNewDevice: { type: 'boolean', default: true },
    require2FAOnNewDevice: { type: 'boolean', default: false },
    maxTrustedDevices: { type: 'number', default: 10 }
  }
};

/* this defines the nature of the data and how it should be, just the data nothing else */

class User
{
  static validate (userData)
  {
    if (!userData.username || typeof userData.username !== 'string') {
      throw new Error('Username is required and must be a string');
    }
    if (!userData.password || typeof userData.password !== 'string') {
      throw new Error('Password is required and must be a string');
    }
    if (userData.password.length < 6) {
      throw new Error('Password must be at least 6 characters');
    }
    return true;
  }
}

export default User;