// check-sessions.js
import db from './src/config/db.js';

async function checkSessions() {
    try {
        console.log('🔍 Checking sessions in database...');
        
        await db.connect();
        
        const sessionsCollection = db.db.collection('sessions');
        
        // Get all sessions
        const allSessions = await sessionsCollection.find({}).toArray();
        
        console.log(`\n📊 Total sessions: ${allSessions.length}`);
        console.log('========================');
        
        if (allSessions.length === 0) {
            console.log('No active sessions found');
        } else {
            allSessions.forEach((session, index) => {
                console.log(`\nSession ${index + 1}:`);
                console.log(`  Session ID: ${session.sessionId}`);
                console.log(`  User ID: ${session.userId}`);
                console.log(`  Access Token: ${session.accessToken?.substring(0, 20)}...`);
                console.log(`  Device: ${session.deviceInfo?.type || 'unknown'}`);
                console.log(`  Created: ${session.createdAt}`);
                console.log(`  Expires: ${session.expiresAt}`);
                console.log(`  Active: ${session.isActive}`);
            });
        }
        
        process.exit(0);
    } catch (err) {
        console.error('❌ Error:', err);
        process.exit(1);
    }
}

checkSessions();