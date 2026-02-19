const https = require('http'); // Using http since we are local
require('dotenv').config();

const API_KEY = process.env.API_KEY;
const PORT = process.env.API_PORT || 3000;
const EMAIL_TO_TEST = process.argv[2] || 'test@gmail.com'; // Default to a known domain

if (!API_KEY) {
    console.error('API_KEY not found in .env');
    process.exit(1);
}

const payload = JSON.stringify({
    email: EMAIL_TO_TEST
});

const options = {
    hostname: 'localhost',
    port: PORT,
    path: '/verify',
    method: 'POST',
    headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${API_KEY}`,
        'Content-Length': payload.length
    }
};

console.log(`Verifying: ${EMAIL_TO_TEST}...`);

const req = https.request(options, (res) => {
    let data = '';

    res.on('data', (chunk) => {
        data += chunk;
    });

    res.on('end', () => {
        try {
            const json = JSON.parse(data);
            console.log('\nResponse Status:', res.statusCode);
            console.log(JSON.stringify(json, null, 2));
        } catch (e) {
            console.log('Response:', data);
        }
    });
});

req.on('error', (error) => {
    console.error(error);
});

req.write(payload);
req.end();
