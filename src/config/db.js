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
    if (this.db) {
      console.log('📊 Using existing database connection');
      return this.db;
    }

    if (this.connectionPromise) {
      console.log('⏳ Waiting for existing connection attempt...');
      return this.connectionPromise;
    }

    this.connectionPromise = this._connect();
    return this.connectionPromise;
  }

  async _connect()
  {
    try {
      console.log('🔄 Attempting to connect to MongoDB...');

      this.client = new MongoClient(this.uri, {
        connectTimeoutMS: 10000,
        serverSelectionTimeoutMS: 10000
      });

      await this.client.connect();
      console.log('✅ MongoDB client connected');

      this.db = this.client.db('chat_socket');
      console.log('✅ Database selected: chat_socket');

      await this.createIndexes();

      console.log('✅ Database connection fully established');
      console.log(`📊 Database state: ${!!this.db}`);

      return this.db;
    } catch (error) {
      console.error('❌ MongoDB connection error:', error);
      this.connectionPromise = null;
      throw error;
    }
  }

  async createIndexes()
  {
    try {
      console.log('🔧 Creating indexes...');

      // ── Messages ────────────────────────────────────────────────────────────
      await this.db.collection('messages').createIndex({ chatId: 1, chatType: 1, createdAt: -1 });
      await this.db.collection('messages').createIndex({ roomId: 1, createdAt: -1 });
      await this.db.collection('messages').createIndex(
        { content: 'text', senderName: 'text' },
        { name: 'messages_text_search', default_language: 'english' }
      );

      // ── Sessions ─────────────────────────────────────────────────────────────
      await this.db.collection('sessions').createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
      await this.db.collection('sessions').createIndex({ userId: 1, isActive: 1 });
      await this.db.collection('sessions').createIndex({ accessToken: 1 }, { unique: true });
      await this.db.collection('sessions').createIndex({ refreshToken: 1 }, { unique: true, sparse: true });

      // ── Calls (Bug 4 fix) ─────────────────────────────────────────────────
      // call.repository.js defines createIndexes() but it was never wired up.
      // Adding them here so they're created at startup alongside all other indexes.
      await this.db.collection('calls').createIndex({ callId: 1 }, { unique: true });
      await this.db.collection('calls').createIndex({ callerId: 1, initiatedAt: -1 });
      await this.db.collection('calls').createIndex({ calleeId: 1, initiatedAt: -1 });
      await this.db.collection('calls').createIndex({ status: 1 });

      console.log('✅ Indexes created successfully');
    } catch (error) {
      if (error.code === 85 || error.code === 86) {
        console.log('ℹ️  Indexes already exist — skipping');
      } else {
        console.error('❌ Error creating indexes:', error);
      }
    }
  }

  isConnected()
  {
    return !!this.db && !!this.client;
  }

  getStatus()
  {
    return {
      isConnected:  !!this.db,
      hasClient:    !!this.client,
      databaseName: this.db?.databaseName,
      timestamp:    new Date().toISOString()
    };
  }

  async close()
  {
    if (this.client) {
      await this.client.close();
      this.client            = null;
      this.db                = null;
      this.connectionPromise = null;
      console.log('👋 Disconnected from MongoDB');
    }
  }
}

export default new ChatDatabase();