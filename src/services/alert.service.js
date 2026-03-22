// src/services/alert.service.js
import socketServer from '../config/socket.js';
import deviceUtils from '../utils/device.utils.js';

class AlertService {
  constructor() {
    this.alertHistory = new Map(); // Store alerts per user
    this.maxHistory = 50; // Keep last 50 alerts per user
  }

  /**
   * Send alert to a specific user
   */
  sendToUser(userId, alert) {
    if (!socketServer || !socketServer.io) {
      console.log('⚠️ WebSocket server not ready, alert not sent');
      return false;
    }

    const alertWithTimestamp = {
      ...alert,
      id: this.generateAlertId(),
      timestamp: new Date().toISOString(),
      read: false
    };

    // Store in history
    this.storeAlert(userId, alertWithTimestamp);

    // Send to all user's connected devices
    socketServer.io.to(`user:${userId}`).emit('security-alert', alertWithTimestamp);
    
    console.log(`🔔 Alert sent to user ${userId}: ${alert.type}`);
    return true;
  }

  /**
   * Send alert to a specific session
   */
  sendToSession(sessionId, alert) {
    if (!socketServer || !socketServer.io) {
      return false;
    }

    const alertWithTimestamp = {
      ...alert,
      id: this.generateAlertId(),
      timestamp: new Date().toISOString()
    };

    socketServer.io.to(`session:${sessionId}`).emit('security-alert', alertWithTimestamp);
    return true;
  }

