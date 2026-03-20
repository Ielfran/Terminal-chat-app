// test-rotation-full.js
import axios from 'axios';

async function testFullRotation() {
    console.log('🧪 FULL REFRESH TOKEN ROTATION TEST\n');
    
    // 1. Register or login
    console.log('1️⃣ Logging in...');
    const loginRes = await axios.post('http://localhost:3000/login', {
        username: 'testuser',
        password: 'testpass'
    });
    
    const originalRefreshToken = loginRes.data.refreshToken;
    const originalAccessToken = loginRes.data.accessToken;
    console.log(`   Original Refresh Token: ${originalRefreshToken.substring(0, 30)}...`);
    console.log(`   Original Access Token: ${originalAccessToken.substring(0, 30)}...\n`);
    
    // 2. Use the refresh token
    console.log('2️⃣ Using refresh token (first time)...');
    const refreshRes1 = await axios.post('http://localhost:3000/refresh', {
        refreshToken: originalRefreshToken
    });
    const newRefreshToken1 = refreshRes1.data.refreshToken;
    console.log(`   New Refresh Token: ${newRefreshToken1.substring(0, 30)}...`);
    console.log(`   ✅ Rotation successful\n`);
    
    // 3. Verify old token is invalid
    console.log('3️⃣ Testing old token (should fail)...');
    try {
        await axios.post('http://localhost:3000/refresh', {
            refreshToken: originalRefreshToken
        });
        console.log('   ❌ FAIL: Old token still works!\n');
    } catch (err) {
        console.log(`   ✅ PASS: Old token rejected with 401\n`);
    }
    
    // 4. Use new token
    console.log('4️⃣ Using new refresh token...');
    const refreshRes2 = await axios.post('http://localhost:3000/refresh', {
        refreshToken: newRefreshToken1
    });
    const newRefreshToken2 = refreshRes2.data.refreshToken;
    console.log(`   New Refresh Token: ${newRefreshToken2.substring(0, 30)}...`);
    console.log(`   ✅ Rotation successful\n`);
    
    // 5. Check token reuse detection
    console.log('5️⃣ Testing token reuse detection...');
    try {
        await axios.post('http://localhost:3000/refresh', {
            refreshToken: newRefreshToken1  // Using token that was already rotated
        });
        console.log('   ❌ FAIL: Token reuse not detected!\n');
    } catch (err) {
        if (err.response?.data?.error?.includes('Security alert')) {
            console.log(`   ✅ PASS: Token reuse detected - Security alert triggered!\n`);
        } else {
            console.log(`   ⚠️ PARTIAL: Token rejected but no security alert\n`);
        }
    }
    
    console.log('🎉 Test completed!');
}

testFullRotation().catch(console.error);