import db from '../../config/db.js';
import bcrypt from 'bcryptjs';
import User from './user.model.js';
import { ObjectId } from 'mongodb';

class UserRepository {
    constructor() {
        // Lazy initialization of collection
        this.getCollection = () => {
            const database = db.getDb();
            return database.collection('users');
        };
    }

    async createUser(userData) {
        // Validate using our model
        User.validate(userData);
        
        // Hash password
        const hashedPassword = await bcrypt.hash(userData.password, 10);
        
        const user = {
            username: userData.username,
            password: hashedPassword,
            createdAt: new Date(),
            updatedAt: new Date()
        };

        try {
            const collection = this.getCollection();
            const result = await collection.insertOne(user);
            
            return { 
                _id: result.insertedId, 
                username: user.username,
                createdAt: user.createdAt 
            };
        } catch (err) {
            if (err.code === 11000) { // Duplicate key error
                throw new Error('Username already exists');
            }
            console.error('Database error:', err);
            throw new Error('Failed to create user');
        }
    }

    async findByUsername(username) {
        try {
            const collection = this.getCollection();
            return await collection.findOne({ username });
        } catch (err) {
            console.error('Database error:', err);
            throw new Error('Failed to find user');
        }
    }

    async findById(id) {
        try {
            const collection = this.getCollection();
            return await collection.findOne({ _id: new ObjectId(id) });
        } catch (err) {
            console.error('Database error:', err);
            throw new Error('Failed to find user by ID');
        }
    }
}

export default new UserRepository();