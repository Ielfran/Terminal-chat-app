// src/utils/device.utils.js
import { UAParser } from 'ua-parser-js';

class DeviceUtils {
  /**
   * Parse user agent string to extract device information
   * @param {string} userAgentString - The user agent string from request headers
   * @returns {Object} Detailed device information
   */
  parseUserAgent(userAgentString) {
    if (!userAgentString) {
      return {
        type: 'unknown',
        os: 'unknown',
        osVersion: 'unknown',
        browser: 'unknown',
        browserVersion: 'unknown',
        model: 'unknown',
        vendor: 'unknown',
        isMobile: false,
        isTablet: false,
        isDesktop: true,
        userAgent: 'unknown'
      };
    }

    try {
      const parser = new UAParser(userAgentString);
      const result = parser.getResult();

      // Determine device type with more precision
      const isMobile = result.device.type === 'mobile' || 
                      result.os.name?.toLowerCase().includes('ios') ||
                      result.os.name?.toLowerCase().includes('android') ||
                      /mobile/i.test(userAgentString);
      
      const isTablet = result.device.type === 'tablet' ||
                       (result.os.name?.toLowerCase().includes('android') && !/mobile/i.test(userAgentString)) ||
                       result.device.model?.toLowerCase().includes('ipad');
      
      const isDesktop = !isMobile && !isTablet;

      // Get OS info with version
      const osFamily = result.os.name || 'unknown';
      const osVersion = result.os.version ? 
        `${result.os.version}` : 'unknown';

      // Get browser info with version
      const browserFamily = result.browser.name || 'unknown';
      const browserVersion = result.browser.version ? 
        `${result.browser.version}` : 'unknown';

      // Get device model
      let deviceModel = 'Desktop';
      if (result.device.model && result.device.model !== 'desktop') {
        deviceModel = result.device.model;
      } else if (isMobile) {
        deviceModel = osFamily?.toLowerCase().includes('ios') ? 'iPhone' : 'Android Device';
      }

      return {
        // Type info
        type: isTablet ? 'tablet' : (isMobile ? 'mobile' : 'desktop'),
        isMobile,
        isTablet,
        isDesktop,
        
        // OS info
        os: osFamily,
        osVersion: osVersion,
        fullOs: `${osFamily} ${osVersion}`.trim(),
        
        // Browser info
        browser: browserFamily,
        browserVersion: browserVersion,
        fullBrowser: `${browserFamily} ${browserVersion}`.trim(),
        
        // Device info
        model: deviceModel,
        vendor: result.device.vendor || (osFamily?.toLowerCase().includes('apple') ? 'Apple' : 'unknown'),
        
        // Raw data
        userAgent: userAgentString,
        raw: result // For debugging if needed
      };
    } catch (error) {
      console.error('Error parsing user agent:', error);
      return {
        type: 'unknown',
        os: 'unknown',
        osVersion: 'unknown',
        browser: 'unknown',
        browserVersion: 'unknown',
        model: 'unknown',
        vendor: 'unknown',
        isMobile: false,
        isTablet: false,
        isDesktop: true,
        userAgent: userAgentString
      };
    }
  }

  /**
   * Get appropriate icon for device type
   * @param {Object} deviceInfo - Device info object from parseUserAgent
   * @returns {string} Emoji icon
   */
  getDeviceIcon(deviceInfo) {
    if (!deviceInfo) return '💻';
    
    if (deviceInfo.isTablet) return '📟';
    if (deviceInfo.isMobile) return '📱';
    
    // Desktop icons based on OS
    const os = deviceInfo.os?.toLowerCase() || '';
    if (os.includes('mac') || os.includes('ios')) return '💻';
    if (os.includes('windows')) return '🖥️';
    if (os.includes('linux')) return '🐧';
    
    return '💻';
  }

