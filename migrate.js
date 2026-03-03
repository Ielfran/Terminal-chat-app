// migrate-users.js
import db from './src/config/db.js';
import bcrypt from 'bcryptjs';

async function migrateUsers() {
    try {
        console.log('🔄 Migrating users to new schema...');
        
        await db.connect();
        
        const usersCollection = db.db.collection('users');
        
        // Find all users that don't have the username field (old format)
        const oldUsers = await usersCollection.find({ 
            $or: [
                { username: { $exists: false } },
                { name: { $exists: true } }
            ]
        }).toArray();
        
        console.log(`Found ${oldUsers.length} users to migrate`);
        
        for (const oldUser of oldUsers) {
            console.log(`\nMigrating user: ${oldUser.name || oldUser.username || 'unknown'}`);
            
            // Create new user object
            const newUser = {
                username: oldUser.name || oldUser.username,
                password: oldUser.password,
                createdAt: oldUser.createdAt || oldUser.joinedAt || new Date(),
                updatedAt: new Date(),
                isActive: true
            };
            
            // Check if username already exists
            const existing = await usersCollection.findOne({ 
                username: newUser.username 
            });
            
            if (existing) {
                console.log(`⚠️ Username ${newUser.username} already exists, skipping`);
                continue;
            }
            
            // Insert migrated user
            await usersCollection.insertOne(newUser);
            console.log(`✅ Migrated user: ${newUser.username}`);
        }
        
        // Remove old format users after migration
        const result = await usersCollection.deleteMany({ 
            $or: [
                { name: { $exists: true } },
                { username: { $exists: false } }
            ]
        });
        
        console.log(`\n✅ Cleaned up ${result.deletedCount} old format users`);
        
        // Ensure unique index
        await usersCollection.createIndex({ username: 1 }, { unique: true });
        console.log('✅ Recreated username index');
        
        process.exit(0);
    } catch (err) {
        console.error('❌ Migration error:', err);
        process.exit(1);
    }
}

migrateUsers();