// src/modules/user/user.repository.js
import db from '../../config/db.js';
import bcrypt from 'bcryptjs';
import User from './user.model.js';
import { ObjectId } from 'mongodb';

class UserRepository {
    constructor() {
        this.getCollection = () => {
            if (!db.db) {
                console.error('❌ Database not connected in UserRepository');
                throw new Error('Database not connected');
            }
            return db.db.collection('users');
        };
    }

    async createUser(userData) {
        try {
            // Validate username
            if (!userData.username || typeof userData.username !== 'string') {
                throw new Error('Invalid username');
            }

            const trimmedUsername = userData.username.trim();

            if (trimmedUsername.length < 3) {
                throw new Error('Username must be at least 3 characters');
            }

            if (trimmedUsername === 'undefined' || trimmedUsername === 'null') {
                throw new Error('Invalid username');
            }

            console.log('📝 Creating user in repository:', trimmedUsername);

            // Validate using our model
            User.validate({ ...userData, username: trimmedUsername });

            // Hash password
            const hashedPassword = await bcrypt.hash(userData.password, 10);

            const user = {
                username: trimmedUsername,
                password: hashedPassword,
                createdAt: new Date(),
                updatedAt: new Date(),
                isActive: true
            };

            const collection = this.getCollection();

            // Double-check if user exists
            const existingUser = await collection.findOne({
                username: trimmedUsername
            });

            if (existingUser) {
                console.log('❌ User already exists:', trimmedUsername);
                throw new Error('Username already exists');
            }

            console.log('Inserting user into database...');
            const result = await collection.insertOne(user);
            console.log('✅ User inserted with ID:', result.insertedId);

            return {
                _id: result.insertedId,
                username: user.username,
                createdAt: user.createdAt
            };
        } catch (err) {
            console.error('❌ Repository error in createUser:', err.message);
            if (err.code === 11000) { // Duplicate key error
                throw new Error('Username already exists');
            }
            throw err;
        }
    }

    async findByUsername(username) {
        try {
            if (!username || typeof username !== 'string') {
                console.log('❌ Invalid username provided');
                return null;
            }

            const trimmedUsername = username.trim();
            console.log('🔍 Finding user by username:', trimmedUsername);

            const collection = this.getCollection();

            // Find user with exact match
            const user = await collection.findOne({
                username: trimmedUsername
            });

            if (user) {
                console.log('✅ User found:', user.username);
            } else {
                console.log('❌ User not found:', trimmedUsername);
            }

            return user;
        } catch (err) {
            console.error('❌ Database error in findByUsername:', err.message);
            throw new Error('Failed to find user');
        }
    }

    async findById(id) {
        try {
            console.log('🔍 Finding user by ID:', id);

            const collection = this.getCollection();
            const user = await collection.findOne({ _id: new ObjectId(id) });

            if (user) {
                console.log('✅ User found by ID:', user.username);
            } else {
                console.log('❌ User not found by ID:', id);
            }

            return user;
        } catch (err) {
            console.error('❌ Database error in findById:', err.message);
            throw new Error('Failed to find user by ID');
        }
    }

    async updateUser(id, updates) {
        try {
            console.log('📝 Updating user:', id);
            
            const collection = this.getCollection();
            const result = await collection.updateOne(
                { _id: new ObjectId(id) },
                { 
                    $set: {
                        ...updates,
                        updatedAt: new Date()
                    }
                }
            );
            
            console.log('✅ User updated successfully');
            return result.modifiedCount > 0;
        } catch (err) {
            console.error('❌ Database error in updateUser:', err);
            throw new Error('Failed to update user');
        }
    }

    async deleteUser(id) {
        try {
            console.log('🗑️ Deleting user:', id);
            
            const collection = this.getCollection();
            const result = await collection.deleteOne({ _id: new ObjectId(id) });
            
            console.log('✅ User deleted successfully');
            return result.deletedCount > 0;
        } catch (err) {
            console.error('❌ Database error in deleteUser:', err);
            throw new Error('Failed to delete user');
        }
    }

    async getAllUsers() {
        try {
            console.log('📋 Getting all users');
            
            const collection = this.getCollection();
            const users = await collection
                .find({}, { projection: { password: 0 } })
                .toArray();
            
            console.log(`✅ Found ${users.length} users`);
            return users;
        } catch (err) {
            console.error('❌ Database error in getAllUsers:', err);
            throw new Error('Failed to get users');
        }
    }

    // src/modules/user/user.repository.js

    // Add this method to your UserRepository class
    async addKnownDevice(userId, deviceData) {
      try {
        console.log('📱 Adding known device for user:', userId);
        
        const result = await this.getCollection().updateOne(
          { _id: new ObjectId(userId) },
          {
            $push: {
              knownDevices: {
                fingerprint: deviceData.fingerprint,
                deviceInfo: deviceData.deviceInfo,
                firstSeen: new Date(),
                lastSeen: new Date(),
                visitCount: 1,
                isTrusted: false,
                locations: [{
                  ip: deviceData.location.ip,
                  city: deviceData.location.city,
                  country: deviceData.location.country,
                  timestamp: new Date()
                }]
              }
            }
          }
        );
        
        console.log(`✅ Added known device, modified: ${result.modifiedCount > 0}`);
        return result.modifiedCount > 0;
      } catch (error) {
        console.error('Error adding known device:', error);
        throw error;
      }
    }
    
    async updateKnownDevice(userId, fingerprint, updateData) {
      try {
        console.log('📱 Updating known device for user:', userId);
        
        const result = await this.getCollection().updateOne(
          { 
            _id: new ObjectId(userId),
            'knownDevices.fingerprint': fingerprint
          },
          {
            $set: {
              'knownDevices.$.lastSeen': new Date()
            },
            $inc: {
              'knownDevices.$.visitCount': 1
            },
            $push: {
              'knownDevices.$.locations': {
                ip: updateData.location.ip,
                city: updateData.location.city,
                country: updateData.location.country,
                timestamp: new Date()
              }
            }
          }
        );
        
        console.log(`✅ Updated known device, modified: ${result.modifiedCount > 0}`);
        return result.modifiedCount > 0;
      } catch (error) {
        console.error('Error updating known device:', error);
        throw error;
      }
    }
    
    async getKnownDevices(userId) {
      try {
        console.log('📱 Getting known devices for user:', userId);
        
        const user = await this.getCollection().findOne(
          { _id: new ObjectId(userId) },
          { projection: { knownDevices: 1 } }
        );
        
        return user?.knownDevices || [];
      } catch (error) {
        console.error('Error getting known devices:', error);
        return [];
      }
    }
    
    async trustDevice(userId, fingerprint) {
      try {
        console.log('🔐 Trusting device for user:', userId);
        
        const result = await this.getCollection().updateOne(
          { 
            _id: new ObjectId(userId),
            'knownDevices.fingerprint': fingerprint
          },
          {
            $set: {
              'knownDevices.$.isTrusted': true,
              'knownDevices.$.trustedAt': new Date()
            }
          }
        );
        
        console.log(`✅ Trusted device, modified: ${result.modifiedCount > 0}`);
        return result.modifiedCount > 0;
      } catch (error) {
        console.error('Error trusting device:', error);
        throw error;
      }
    }
}

export default new UserRepository();