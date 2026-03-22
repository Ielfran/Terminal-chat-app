import db from '../../config/db.js'; // Make sure path is correct
import { ObjectId } from 'mongodb';

class SessionRepository
{
  constructor()
  {
    this.collection = () => {
      // Log the current db state for debugging
      console.log('🔍 Accessing database. Current state:', {
        hasDb: !!db,
        hasDbProperty: !!db?.db,
        isConnected: db?.isConnected?.() || false
      });

      if (!db.db) {
        console.error('❌ Database not connected. Full db object:', db);
        throw new Error('Database not connected');
      }
      return db.db.collection('sessions');
    };
  }

  
  // In session.repository.js - update the create method
  async create(sessionData) {
    try {
      console.log('📝 Creating session in database...');

      const session = {
        ...sessionData,
        deviceInfo: {
          type: sessionData.deviceInfo?.type || 'unknown',
          os: sessionData.deviceInfo?.os || 'unknown',
          osVersion: sessionData.deviceInfo?.osVersion || 'unknown',
          browser: sessionData.deviceInfo?.browser || 'unknown',
          browserVersion: sessionData.deviceInfo?.browserVersion || 'unknown',
          model: sessionData.deviceInfo?.model || 'unknown',
          vendor: sessionData.deviceInfo?.vendor || 'unknown',
          isMobile: sessionData.deviceInfo?.isMobile || false,
          isTablet: sessionData.deviceInfo?.isTablet || false,
          isDesktop: sessionData.deviceInfo?.isDesktop || true,
        },

        location: {
          country: sessionData.location?.country || 'unknown',
          countryCode: sessionData.location?.countryCode || 'unknown',
          city: sessionData.location?.city || 'unknown',
          region: sessionData.location?.region || 'unknown',
          timezone: sessionData.location?.timezone || 'unknown',
          latitude: sessionData.location?.latitude || null,
          longitude: sessionData.location?.longitude || null,
        },

        ipAddress: sessionData.ipAddress || 'unknown',
        ipType: sessionData.ipType || 'unknown',

        createdAt: new Date(),
        lastActive: new Date(),
        expiresAt: sessionData.expiresAt,

        isActive: true,
        isValid: true,

        isTrusted: false,
        trustScore: 0,
        firstSeen: new Date(),
        visitCount: 1,

        // 🔄 Token tracking fields
        tokenVersion: sessionData.tokenVersion || 1,  // Track token version
        lastTokenRefresh: new Date(),  // Last time token was refreshed
        refreshCount: 0,  // How many times this session has been refreshed
      };

      const result = await this.collection().insertOne(session);
      console.log('✅ Session created with ID:', result.insertedId);
      return {
        _id: result.insertedId,
        ...sessionData
      };
    } catch (error) {
      console.error('❌ Error creating session:', error);
      throw new Error('Failed to create session');
    }
  }


  async findActiveByUserWithDetails(userId)
  {
    try {
      console.log('Finding active sessions for user:', userId);

      const sessions = await this.collection()
        .find({
          userId: new ObjectId(userId),
          isActive: true,
          expiresAt: { $gt: new Date() }
        })
        .sort({ lastActive: -1 })
        .toArray();

      console.log(`Found ${sessions.length} active sessions`);
      return sessions;
    } catch (error) {
      console.error('Error finding user sessions:', error);
      return [];
    }
  }

  async findByIdWithDetails(sessionId)
  {
    try {
      return await this.collection().findOne({ sessionId });
    } catch (error) {
      console.error('Error finding session by ID:', error);
      return null;
    }
  }

  async findByAccessToken(accessToken)
  {
    try {
      return await this.collection().findOne({
        accessToken,
        isActive: true,
        expiresAt: { $gt: new Date() }
      });
    } catch (error) {
      console.error('Error finding session by token: ', error);
      return null;
    }
  }

  async findByRefreshToken(refreshToken)
  {
    try {
      return await this.collection().findOne({
        refreshToken,
        isActive: true,
      });
    } catch (error) {
      console.error('Error finding session by refresh token: ', error);
      return null;
    }
  }

  async findActiveByUser(userId)
  {
    try {
      return await this.collection()
        .find({
          userId: new ObjectId(userId),
          isActive: true,
          expiresAt: { $gt: new Date() }
        })
        .sort({ lastActive: -1 })
        .toArray();
    } catch (error) {
      console.error('Error finding user sessions: ', error);
      return [];
    }
  }

  async countActiveByUser(userId)
  {
    try {
      const count = await this.collection().countDocuments({
        userId: new ObjectId(userId),
        isActive: true,
        expiresAt: { $gt: new Date() }
      });
      console.log(`📊 Active sessions for user ${userId}: ${count}`);
      return count;
    } catch (error) {
      console.error('Error counting user sessions:', error);
      return 0;
    }
  }

