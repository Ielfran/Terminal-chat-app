import db from '../config/db.js';
import sessionRepository from '../modules/sessions/session.repository.js';


class SessionCleanupJob {
  constructor() {
    this.interval = null;
    this.isRunning = false;
    this.cleanupInterval = process.env.SESSION_CLEANUP_INTERVAL || 3600000; // 1 hour default
  }

  start() {
    if (this.interval) {
      clearInterval(this.interval);
    }

    console.log(`🕐 Session cleanup scheduled every ${this.cleanupInterval / 60000} minutes`);
    
    this.interval = setInterval(async () => {
      await this.runCleanup();
    }, this.cleanupInterval);

    // Wait for database connection before running first cleanup
    this.waitForDbAndRun();
  }

  async waitForDbAndRun() {
    let attempts = 0;
    const maxAttempts = 10;
    
    while (attempts < maxAttempts) {
      if (db.db) {
        console.log('✅ Database connected, running initial cleanup...');
        await this.runCleanup();
        return;
      }
      
      attempts++;
      console.log(`⏳ Waiting for database connection... (attempt ${attempts}/${maxAttempts})`);
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
    }
    
    console.log('⚠️ Database not connected after 10 attempts, will retry on next scheduled run');
  }

  stop() {
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
      console.log('🛑 Session cleanup job stopped');
    }
  }

  async runCleanup() {
    if (this.isRunning) {
      console.log('⚠️ Cleanup already in progress, skipping...');
      return;
    }

    // Check if database is connected
    if (!db.db) {
      console.log('⏳ Database not connected, skipping cleanup');
      return;
    }

    this.isRunning = true;
    
    try {
      console.log('🧹 Running session cleanup...');
      
      const startTime = Date.now();
      const deletedCount = await sessionRepository.deleteExpired();
      const duration = Date.now() - startTime;
      
      if (deletedCount > 0) {
        console.log(`✅ Cleaned up ${deletedCount} expired sessions in ${duration}ms`);
      } else {
        console.log(`📊 No expired sessions to clean up (${duration}ms)`);
      }
      
    } catch (error) {
      console.error('❌ Error during session cleanup:', error);
    } finally {
      this.isRunning = false;
    }
  }

  // Manual trigger (useful for testing)
  async triggerCleanup() {
    console.log('🔧 Manual session cleanup triggered');
    return await this.runCleanup();
  }
}

export default new SessionCleanupJob();