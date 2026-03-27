import db from '../src/config/db.js';
import bcrypt from 'bcryptjs';

async function createBotUser() {
  try {
    await db.connect();
    
    const usersCollection = db.db.collection('users');
    const botUsername = process.env.AI_BOT_USERNAME || 'AI_Assistant';
    
    // Check if bot already exists
    const existingBot = await usersCollection.findOne({ username: botUsername });
    
    if (existingBot) {
      console.log(`🤖 Bot user "${botUsername}" already exists`);
      
      // Update to ensure it's marked as bot
      if (!existingBot.isBot) {
        await usersCollection.updateOne(
          { username: botUsername },
          { $set: { isBot: true, updatedAt: new Date() } }
        );
        console.log('✅ Updated existing user as bot');
      }
      
      return;
    }
    
    // Create bot user
    const hashedPassword = await bcrypt.hash(process.env.AI_BOT_PASSWORD || 'system_bot_secure', 10);
    
    const botUser = {
      username: botUsername,
      password: hashedPassword,
      isBot: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      isActive: true,
      // Bot doesn't need encryption keys initially
      publicKey: null,
      keyFingerprint: null
    };
    
    const result = await usersCollection.insertOne(botUser);
    console.log(`🤖 Bot user created successfully!`);
    console.log(`   Username: ${botUsername}`);
    console.log(`   ID: ${result.insertedId}`);
    
  } catch (error) {
    console.error('❌ Error creating bot user:', error);
  } finally {
    await db.close();
    process.exit(0);
  }
}

createBotUser();