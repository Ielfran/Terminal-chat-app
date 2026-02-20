import axios from 'axios';
import readline from 'readline';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

const BASE_URL = 'http://localhost:3000';
let token = null;
let currentUser = null;


const menu = () => {
    console.log('\n=== Terminal Chat Client ===');
    console.log('1. Login');
    console.log('2. Register');
    console.log('3. Exit');
    rl.question('\nChoose an option: ', handleChoice);
};

const handleChoice = async (choice) => {
    switch (choice) {
        case '1':
            promptLogin();
            break;
        case '2':
            promptRegister();
            break;
        case '3':
            console.log('Goodbye!');
            rl.close();
            process.exit(0);
        default:
            console.log('Invalid option, please try again');
            menu();
    }
};

const promptLogin = () => {
    rl.question('Username: ', (username) => {
        rl.question('Password: ', async (password) => {
            try {
                const response = await axios.post(`${BASE_URL}/login`, { 
                    username, 
                    password 
                });
                
                token = response.data.token;
                currentUser = response.data.user;
                
                console.log('\n✅ Login successful!');
                console.log(`Welcome, ${currentUser.username}!`);
                console.log('Token:', token.substring(0, 20) + '...');
                
                showAuthenticatedMenu();
            } catch (err) {
                console.error('❌ Login failed:', err.response?.data?.error || err.message);
                menu();
            }
        });
    });
};

const promptRegister = () => {
    rl.question('Username: ', (username) => {
        rl.question('Password (min 6 chars): ', async (password) => {
            try {
                const response = await axios.post(`${BASE_URL}/register`, { 
                    username, 
                    password 
                });
                
                console.log('\n✅ Registration successful!');
                console.log('You can now login with your credentials.');
                menu();
            } catch (err) {
                console.error('❌ Registration failed:', err.response?.data?.error || err.message);
                menu();
            }
        });
    });
};

const showAuthenticatedMenu = () => {
    console.log('\n=== Authenticated Menu ===');
    console.log('1. Connect to Chat (WebSocket)');
    console.log('2. Verify Token');
    console.log('3. Logout');
    
    rl.question('\nChoose an option: ', async (choice) => {
        switch (choice) {
            case '1':
                console.log('🔌 Ready to connect WebSocket with token...');
                // This is where WebSocket connection would go
                console.log('WebSocket connection not yet implemented');
                showAuthenticatedMenu();
                break;
            case '2':
                await verifyToken();
                showAuthenticatedMenu();
                break;
            case '3':
                token = null;
                currentUser = null;
                console.log('Logged out successfully');
                menu();
                break;
            default:
                console.log('Invalid option');
                showAuthenticatedMenu();
        }
    });
};

const verifyToken = async () => {
    try {
        const response = await axios.post(`${BASE_URL}/verify`, {}, {
            headers: { Authorization: `Bearer ${token}` }
        });
        console.log('✅ Token is valid!');
        console.log('User:', response.data.user);
    } catch (err) {
        console.log('❌ Token is invalid or expired');
    }
};

// Start the app
console.log('Welcome to Terminal Chat!');
menu();