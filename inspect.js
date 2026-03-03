// inspect-db.js
import db from './src/config/db.js';

async function inspectDatabase() {
    try {
        console.log('🔍 Inspecting database...');
        
        await db.connect();
        
        const usersCollection = db.db.collection('users');
        
        // Get all users with their full structure
        const allUsers = await usersCollection.find({}).toArray();
        
        console.log(`\n📊 Total users: ${allUsers.length}`);
        console.log('========================');
        
        allUsers.forEach((user, index) => {
            console.log(`\nUser ${index + 1}:`);
            console.log('  Fields present:', Object.keys(user).join(', '));
            console.log('  Username field:', user.username || 'MISSING');
            console.log('  Name field:', user.name || 'MISSING');
            console.log('  ID:', user._id);
        });
        
        // Check indexes
        const indexes = await usersCollection.indexes();
        console.log('\n📊 Indexes:');
        indexes.forEach(idx => {
            console.log(`  ${idx.name}:`, idx.key);
        });
        
        process.exit(0);
    } catch (err) {
        console.error('❌ Error:', err);
        process.exit(1);
    }
}

inspectDatabase();