import db from '../../config/db.js';
import bcrypt from 'bcryptjs';
import User from './user.model.js';
import { ObjectId } from 'mongodb';

class UserRepository
{
  constructor()
  {
    this.collection = () => db.get().collection('users');
  }

  async createUser(userData)
  {
    User.validate(userData);

    const hashedPassword = await bcrypt.hash(userData.password, 10);

    const user = {
      username: userData.username,
      password: hashedPassword,
      createdAt: new Date()
    };

    try {
      const result = await this.collection().insertOne(user);
      return {
        _id: result.insertedId,
        username: user.username,
        createdAt: user.createdAt
      };
    } catch (err) {
      if (err.code === 11000) {
        throw new Error('Username already exists');
      }
      throw err;
    }
  }

  async findByUsername(username)
  {
    return await this.collection().findOne({ username });
  }

  async findById(id)
  {
    return await this.collection().findOne({ _id: new ObjectId(id) });
  }
}
export default new UserRepository();