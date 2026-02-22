import { MongoClient } from 'mongodb';

class Database {
    constructor() {
        this.client = null;
        this.db = null;
    }

    async connect() {
        try {
            this.client = await MongoClient.connect('mongodb://localhost:27017');
            this.db = this.client.db('terminalChat');
            console.log('✅ Connected to MongoDB');
            
            await this.db.collection('users').createIndex({ username: 1 }, { unique: true });
            console.log('✅ Indexes created');
            
            return this.db;
        } catch (err) {
            console.error('❌ DB Connection Error:', err);
            process.exit(1);
        }
    }

    getDb() {
        if (!this.db) throw new Error('Database not initialized');
        return this.db;
    }
    async close() {
        if (this.client) {
            await this.client.close();
            console.log('📦 MongoDB connection closed');
        }
    }
}

const database = new Database();
export default database;