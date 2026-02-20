const UserSchema = {
  username: { type: 'string', required: true, unique: true},
  password: { type: 'string', required: true},
  createdAt: { type: 'date', default: new Date()}
};

/* this defines the nature of the data and how it should be, just the data nothing else */

class User
{
  static validate (userData)
  {
    if (!userData.username || typeof userData.username !== 'string') {
      throw new Error('Username is required and must be a string');
    }
    if (!userData.password || typeof userData.password !== 'string') {
      throw new Error('Password is required and must be a string');
    }
    if (userData.password.length < 6) {
      throw new Error('Password must be at least 6 characters');
    }
    return true;
  }
}

export default User;