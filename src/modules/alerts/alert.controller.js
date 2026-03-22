// src/modules/alerts/alert.controller.js
import alertService from '../../services/alert.service.js';
import sessionService from '../sessions/session.service.js';
import sessionRepository from '../sessions/session.repository.js';
import userRepository from '../user/user.repository.js';
import tokenUtils from '../../utils/token.utils.js';

// Helper function to get alert icon (for client display)
const getAlertIcon = (type) => {
    const icons = {
        'NEW_DEVICE_LOGIN': '🆕',
        'SESSION_TERMINATED': '🔚',
        'FORCE_LOGOUT': '⚠️',
        'TOKEN_THEFT_DETECTED': '🚨',
        'SESSION_EXPIRING': '⏰',
        'SUSPICIOUS_ACTIVITY': '⚠️'
    };
    return icons[type] || '🔔';
};

// Helper function to get severity color
const getSeverityColor = (severity) => {
    const colors = {
        'CRITICAL': '🔴',
        'HIGH': '🟠',
        'MEDIUM': '🔵',
        'LOW': '🟢'
    };
    return colors[severity] || '⚪';
};

export const getAlertHistory = async (req, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit) || 20;
    
    const history = alertService.getAlertHistory(userId, limit);
    
    res.json({
      success: true,
      data: history,
      total: history.length,
      unread: history.filter(a => !a.read).length
    });
  } catch (error) {
    console.error('Error getting alert history:', error);
    res.status(500).json({ error: error.message });
  }
};

export const getUnreadAlerts = async (req, res) => {
  try {
    const userId = req.user.id;
    const history = alertService.getAlertHistory(userId, 50);
    const unread = history.filter(a => !a.read);
    
    res.json({
      success: true,
      data: unread,
      total: unread.length
    });
  } catch (error) {
    console.error('Error getting unread alerts:', error);
    res.status(500).json({ error: error.message });
  }
};

export const markAlertAsRead = async (req, res) => {
  try {
    const { alertId } = req.params;
    const userId = req.user.id;
    
    const success = alertService.markAsRead(userId, alertId);
    
    if (success) {
      res.json({
        success: true,
        message: 'Alert marked as read'
      });
    } else {
      res.status(404).json({ error: 'Alert not found' });
    }
  } catch (error) {
    console.error('Error marking alert as read:', error);
    res.status(500).json({ error: error.message });
  }
};

export const clearAlerts = async (req, res) => {
  try {
    const userId = req.user.id;
    alertService.clearAlerts(userId);
    
    res.json({
      success: true,
      message: 'All alerts cleared'
    });
  } catch (error) {
    console.error('Error clearing alerts:', error);
    res.status(500).json({ error: error.message });
  }
};

