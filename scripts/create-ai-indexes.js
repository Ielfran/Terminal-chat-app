import db from './src/config/db.js';

async function createAIIndexes() {
  try {
    console.log('Creating AI database indexes...');
    
    await db.connect();
    
    const conversations = db.db.collection('ai_conversations');
    const settings = db.db.collection('ai_settings');
    
    console.log('Creating indexes for ai_conversations...');
    
    try {
      await conversations.createIndex({ conversationId: 1 }, { unique: true });
      console.log('conversationId unique index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('conversationId index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ userId: 1, chatId: 1 });
      console.log('userId + chatId compound index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('userId+chatId index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ lastActivity: -1 });
      console.log('lastActivity index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('lastActivity index already exists');
      } else {
        throw err;
      }
    }
    
    try {
      await conversations.createIndex({ userId: 1, lastActivity: -1 });
      console.log('userId + lastActivity compound index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('userId+lastActivity index already exists');
      } else {
        throw err;
      }
    }
    
    console.log('Creating indexes for ai_settings...');
    
    try {
      await settings.createIndex({ userId: 1 }, { unique: true });
      console.log('userId unique index');
    } catch (err) {
      if (err.code === 85 || err.code === 86) {
        console.log('userId index already exists');
      } else {
        throw err;
      }
    }
    
    console.log('AI indexes created successfully');
    console.log('Index Summary:');
    console.log('ai_conversations:');
    console.log('conversationId (unique)');
    console.log('userId + chatId');
    console.log('lastActivity (descending)');
    console.log('userId + lastActivity');
    console.log('ai_settings:');
    console.log('userId (unique)');
    
  } catch (error) {
    console.error('Error creating AI indexes:', error);
    throw error;
  } finally {
    await db.close();
    console.log('Database connection closed');
  }
}

createAIIndexes().catch(console.error);