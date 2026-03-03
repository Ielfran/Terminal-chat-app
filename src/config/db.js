// src/config/db.js
import { MongoClient } from 'mongodb';

class ChatDatabase
{
  constructor()
  {
    this.uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
    this.client = null;
    this.db = null;
    this.connectionPromise = null;
  }
  
  async connect()
  {
    // If already connected, return existing connection
    if (this.db) {
      console.log('📊 Using existing database connection');
      return this.db;
    }

    // If connection is in progress, wait for it
    if (this.connectionPromise) {
      console.log('⏳ Waiting for existing connection attempt...');
      return this.connectionPromise;
    }

    this.connectionPromise = this._connect();
    return this.connectionPromise;
  }

  async _connect()
  {
    try{
      console.log('🔄 Attempting to connect to MongoDB...');
      
      this.client = new MongoClient(this.uri, {
        connectTimeoutMS: 10000,
        serverSelectionTimeoutMS: 10000
      });
      
      await this.client.connect();
      console.log('✅ MongoDB client connected');
      
      this.db = this.client.db('chat_socket');
      console.log('✅ Database selected: chat_socket');
      
      // Create indexes
      await this.createIndexes();
      
      console.log('✅ Database connection fully established');
      console.log(`📊 Database state: ${!!this.db}`);
      
      return this.db;
    } catch (error){
      console.error('❌ MongoDB connection error:', error);
      this.connectionPromise = null;
      throw error;
    }
  }

  async createIndexes()
  {
    try {
      console.log('🔧 Creating indexes...');
      
      await this.db.collection('messages').createIndex({ chatId: 1, chatType: 1, createdAt: -1 });
      await this.db.collection('messages').createIndex({ roomId: 1, createdAt: -1 });
      await this.db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await this.db.collection('sessions').createIndex({ userId: 1, isActive: 1 });
      await this.db.collection('sessions').createIndex({ accessToken: 1 }, { unique: true });
      await this.db.collection('sessions').createIndex({ refreshToken: 1 }, { unique: true, sparse: true });
      
      console.log('✅ Indexes created successfully');
    } catch (error) {
      console.error('❌ Error creating indexes:', error);
    }
  }

  // Add method to check connection
  isConnected()
  {
    return !!this.db && !!this.client;
  }

  // Add method to get connection status
  getStatus()
  {
    return {
      isConnected: !!this.db,
      hasClient: !!this.client,
      databaseName: this.db?.databaseName,
      timestamp: new Date().toISOString()
    };
  }

  async close()
  {
    if (this.client){
      await this.client.close();
      this.client = null;
      this.db = null;
      this.connectionPromise = null;
      console.log('👋 Disconnected from MongoDB');
    }
  }
}

export default new ChatDatabase();