import authService from './auth.service.js';

export const register = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        error: 'Username and password are required'
      });
    }

    const user = await authService.register(username, password);

    res.status(201).json({
      message: 'User created successfully',
      user
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
};

export const login = async (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({
        error: 'Username and password are required'
      });
    }

    const result = await authService.login(username, password);

    res.json({
      message: 'Login successful',
      ...result
    });
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
};



export const verify = async (req, res) => {
  try {
    const token = req.headers.authorization?.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'No token provided '});
    }

    const decoded = await authService.verifyToken(token);

    res.json({
      valid: true,
      user: decoded
    });
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
};