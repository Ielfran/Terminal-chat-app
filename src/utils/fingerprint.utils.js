import FingerprintJS from '@fingerprintjs/fingerprintjs';

class FingerprintUtils {
  constructor()
  {
    this.fpPromise = null;
  }

  async init()
  {
    if (!this.fpPromise) {
      this.fpPromise = FingerprintJS.load();
    }
    return this.fpPromise;
  }

  async generateBrowserFingerprint()
  {
    try {
      const fp = await this.init();
      const result = await fp.get();

      return {
        visitorId: result.visitorId,
        components: result.components
      };
    } catch (error) {
      console.error('Error generating fingerprint:', error);
      return null;
    }
  }

  generateServerFingerprint(req)
  {
    const components = {
      userAgent: req.headers['user-agent'] || 'unknown',
      acceptLanguage: req.headers['accept-language'] || 'unknown',
      acceptEncoding: req.headers['accept-encoding'] || 'unknown',
      secChUa: req.headers['sec-ch-ua'] || 'unknown',
      
      ip: this.getClientIp(req),
      
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      
      platform: req.headers['sec-ch-ua-platform'] || 'unknown',
      mobile: req.headers['sec-ch-ua-mobile'] || 'unknown',
    };
    const fingerprint = this.hashData(components);
    
    return {
      fingerprint,
      components,
      confidence: this.calculateConfidence(components)
    };
  }

  async combineFingerprints(clientFingerprint, serverFingerprint)
  {
    const combined = {
      clientId: clientFingerprint?.visitorId,
      serverId: serverFingerprint?.fingerprint,
      
      finalId: clientFingerprint?.visitorId || serverFingerprint?.fingerprint,
      confidence: this.calculateCombinedConfidence(clientFingerprint, serverFingerprint)
    };

    return combined;
  }


  calculateConfidence(components)
  {
    let score = 0;
    
    // User agent is always available
    if (components.userAgent !== 'unknown') score += 20;
    
    // IP address is reliable
    if (components.ip !== 'unknown') score += 30;
    
    // Accept language is usually present
    if (components.acceptLanguage !== 'unknown') score += 15;
    
    // Modern browsers send these
    if (components.secChUa !== 'unknown') score += 20;
    if (components.platform !== 'unknown') score += 15;
    
    return Math.min(score, 100);
  }

  calculateCombinedConfidence(client, server)
  {
    let score = 0;
    if (client) score += 50;
    if (server) score += 30;
    
    if (client?.visitorId === server?.fingerprint) {
      score += 20;
    }

    return Math.min(score, 100);
  }

  hashData(data)
  {
    const str = JSON.stringify(data);
    let hash = 0;

    for(let i = 0; i < str.length; i++) {
      const char = str.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; //convert to 32 bit integer
    }

    return Math.abs(hash).toString(36);
  }

  getClientIp(req)
  {
    return req.headers['x-forwarded-for']?.split(',')[0] ||
           req.connection?.remoteAddress ||
           req.socket?.remoteAddress ||
           req.ip ||
           'unknown';
  }

  async isDeviceRecognized(userId, fingerprint, userRepository)
  {
    const user = await userRepository.findById(userId);

    if (!user || !user.knownDevices) {
      return false;
    }

    return user.knownDevices.some(device =>
      device.fingerprint === fingerprint && device.isTrusted
    );
  }

   calculateTrustScore(deviceHistory) {
    if (!deviceHistory || deviceHistory.length === 0) {
      return 0; // New device
    }
    
    let score = 0;
    
    // More visits = more trust
    score += Math.min(deviceHistory.length * 10, 50);
    
    // Recent activity increases trust
    const lastSeen = new Date(deviceHistory[0].lastSeen);
    const daysSinceLastSeen = Math.floor((Date.now() - lastSeen) / (1000 * 60 * 60 * 24));
    
    if (daysSinceLastSeen < 7) score += 20;
    else if (daysSinceLastSeen < 30) score += 10;
    
    // Successful logins increase trust
    const successCount = deviceHistory.filter(h => h.success).length;
    score += Math.min(successCount * 5, 30);
    
    return Math.min(score, 100);
  }
}

export default new FingerprintUtils();