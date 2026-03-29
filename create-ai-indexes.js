import db from './src/config/db.js';

async function createAIIndexes() {
  try {
    console.log('🔧 Creating AI database indexes...');
    
    // Connect to database
    await db.connect();
    
    // Get collections
    const conversations = db.db.collection('ai_conversations');
    const settings = db.db.collection('ai_settings');
    
    // Create indexes for ai_conversations
    console.log('📊 Creating indexes for ai_conversations...');
    
    try {
      await conversations.createIndex({ conversationId: 1 }, { unique: true });
      console.log('  ✓ conversationId unique index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('  ℹ️ conversationId index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ userId: 1, chatId: 1 });
      console.log('  ✓ userId + chatId compound index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('  ℹ️ userId+chatId index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ lastActivity: -1 });
      console.log('  ✓ lastActivity index (for cleanup)');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('  ℹ️ lastActivity index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ userId: 1, lastActivity: -1 });
      console.log('  ✓ userId + lastActivity compound index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('  ℹ️ userId+lastActivity index already exists');
      } else {
        throw err;
      }
    }
    
    // Create indexes for ai_settings
    console.log('📊 Creating indexes for ai_settings...');
    
    try {
      await settings.createIndex({ userId: 1 }, { unique: true });
      console.log('  ✓ userId unique index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('  ℹ️ userId index already exists');
      } else {
        throw err;
      }
    }
    
    console.log('\n✅ AI indexes created successfully!');
    console.log('\n📊 Index Summary:');
    console.log('  ai_conversations:');
    console.log('    - conversationId (unique)');
    console.log('    - userId + chatId');
    console.log('    - lastActivity (descending)');
    console.log('    - userId + lastActivity');
    console.log('  ai_settings:');
    console.log('    - userId (unique)');
    
  } catch (error) {
    console.error('❌ Error creating AI indexes:', error);
    throw error;
  } finally {
    await db.close();
    console.log('\n👋 Database connection closed');
  }
}

// Run the script
createAIIndexes().catch(console.error);