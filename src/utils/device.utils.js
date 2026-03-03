// src/utils/device.utils.js
import { UAParser } from 'ua-parser-js';

class DeviceUtils {
  parseUserAgent(userAgent) {
    if (!userAgent) {
      return {
        type: 'unknown',
        os: 'unknown',
        browser: 'unknown',
        model: 'unknown',
        vendor: 'unknown'
      };
    }

    try {
      const parser = new UAParser(userAgent);
      const result = parser.getResult();

      return {
        type: this.getDeviceType(result),
        os: `${result.os.name || 'unknown'} ${result.os.version || ''}`.trim(),
        browser: `${result.browser.name || 'unknown'} ${result.browser.version || ''}`.trim(),
        model: result.device.model || 'desktop',
        vendor: result.device.vendor || 'unknown'
      };
    } catch (error) {
      console.error('Error parsing user agent:', error);
      return {
        type: 'unknown',
        os: 'unknown',
        browser: 'unknown',
        model: 'unknown',
        vendor: 'unknown'
      };
    }
  }

  getDeviceType(result) {
    if (result.device.type) return result.device.type;
    if (result.os.name?.toLowerCase().includes('android')) return 'mobile';
    if (result.os.name?.toLowerCase().includes('ios')) return 'mobile';
    if (result.os.name?.toLowerCase().includes('windows')) return 'desktop';
    if (result.os.name?.toLowerCase().includes('mac')) return 'desktop';
    if (result.os.name?.toLowerCase().includes('linux')) return 'desktop';
    return 'unknown';
  }

  getClientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0] ||
           req.connection?.remoteAddress ||
           req.socket?.remoteAddress ||
           req.ip ||
           'unknown';
  }

  generateFingerprint(req) {
    const userAgent = req.headers['user-agent'] || 'unknown';
    const ip = this.getClientIp(req);
    const acceptLanguage = req.headers['accept-language'] || 'unknown';
    const acceptEncoding = req.headers['accept-encoding'] || 'unknown';
    
    // Create a simple fingerprint from available data
    const data = `${userAgent}|${ip}|${acceptLanguage}|${acceptEncoding}`;
    
    // Simple hash function (you can use crypto for better hashing)
    let hash = 0;
    for (let i = 0; i < data.length; i++) {
      const char = data.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    
    return Math.abs(hash).toString(36);
  }
}

export default new DeviceUtils();