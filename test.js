import db from './src/config/db.js';

async function testConnection() {
    console.log('🔧 Testing database connection...');
    
    try {
        await db.connect();
        console.log('✅ Database connection test passed');
        
        const database = db.getDb();
        const collections = await database.listCollections().toArray();
        console.log('📚 Collections:', collections.map(c => c.name));
        
        await db.close();
        console.log('✅ Test completed successfully');
    } catch (err) {
        console.error('❌ Test failed:', err);
    }
}

testConnection();