export const respondToAlert = async (req, res) => {
  try {
    const { alertId } = req.params;
    const { action } = req.body;
    const userId = req.user.id;
    const currentSessionId = req.session?.sessionId;
    
    // Get the alert from history
    const alerts = alertService.getAlertHistory(userId, 100);
    const alert = alerts.find(a => a.id === alertId);
    
    if (!alert) {
      return res.status(404).json({ error: 'Alert not found' });
    }
    
    // Mark alert as read
    alertService.markAsRead(userId, alertId);
    
    let result = { success: true };
    
    // Handle different actions
    switch (action) {
      case 'trust_device':
        // Trust the device from the alert
        if (alert.details && alert.details.sessionId) {
          const session = await sessionRepository.findById(alert.details.sessionId);
          if (session) {
            await userRepository.trustDevice(userId, session.fingerprint);
            await sessionRepository.updateTrustStatus(alert.details.sessionId, true);
            result.message = 'Device marked as trusted successfully';
          } else {
            result.message = 'Device will be trusted on next login';
          }
        } else {
          result.message = 'Device will be trusted on next login';
        }
        break;
        
      case 'block_device':
        // Block the device - terminate the session
        if (alert.details && alert.details.sessionId) {
          await sessionRepository.deactivate(alert.details.sessionId);
          result.message = 'Device blocked and session terminated';
        } else {
          result.message = 'Device blocked';
        }
        break;
        
      case 'extend_session':
        // Extend the current session
        try {
          if (currentSessionId) {
            const session = await sessionRepository.findById(currentSessionId);
            if (session && session.refreshToken) {
              const { accessToken: newAccessToken, refreshToken: newRefreshToken } = 
                tokenUtils.generateTokens(userId, currentSessionId, (session.tokenVersion || 0) + 1);
              
              await sessionRepository.updateTokens(currentSessionId, newAccessToken, newRefreshToken);
              result.message = 'Session extended by 15 minutes';
              result.newAccessToken = newAccessToken;
              result.newRefreshToken = newRefreshToken;
            } else {
              result.message = 'Could not extend session';
            }
          } else {
            result.message = 'Could not extend session';
          }
        } catch (err) {
          result.message = 'Session extension failed';
          result.error = err.message;
        }
        break;
        
      case 'acknowledge':
        result.message = 'Alert acknowledged. Thank you for confirming.';
        break;
        
      case 'dismiss':
        result.message = 'Alert dismissed';
        break;
        
      case 'reset_password':
        result.message = 'Password reset initiated. Please check your email.';
        result.action = 'check_email';
        break;
        
      case 'secure_account':
        // Force logout all sessions
        const terminatedCount = await sessionService.logoutAll(userId, currentSessionId);
        result.message = `All ${terminatedCount} sessions terminated. Please login again.`;
        result.action = 'force_relogin';
        break;
        
      case 'review_activity':
        result.message = 'Reviewing activity...';
        result.activity = {
          alertId: alert.id,
          type: alert.type,
          details: alert.details,
          timestamp: alert.timestamp
        };
        break;
        
      default:
        result.message = 'Alert acknowledged';
    }
    
    // Log the action
    console.log(`🔔 Alert ${alertId}: User ${userId} performed action "${action}"`);
    
    res.json(result);
    
  } catch (error) {
    console.error('Error responding to alert:', error);
    res.status(500).json({ error: error.message });
  }
};

export const respondToAlertByType = async (req, res) => {
  try {
    const { alertType } = req.params;
    const { action } = req.body;
    const userId = req.user.id;
    
    // Find the most recent unread alert of this type
    const alerts = alertService.getAlertHistory(userId, 50);
    const alert = alerts.find(a => a.type === alertType && !a.read);
    
    if (!alert) {
      return res.status(404).json({ error: `No unread alert of type ${alertType} found` });
    }
    
    // Forward to respondToAlert
    req.params.alertId = alert.id;
    return respondToAlert(req, res);
    
  } catch (error) {
    console.error('Error responding to alert by type:', error);
    res.status(500).json({ error: error.message });
  }
};

export const getAlertStats = async (req, res) => {
  try {
    const userId = req.user.id;
    const history = alertService.getAlertHistory(userId, 1000);
    
    const stats = {
      total: history.length,
      unread: history.filter(a => !a.read).length,
      byType: {},
      bySeverity: {
        CRITICAL: 0,
        HIGH: 0,
        MEDIUM: 0,
        LOW: 0
      },
      last7Days: 0,
      last24Hours: 0
    };
    
    const now = Date.now();
    const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
    const twentyFourHoursAgo = now - 24 * 60 * 60 * 1000;
    
    history.forEach(alert => {
      // Count by type
      stats.byType[alert.type] = (stats.byType[alert.type] || 0) + 1;
      
      // Count by severity
      if (stats.bySeverity[alert.severity] !== undefined) {
        stats.bySeverity[alert.severity]++;
      }
      
      // Count recent alerts
      const alertTime = new Date(alert.timestamp).getTime();
      if (alertTime > sevenDaysAgo) stats.last7Days++;
      if (alertTime > twentyFourHoursAgo) stats.last24Hours++;
    });
    
    res.json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Error getting alert stats:', error);
    res.status(500).json({ error: error.message });
  }
};

// Default export for backward compatibility
const alertController = {
  getAlertHistory,
  getUnreadAlerts,
  markAlertAsRead,
  clearAlerts,
  respondToAlert,
  respondToAlertByType,
  getAlertStats
};

export default alertController;