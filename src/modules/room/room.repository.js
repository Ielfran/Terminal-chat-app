import db from '../../config/db.js';
import Room from './room.model.js';
import { ObjectId } from 'mongodb';

class RoomRepository {
    constructor() {
        this.getCollection = () => db.getDb().collection('rooms');
    }

    async createRoom(roomData) {
        Room.validate(roomData);
        
        const room = {
            name: roomData.name,
            description: roomData.description || '',
            createdBy: roomData.createdBy,
            isPrivate: roomData.isPrivate || false,
            members: [roomData.createdBy],
            createdAt: new Date()
        };

        try {
            const result = await this.getCollection().insertOne(room);
            return { ...room, _id: result.insertedId };
        } catch (err) {
            if (err.code === 11000) {
                throw new Error('Room already exists');
            }
            throw err;
        }
    }

    async getAllRooms() {
        try {
            return await this.getCollection()
                .find({})
                .sort({ createdAt: -1 })
                .toArray();
        } catch (err) {
            console.error('Failed to get rooms:', err);
            throw new Error('Failed to get rooms');
        }
    }

    async addMember(roomId, userId) {
        try {
            await this.getCollection().updateOne(
                { _id: new ObjectId(roomId) },
                { $addToSet: { members: userId } }
            );
        } catch (err) {
            console.error('Failed to add member:', err);
            throw new Error('Failed to add member to room');
        }
    }
}

export default new RoomRepository();