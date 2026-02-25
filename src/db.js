const { MongoClient } = require('mongodb');
/* 
const uri = 'mongodb://127.0.0.1:27017';
const client = new MongoClient(uri);

async function run() {
  try {
    await client.connect();
    console.log('Connected to MongoDB!');
    const database = client.db('chat_socket');
    const collection = database.collection('testCollection');

    // Example: insert a document
    const result = await collection.insertOne({ name: 'Lelegg', age: 25 });
    console.log('Inserted document:', result);
  } finally {
    await client.close();
  }
}

run().catch(console.dir);
 */


class ChatDatabase
{
  constructor()
  {
    this.uri = 'mongodb://127.0.0.1:27017';
    this.client = null;
    this.db = null;
  }
  async connect()
  {
    try{
      this.client = new MongoClient(this.uri);
      await this.client.connect();
      this.db = this.client.db('chat_socket');
      console.log('Connected to Mongodb');

      await this.db.collection('messages').createIndex({ chatId: 1, chatType: 1, createdAt: -1 });
      await this.db.collection('messages').createIndex({ roomId: 1, createdAt: -1 });
    } catch (error){
      console.error('Mongodb connection error:', error);
      process.exit(1);
    }
  }

  async registerUser(name, clientId)
  {
    try {
      const users = this.db.collection('users');

      const existingUser = await users.findOne({ name });
      if (existingUser) {
        return { success:false, message: 'Username already taken'};
      }

      await users.insertOne({
        name,
        clientId,
        joinedAt: new Date(),
        lastActive: new Date(),
        isOnline: true
      });

      return {success:true, message: 'User registered successfully'};
    } catch (error) {
      console.error('Error registering user: ', error);
      return { success:false, message:'Database Error'};
    }
  }

  async updateUserStatus(clientId, isOnline)
  {
    try{
      await this.db.collection('users').updateOne(
        {clientId},
        {
          $set: {
            isOnline,
            lastActive: new Date()
          }
        }
      );
    } catch (error) {
      consol.error('Error updating user status:', error);
    }
  }

  async getRecentMessages(limit = 20)
  {
    try {
      const messages = this.db.collection('messages');
      return await messages
        .find()
        .sort({ timestamp: -1 })
        .limit(limit)
        .toArray();
    } catch (error) {
      console.error('Error fetching messages: ', error);
      return [];
    }
  }

  async saveMessage(senderName, message, type = 'chat')
  {
    try{
      const messages = this.db.collection('messages');
      const messageDoc = {
        sender: senderName,
        message: message,
        type: type,
        timestamp: new Date(),
        timestampStr: new Date().toLocaleTimeString()
      };
      await messages.insertOne(messageDoc);
      return messageDoc;
    } catch(error) {
        console.error('Error saving message:', error);
        return null;
    }
  }

  async getOnlineUsers()
  {
    try{
        return await this.db.collection('users')
          .find({ isOnline: true })
          .project({ name: 1, joinedAt: 1 })
          .toArray()
    } catch(error) {
      console.error('Error fetching online users:', error);
      return [];
    }
  }

  async close()
  {
    if (this.client){
      await this.client.close();
      console.log('Disconnected from Mongodb');
    }
  }
}

module.exports = new ChatDatabase();