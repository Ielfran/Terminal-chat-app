// debug-db.js
import db from './src/config/db.js';

async function debugDatabase() {
    try {
        console.log('🔍 Debugging database...');
        
        await db.connect();
        
        const usersCollection = db.db.collection('users');
        
        // Get all users
        const allUsers = await usersCollection.find({}).toArray();
        
        console.log('\n📊 All users in database:');
        console.log('========================');
        
        if (allUsers.length === 0) {
            console.log('No users found in database');
        } else {
            allUsers.forEach((user, index) => {
                console.log(`\nUser ${index + 1}:`);
                console.log(`  ID: ${user._id}`);
                console.log(`  Username: "${user.username}"`);
                console.log(`  Username length: ${user.username.length}`);
                console.log(`  Username chars: ${[...user.username].map(c => c.charCodeAt(0)).join(', ')}`);
                console.log(`  Created: ${user.createdAt}`);
            });
        }
        
        // Check indexes
        const indexes = await usersCollection.indexes();
        console.log('\n📊 Indexes:');
        console.log('========================');
        indexes.forEach(idx => {
            console.log(`  ${idx.name}:`, idx.key);
        });
        
        // Try to insert a test user to see if duplicate key triggers
        console.log('\n🧪 Testing insert with "iop"...');
        try {
            await usersCollection.insertOne({
                username: 'iop',
                password: 'test',
                createdAt: new Date(),
                isActive: true
            });
            console.log('✅ Test insert succeeded - will delete now');
            
            // Delete test user
            await usersCollection.deleteOne({ username: 'iop' });
            console.log('✅ Test user deleted');
        } catch (err) {
            if (err.code === 11000) {
                console.log('❌ Duplicate key error - username "iop" already exists');
            } else {
                console.log('❌ Other error:', err);
            }
        }
        
        process.exit(0);
    } catch (err) {
        console.error('Debug error:', err);
        process.exit(1);
    }
}

debugDatabase();