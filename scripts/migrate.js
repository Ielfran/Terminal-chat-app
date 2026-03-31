// migrate-users.js
import db from '../src/config/db.js';
import bcrypt from 'bcryptjs';

async function migrateUsers() {
    try {
        console.log(' Migrating users to new schema...');
        
        await db.connect()
        
        const usersCollection = db.db.collection('users');
        
        const oldUsers = await usersCollection.find({ 
            $or: [
                { username: { $exists: false } },
                { name: { $exists: true } }
            ]
        }).toArray();
        
        console.log(`Found ${oldUsers.length} users to migrate`);
        
        for (const oldUser of oldUsers) {
            console.log(`\nMigrating user: ${oldUser.name || oldUser.username || 'unknown'}`);
            
            const newUser = {
                username: oldUser.name || oldUser.username,
                password: oldUser.password,
                createdAt: oldUser.createdAt || oldUser.joinedAt || new Date(),
                updatedAt: new Date(),
                isActive: true
            };
            
            const existing = await usersCollection.findOne({ 
                username: newUser.username 
            });
            
            if (existing) {
                console.log(` Username ${newUser.username} already exists, skipping`);
                continue;
            }
            
            await usersCollection.insertOne(newUser);
            console.log(` Migrated user: ${newUser.username}`);
        }
        
        const result = await usersCollection.deleteMany({ 
            $or: [
                { name: { $exists: true } },
                { username: { $exists: false } }
            ]
        });
        
        console.log(`\n Cleaned up ${result.deletedCount} old format users`);
        
        await usersCollection.createIndex({ username: 1 }, { unique: true });
        console.log(' Recreated username index');
        
        process.exit(0);
    } catch (err) {
        console.error(' Migration error:', err);
        process.exit(1);
    }
}

migrateUsers();