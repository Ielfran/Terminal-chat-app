import axios from 'axios';

const testLogoutAll = async () => {
  try {
    // First login to get token
    const loginRes = await axios.post('http://localhost:3000/login', {
      username: 'popo',
      password: '123qwe'
    });
    
    const token = loginRes.data.accessToken;
    console.log('Got token:', token.substring(0, 20) + '...');
    
    // Test the endpoint
    const res = await axios.post('http://localhost:3000/sessions/logout-all', {}, {
      headers: { Authorization: `Bearer ${token}` }
    });
    
    console.log('✅ Success:', res.data);
  } catch (err) {
    console.log('❌ Error:', err.response?.status, err.response?.data || err.message);
  }
};

testLogoutAll();