  /**
   * Generate unique alert ID
   */
  generateAlertId() {
    return `alert_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Store alert in history
   */
  storeAlert(userId, alert) {
    if (!this.alertHistory.has(userId)) {
      this.alertHistory.set(userId, []);
    }
    
    const history = this.alertHistory.get(userId);
    history.unshift(alert); // Add to beginning
    
    // Keep only last N alerts
    if (history.length > this.maxHistory) {
      history.pop();
    }
  }

  /**
   * Get alert history for a user
   */
  getAlertHistory(userId, limit = 20) {
    const history = this.alertHistory.get(userId) || [];
    return history.slice(0, limit);
  }

  /**
   * Mark alert as read
   */
  markAsRead(userId, alertId) {
    const history = this.alertHistory.get(userId) || [];
    const alert = history.find(a => a.id === alertId);
    if (alert) {
      alert.read = true;
      return true;
    }
    return false;
  }

  /**
   * Clear all alerts for a user
   */
  clearAlerts(userId) {
    this.alertHistory.delete(userId);
  }

  // ============= ALERT TEMPLATES =============

  /**
   * New device login alert
   */
  newDeviceAlert(user, deviceInfo, location, trustScore = 0) {
    const isHighRisk = trustScore < 30;
    
    return {
      type: 'NEW_DEVICE_LOGIN',
      severity: isHighRisk ? 'HIGH' : 'MEDIUM',
      title: isHighRisk ? '⚠️ New Device Login - High Risk' : '🆕 New Device Login',
      message: `A new device logged into your account`,
      details: {
        device: deviceUtils.getDeviceSummary(deviceInfo),
        os: deviceInfo.fullOs,
        browser: deviceInfo.fullBrowser,
        location: `${location.city}, ${location.country}`,
        flag: location.countryCode,
        ip: location.ip,
        time: new Date().toISOString(),
        trustScore: trustScore,
        isHighRisk: isHighRisk
      },
      actions: [
        { id: 'trust', label: '✅ Trust this device', action: 'trust_device' },
        { id: 'block', label: '❌ Block this device', action: 'block_device', severity: 'danger' }
      ],
      requiresAction: true
    };
  }

  /**
   * Session terminated alert
   */
  sessionTerminatedAlert(terminatedSession, terminatedBy, reason = 'User action') {
    return {
      type: 'SESSION_TERMINATED',
      severity: 'MEDIUM',
      title: '🔚 Session Terminated',
      message: `Your session was terminated`,
      details: {
        device: terminatedSession.deviceInfo ? 
          `${terminatedSession.deviceInfo.browser} on ${terminatedSession.deviceInfo.os}` : 
          'Unknown device',
        location: terminatedSession.location ? 
          `${terminatedSession.location.city}, ${terminatedSession.location.country}` : 
          'Unknown location',
        terminatedBy: terminatedBy,
        reason: reason,
        time: new Date().toISOString(),
        sessionId: terminatedSession.sessionId
      },
      actions: [],
      requiresAction: false
    };
  }

  /**
   * Force logout alert
   */
  forceLogoutAlert(session, forcedBy, reason) {
    const isAdmin = forcedBy !== 'system';
    
    return {
      type: 'FORCE_LOGOUT',
      severity: 'HIGH',
      title: '⚠️ Force Logout',
      message: `Your session was force logged out`,
      details: {
        device: session.deviceInfo ? 
          `${session.deviceInfo.browser} on ${session.deviceInfo.os}` : 
          'Unknown device',
        location: session.location ? 
          `${session.location.city}, ${session.location.country}` : 
          'Unknown location',
        forcedBy: forcedBy,
        reason: reason,
        isAdmin: isAdmin,
        time: new Date().toISOString(),
        sessionId: session.sessionId
      },
      actions: isAdmin ? [] : [{ id: 'acknowledge', label: '✅ I understand', action: 'acknowledge' }],
      requiresAction: !isAdmin
    };
  }

  /**
   * Token theft alert (CRITICAL)
   */
  tokenTheftAlert(userId, session) {
    return {
      type: 'TOKEN_THEFT_DETECTED',
      severity: 'CRITICAL',
      title: '🚨 CRITICAL SECURITY ALERT',
      message: `⚠️ Your account may be compromised!`,
      details: {
        device: session.deviceInfo ? 
          `${session.deviceInfo.browser} on ${session.deviceInfo.os}` : 
          'Unknown device',
        location: session.location ? 
          `${session.location.city}, ${session.location.country}` : 
          'Unknown location',
        timestamp: new Date().toISOString(),
        action: 'All sessions have been terminated for your security'
      },
      actions: [
        { id: 'reset_password', label: '🔐 Reset Password Now', action: 'reset_password', severity: 'danger' },
        { id: 'contact_support', label: '📞 Contact Support', action: 'contact_support' }
      ],
      requiresAction: true,
      critical: true
    };
  }

  /**
   * Session expiring soon alert
   */
  sessionExpiringAlert(session, minutesLeft) {
    return {
      type: 'SESSION_EXPIRING',
      severity: 'LOW',
      title: '⏰ Session Expiring Soon',
      message: `Your session will expire in ${minutesLeft} minutes`,
      details: {
        device: session.deviceInfo ? 
          `${session.deviceInfo.browser} on ${session.deviceInfo.os}` : 
          'Current device',
        expiresAt: session.expiresAt,
        minutesLeft: minutesLeft
      },
      actions: [
        { id: 'extend', label: '🔄 Extend Session', action: 'extend_session' },
        { id: 'dismiss', label: '❌ Dismiss', action: 'dismiss' }
      ],
      requiresAction: true,
      expiresIn: 60000 // Alert expires after 1 minute
    };
  }

  /**
   * Suspicious activity alert
   */
  suspiciousActivityAlert(activity) {
    return {
      type: 'SUSPICIOUS_ACTIVITY',
      severity: 'HIGH',
      title: '⚠️ Suspicious Activity Detected',
      message: `Unusual activity detected on your account`,
      details: {
        activity: activity.reasons,
        riskScore: activity.riskScore,
        location: activity.location,
        device: activity.deviceInfo,
        time: new Date().toISOString()
      },
      actions: [
        { id: 'review', label: '🔍 Review Activity', action: 'review_activity' },
        { id: 'secure', label: '🔒 Secure Account', action: 'secure_account', severity: 'danger' }
      ],
      requiresAction: true
    };
  }
}

export default new AlertService();