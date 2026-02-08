/**
 * Generate Self-Signed SSL Certificates
 * Usage: node scripts/generate-ssl.js
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const keysDir = path.join(__dirname, '../keys');

// Ensure keys directory exists
if (!fs.existsSync(keysDir)) {
    fs.mkdirSync(keysDir, { recursive: true });
}

console.log('🔐 Generating self-signed SSL certificates...');

const keyPath = path.join(keysDir, 'key.pem');
const certPath = path.join(keysDir, 'cert.pem');

try {
    // Check if openssl is available
    execSync('openssl version', { stdio: 'ignore' });

    // Generate key and cert
    // -x509: Output a X.509 structure instead of a cert request
    // -newkey rsa:4096: Create a new certificate request and a new private key
    // -keyout: Output file for the private key
    // -out: Output file for the certificate
    // -days 365: Valid for 365 days
    // -nodes: Don't encrypt the private key
    // -subj: Set subject to avoid interactive prompts
    const cmd = `"C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe" req -x509 -newkey rsa:4096 -keyout "${keyPath}" -out "${certPath}" -days 365 -nodes -subj "/CN=localhost"`;
    
    execSync(cmd, { stdio: 'inherit' });

    console.log('\n✅ Certificates generated successfully:');
    console.log(`   Key:  ${keyPath}`);
    console.log(`   Cert: ${certPath}`);
    console.log('\nTo use these, set in .env:');
    console.log('SSL_ENABLED=true');
    console.log(`SSL_KEY_PATH=${path.relative(process.cwd(), keyPath).replace(/\\/g, '/')}`);
    console.log(`SSL_CERT_PATH=${path.relative(process.cwd(), certPath).replace(/\\/g, '/')}`);

} catch (error) {
    console.error('\n❌ Error generating certificates:');
    console.error('Make sure OpenSSL is installed and available in your PATH.');
    console.error('Error details:', error.message);
    process.exit(1);
}
