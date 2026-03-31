import db from '../src/config/db.js';

async function cleanupDatabase() {
    try {
        console.log(' Starting complete database cleanup...');
        
        await db.connect();
        
        console.log('\n Cleaning users collection...');
        await db.db.collection('users').drop().catch(() => console.log('No users collection to drop'));
        
        const usersCollection = db.db.collection('users');
        
        await usersCollection.createIndex({ username: 1 }, { unique: true });
        console.log(' Created username index');
        
        console.log('\n Cleaning sessions collection...');
        await db.db.collection('sessions').drop().catch(() => console.log('No sessions collection to drop'));
        
        const sessionsCollection = db.db.collection('sessions');
        await sessionsCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        await sessionsCollection.createIndex({ userId: 1, isActive: 1 });
        await sessionsCollection.createIndex({ accessToken: 1 }, { unique: true });
        await sessionsCollection.createIndex({ refreshToken: 1 }, { unique: true, sparse: true });
        console.log(' Created session indexes');
        
        console.log('\n Cleaning messages collection...');
        await db.db.collection('messages').drop().catch(() => console.log('No messages collection to drop'));
        
        const messagesCollection = db.db.collection('messages');
        await messagesCollection.createIndex({ chatId: 1, chatType: 1, createdAt: -1 });
        await messagesCollection.createIndex({ roomId: 1, createdAt: -1 });
        console.log(' Created message indexes');
        
        console.log('\n Database cleanup complete! All collections have been reset.');
        
        const collections = await db.db.listCollections().toArray();
        console.log('\n Active collections:');
        collections.forEach(c => console.log(`  - ${c.name}`));
        
        process.exit(0);
    } catch (err) {
        console.error(' Cleanup error:', err);
        process.exit(1);
    }
}

cleanupDatabase();