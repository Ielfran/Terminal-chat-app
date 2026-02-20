import userRepository from '../user/user.repository.js';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';

const JWT_SECRET = process.env.JWT_SECRET || 'secret-key';
const JWT_EXPIRES = '24h';


class AuthService
{
  async register(username, password)
  {
    const existing = await userRepository.findByUsername(username);

    if (existing) {
      throw new Error('User already exists');
    }

    const user = await userRepository.createUser({ username, password });

    return {
      id: user._id,
      username: user.username,
      createdAt: user.createdAt
    };
  }

  async login(username, password)
  {
    const user = await userRepository.findByUsername(username);
    if (!user) {
      throw new Error('Invalid credentials');
    }

    const isValid = await bcrypt.compare(password, user.password);
    if (!isValid) {
      throw new Error('Invalid credentials');
    }

    const token = jwt.sign(
      {
        id: user._id,
        username: user.username
      },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES }
    );

    return {
      token,
      user: {
        id: user._id,
        username: user.username
      }
    };
  }

  async verifyToken(token)
  {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);

      const user = await userRepository.findById(decoded.id);
      if (!user) {
        throw new Error('User no longer exist');
      }
      return decoded;
    } catch (err) {
      throw new Error('Invalid or expired token');
    }
  }
}

export default new AuthService();