  /**
   * Format device name for display
   * @param {Object} deviceInfo - Device info object from parseUserAgent
   * @returns {string} Formatted device name
   */
  formatDeviceName(deviceInfo) {
    if (!deviceInfo) return 'Unknown Device';
    
    if (deviceInfo.type === 'desktop') {
      return `${deviceInfo.fullOs || deviceInfo.os} · ${deviceInfo.fullBrowser || deviceInfo.browser}`;
    } else {
      const model = deviceInfo.model !== 'Desktop' ? deviceInfo.model : deviceInfo.type;
      return `${model} · ${deviceInfo.fullBrowser || deviceInfo.browser}`;
    }
  }

  /**
   * Get device type from parsed result
   * @param {Object} result - UAParser result
   * @returns {string} Device type
   */
  getDeviceType(result) {
    if (result.device.type) return result.device.type;
    if (result.os.name?.toLowerCase().includes('android')) return 'mobile';
    if (result.os.name?.toLowerCase().includes('ios')) return 'mobile';
    if (result.os.name?.toLowerCase().includes('windows')) return 'desktop';
    if (result.os.name?.toLowerCase().includes('mac')) return 'desktop';
    if (result.os.name?.toLowerCase().includes('linux')) return 'desktop';
    return 'unknown';
  }

  /**
   * Get client IP address from request
   * @param {Object} req - Express request object
   * @returns {string} IP address
   */
  getClientIp(req) {
    return req.headers['x-forwarded-for']?.split(',')[0] ||
           req.connection?.remoteAddress ||
           req.socket?.remoteAddress ||
           req.ip ||
           'unknown';
  }

  /**
   * Generate a fingerprint for the device
   * @param {Object} req - Express request object
   * @returns {string} Device fingerprint
   */
  generateFingerprint(req) {
    const userAgent = req.headers['user-agent'] || 'unknown';
    const ip = this.getClientIp(req);
    const acceptLanguage = req.headers['accept-language'] || 'unknown';
    const acceptEncoding = req.headers['accept-encoding'] || 'unknown';
    const secChUa = req.headers['sec-ch-ua'] || 'unknown';
    
    // Create a fingerprint from available data
    const data = `${userAgent}|${ip}|${acceptLanguage}|${acceptEncoding}|${secChUa}`;
    
    // Simple hash function
    let hash = 0;
    for (let i = 0; i < data.length; i++) {
      const char = data.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // Convert to 32-bit integer
    }
    
    return Math.abs(hash).toString(36);
  }

  /**
   * Get a summary of device info for logging
   * @param {Object} deviceInfo - Device info object from parseUserAgent
   * @returns {string} Summary string
   */
  getDeviceSummary(deviceInfo) {
    if (!deviceInfo) return 'Unknown Device';
    
    const icon = this.getDeviceIcon(deviceInfo);
    const name = this.formatDeviceName(deviceInfo);
    return `${icon} ${name}`;
  }

  /**
   * Check if device is likely a bot/crawler
   * @param {string} userAgent - User agent string
   * @returns {boolean} True if bot
   */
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

  /**
   * Format session for display in terminal
   * @param {Object} session - Session object with deviceInfo
   * @param {boolean} isCurrent - Whether this is current session
   * @returns {string} Formatted session string
   */
  formatSessionForDisplay(session, isCurrent = false) {
    const deviceInfo = session.deviceInfo || {};
    const icon = this.getDeviceIcon(deviceInfo);
    const name = this.formatDeviceName(deviceInfo);
    const current = isCurrent ? ' (CURRENT) ' : '';
    const location = session.location?.formatted || 'Unknown Location';
    const flag = session.location?.flag || '🏳️';
    const loggedInAgo = session.loggedInAgo || 'Unknown';
    const lastActiveAgo = session.lastActiveAgo || 'Unknown';
    const trusted = session.isTrusted ? '✓ Trusted' : '⚠️ New device';
    
    return `
${icon} ${name}${current}
   • Location: ${location} ${flag}
   • Logged in: ${loggedInAgo}
   • Last active: ${lastActiveAgo}
   • Session ID: ${session.sessionId?.substring(0, 8)}...
   • Status: ${trusted}`;
  }
}

export default new DeviceUtils();