  async updateActivity(sessionId)
  {
    try {
      return await this.collection().updateOne(
        { sessionId },
        {
          $set: {
            lastActive: new Date()
          }
        }
      );
    } catch (error) {
      console.error('Error updating session activity:', error);
      return false;
    }
  }

  async deactivate(sessionId)
  {
    try {
      await this.collection().updateOne(
        {sessionId},
        {
          $set: {
            isActive: false,
            isValid: false
          }
        }
      );
      return true;
    } catch (error) {
      console.error('Error deactivating session:', error);
      return false;
    }
  }

  async deactivateAllByUser(userId, excludeSessionId = null)
  {
    try {
      const query = {
        userId: new ObjectId(userId),
        isActive: true
      };

      if (excludeSessionId) {
        query.sessionId = { $ne: excludeSessionId };
      }

      const result = await this.collection().updateMany(
        query,
        {
          $set: {
            isActive: false,
            isValid: false
          }
        }
      );
      return result.modifiedCount;
    } catch (error) {
      console.error('Error deactivating user sessions:', error);
      return 0;
    }
  }

  async updateTrustStatus(sessionId, isTrusted)
  {
    try {
      await this.collection().updateOne(
        {sessionId},
        {
          $set: {
            isTrusted: isTrusted,
            trustedAt: isTrusted ? new Date() : null
          }
        }
      );
    } catch (error) {
      console.error('Error updating trust status:', error);
      return false;
    }
  }

  // In your session.repository.js
  async deleteOldInactiveSessions(daysOld = 30) {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysOld);
      
      const result = await this.collection().deleteMany({
        isActive: false,
        lastActive: { $lt: cutoffDate }
      });
      
      console.log(`✅ Deleted ${result.deletedCount} old inactive sessions`);
      return result.deletedCount;
    } catch (error) {
      console.error('Error deleting old sessions:', error);
      return 0;
    }
  }

  async updateTokens(sessionId, newAccessToken, newRefreshToken)
  {
    try {
      await this.collection().updateOne(
        {sessionId},
        {
          $set: {
            accessToken: newAccessToken,
            refreshToken: newRefreshToken,
            lastActive: new Date()
          }
        }
      );
      return true;
    } catch (error) {
      console.error('Error updating session tokens:', error);
      return false;
    }
  }

  async deleteExpired()
  {
    try {
      const result = await this.collection().deleteMany({
        expiresAt: { $lt: new Date() }
      });
      return result.deletedCount;
    } catch (error) {
      console.error('Error deleting expired sessions:', error);
      return 0;
    }
  }

  async findById(sessionId)
  {
    try {
      return await this.collection().findOne({sessionId});
    } catch (error) {
      console.error('Error finding sessions by ID:', error);
      return null;
    }
  }

  async findByRefreshTokenWithVersion(refreshToken) {
    try {
      // Find session with this refresh token
      const session = await this.collection().findOne({
        refreshToken,
        isActive: true,
        expiresAt: { $gt: new Date() }
      });

      return session;
    } catch (error) {
      console.error('Error finding session by refresh token:', error);
      return null;
    }
  }

  // Check if a refresh token has been used before
  async isRefreshTokenReused(sessionId, currentRefreshToken) {
    try {
      const session = await this.collection().findOne({ sessionId });

      if (!session) return false;

      if (session.refreshToken !== currentRefreshToken) {
        console.log(`🚨 Token reuse detected! Stored: ${session.refreshToken.substring(0, 20)}..., Provided: ${currentRefreshToken.substring(0, 20)}...`);
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error checking token reuse:', error);
      return false;
    }
  }

  // Add method to revoke all sessions for a user (security measure)
  async revokeAllUserSessions(userId, reason = 'Security: Token reuse detected') {
    try {
      const result = await this.collection().updateMany(
        { userId: new ObjectId(userId), isActive: true },
        { 
          $set: { 
            isActive: false, 
            isValid: false,
            terminatedReason: reason,
            terminatedAt: new Date()
          } 
        }
      );

      console.log(`🔒 Revoked ${result.modifiedCount} sessions for user ${userId} - Reason: ${reason}`);
      return result.modifiedCount;
    } catch (error) {
      console.error('Error revoking user sessions:', error);
      return 0;
    }
  }
  
  // Add method to get token refresh history
  async getTokenRefreshHistory(sessionId, limit = 10) {
    try {
      const session = await this.collection().findOne(
        { sessionId },
        { projection: { refreshHistory: 1 } }
      );
      return session?.refreshHistory || [];
    } catch (error) {
      console.error('Error getting refresh history:', error);
      return [];
    }
  }

  async isConnected()
  {
    try {
      //await this.ensureConnection();
      await this.collection().stats();
      return true;
    } catch (error) {
      return false;
    }
  }
}

export default new SessionRepository();