// check-session-versions.js
import db from './src/config/db.js';
import { ObjectId } from 'mongodb';

async function checkTokenVersions() {
    try {
        await db.connect();
        
        const sessions = await db.db.collection('sessions')
            .find({})
            .sort({ createdAt: -1 })
            .limit(5)
            .toArray();
        
        console.log('\n📊 SESSION TOKEN VERSIONS');
        console.log('━'.repeat(60));
        
        sessions.forEach(session => {
            console.log(`\nSession ID: ${session.sessionId}`);
            console.log(`User ID: ${session.userId}`);
            console.log(`Token Version: ${session.tokenVersion || 1}`);
            console.log(`Refresh Count: ${session.refreshCount || 0}`);
            console.log(`Last Refresh: ${session.lastTokenRefresh || session.createdAt}`);
            console.log(`Active: ${session.isActive}`);
            console.log(`Current Refresh Token: ${session.refreshToken?.substring(0, 20)}...`);
        });
        
        process.exit(0);
    } catch (err) {
        console.error('Error:', err);
        process.exit(1);
    }
}

checkTokenVersions();