/**
 * DKIM Key Generator Script
 * Generates RSA key pair for DKIM email signing
 * 
 * Usage: node scripts/generate-keys.js
 * 
 * Output:
 *   - keys/private.pem    - DKIM private key (keep secret!)
 *   - keys/public.pem     - DKIM public key
 *   - records/dns.txt     - DNS records to configure
 */

// Load environment variables
try {
    process.loadEnvFile();
} catch (error) {
    if (error.code === 'ENOENT') {
        console.error('\n❌ Error: .env file not found.');
        console.error('Please create a .env file in the project root with the required environment variables.');
        process.exit(1);
    } else {
        throw error;
    }
}

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Check for required environment variables
const requiredEnvVars = ['MAIL_DOMAIN', 'DKIM_SELECTOR'];
const missingVars = requiredEnvVars.filter(varName => !process.env[varName]);

if (missingVars.length > 0) {
    console.error('\n❌ Error: Missing required environment variables:');
    missingVars.forEach(varName => {
        console.error(`   - ${varName}`);
    });
    console.error('\nPlease set these variables in your .env file.');
    process.exit(1);
}

// Configuration from environment
const MAIL_DOMAIN = process.env.MAIL_DOMAIN || 'example.com';
const MAIL_HOSTNAME = process.env.MAIL_HOSTNAME || MAIL_DOMAIN;
const MAIL_IPV4 = process.env.MAIL_IPV4;
const MAIL_IPV6 = process.env.MAIL_IPV6;
const DKIM_SELECTOR = process.env.DKIM_SELECTOR || 'default';
const DMARC_EMAIL = process.env.MAIL_FROM || `admin@${MAIL_DOMAIN}`;

// Determine exact DNS name format for the A record
let aRecordName = '@';
if (MAIL_HOSTNAME !== MAIL_DOMAIN && MAIL_HOSTNAME.endsWith(`.${MAIL_DOMAIN}`)) {
    aRecordName = MAIL_HOSTNAME.replace(`.${MAIL_DOMAIN}`, '');
} else if (MAIL_HOSTNAME !== MAIL_DOMAIN) {
    aRecordName = MAIL_HOSTNAME;
}

// Paths
const ROOT_DIR = path.join(__dirname, '..');
const KEYS_DIR = path.join(ROOT_DIR, 'keys');
const RECORDS_DIR = path.join(ROOT_DIR, 'records');

// Ensure directories exist
if (!fs.existsSync(KEYS_DIR)) {
    fs.mkdirSync(KEYS_DIR, { recursive: true });
}
if (!fs.existsSync(RECORDS_DIR)) {
    fs.mkdirSync(RECORDS_DIR, { recursive: true });
}

console.log('\n' + '═'.repeat(60));
console.log('  🔐 DKIM KEY GENERATOR');
console.log('═'.repeat(60));
console.log(`  Domain:   ${MAIL_DOMAIN}`);
console.log(`  Selector: ${DKIM_SELECTOR}`);
console.log('─'.repeat(60));

// Generate 1024-bit RSA key pair
console.log('\n⏳ Generating 1024-bit RSA key pair...');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 1024,
    publicKeyEncoding: {
        type: 'spki',
        format: 'pem'
    },
    privateKeyEncoding: {
        type: 'pkcs8',
        format: 'pem'
    }
});

// Save keys to files
const privateKeyPath = path.join(KEYS_DIR, 'private.pem');
const publicKeyPath = path.join(KEYS_DIR, 'public.pem');

fs.writeFileSync(privateKeyPath, privateKey);
fs.writeFileSync(publicKeyPath, publicKey);

console.log('✅ Keys generated successfully!');
console.log(`   Private Key: ${path.relative(ROOT_DIR, privateKeyPath)}`);
console.log(`   Public Key:  ${path.relative(ROOT_DIR, publicKeyPath)}`);

// Prepare public key for DNS (strip headers and newlines)
const publicKeyBase64 = publicKey
    .replace('-----BEGIN PUBLIC KEY-----', '')
    .replace('-----END PUBLIC KEY-----', '')
    .replace(/(\r\n|\n|\r)/gm, '');

// Build SPF record based on available IPs
let spfMechanisms = [];
if (MAIL_IPV4) spfMechanisms.push(`ip4:${MAIL_IPV4}`);
if (MAIL_IPV6) spfMechanisms.push(`ip6:${MAIL_IPV6}`);
const spfRecord = spfMechanisms.length > 0 
    ? `v=spf1 ${spfMechanisms.join(' ')} -all`
    : 'v=spf1 -all  # WARNING: No IP configured!';

// Generate DNS records content
const dnsRecordContent = `# ═══════════════════════════════════════════════════════════════════════════════
# DNS RECORDS FOR ${MAIL_DOMAIN.toUpperCase()}
# Generated: ${new Date().toISOString()}
# ═══════════════════════════════════════════════════════════════════════════════
#
# Add these DNS records to your domain registrar/DNS provider.
# All records are TXT type.
#
# ═══════════════════════════════════════════════════════════════════════════════


# ───────────────────────────────────────────────────────────────────────────────
# 1. A / AAAA RECORD - Server Hostname
# ───────────────────────────────────────────────────────────────────────────────
#
# Points your mail hostname (${MAIL_HOSTNAME}) to your server's IP.
# Required for:
#   - HELO/EHLO validation by recipient mail servers
#   - Reverse DNS (PTR) alignment
#   - Providing the 'mailed-by' header (in Gmail and others)

Type:   A
Name:   ${aRecordName}
Value:  ${MAIL_IPV4 || 'Your IPv4 Address'}

# If you have IPv6:
Type:   AAAA
Name:   ${aRecordName}
Value:  ${MAIL_IPV6 || 'Your IPv6 Address'}


# ───────────────────────────────────────────────────────────────────────────────
# 2. SPF RECORD - Authorizes your server to send email
# ───────────────────────────────────────────────────────────────────────────────
#
# SPF (Sender Policy Framework) tells receiving servers which IPs are allowed
# to send email on behalf of your domain.

Type:   TXT
Name:   @
Value:  ${spfRecord}

# Note: 
#   - ip4:x.x.x.x authorizes IPv4 address
#   - ip6:xxxx:xxxx:... authorizes IPv6 address
#   - -all means reject emails from unauthorized sources (strict)
#   - ~all means soft fail (less strict, good for testing)


# ───────────────────────────────────────────────────────────────────────────────
# 3. DKIM RECORD - Cryptographic signature for emails
# ───────────────────────────────────────────────────────────────────────────────
#
# DKIM (DomainKeys Identified Mail) adds a cryptographic signature to emails
# that proves they came from your domain. This provides the 'signed-by' header.

Type:   TXT
Name:   ${DKIM_SELECTOR}._domainkey
Value:  v=DKIM1; k=rsa; p=${publicKeyBase64}

# Note:
#   - The selector (${DKIM_SELECTOR}) must match DKIM_SELECTOR in your .env
#   - The public key (p=...) is automatically generated from your key pair
#   - Some DNS providers have character limits; the key may need to be split


# ───────────────────────────────────────────────────────────────────────────────
# 4. DMARC RECORD - Tells receivers how to handle failed auth
# ───────────────────────────────────────────────────────────────────────────────
#
# DMARC (Domain-based Message Authentication, Reporting, and Conformance)
# tells receivers what to do when SPF or DKIM checks fail.

Type:   TXT
Name:   _dmarc
Value:  v=DMARC1; p=quarantine; rua=mailto:${DMARC_EMAIL}

# Note:
#   - p=none      → Do nothing (monitoring only)
#   - p=quarantine → Mark as spam
#   - p=reject    → Reject entirely (strictest)
#   - rua= is where aggregate reports are sent


# ───────────────────────────────────────────────────────────────────────────────
# 4. REVERSE DNS (PTR) - Required for many mail servers
# ───────────────────────────────────────────────────────────────────────────────
#
# This is configured through your hosting/VPS provider, NOT your DNS.
# Your IP address should resolve back to your mail domain.
#
# IPv4: ${MAIL_IPV4 || 'Not configured'}  →  ${MAIL_DOMAIN}
# IPv6: ${MAIL_IPV6 || 'Not configured'}  →  ${MAIL_DOMAIN}


# ═══════════════════════════════════════════════════════════════════════════════
# VERIFICATION
# ═══════════════════════════════════════════════════════════════════════════════
#
# After adding DNS records, verify them using:
#
# SPF:   dig TXT ${MAIL_DOMAIN}
# DKIM:  dig TXT ${DKIM_SELECTOR}._domainkey.${MAIL_DOMAIN}
# DMARC: dig TXT _dmarc.${MAIL_DOMAIN}
#
# Or use online tools like:
#   - https://mxtoolbox.com/SuperTool.aspx
#   - https://dmarcian.com/dmarc-inspector/
# ═══════════════════════════════════════════════════════════════════════════════
`;

const dnsRecordPath = path.join(RECORDS_DIR, 'dns.txt');
fs.writeFileSync(dnsRecordPath, dnsRecordContent);
console.log(`   DNS Records: ${path.relative(ROOT_DIR, dnsRecordPath)}`);

// Print DKIM record to console
console.log('\n' + '─'.repeat(60));
console.log('  📋 DKIM DNS RECORD (copy this):');
console.log('─'.repeat(60));
console.log(`  Type:  TXT`);
console.log(`  Name:  ${DKIM_SELECTOR}._domainkey`);
console.log(`  Value: v=DKIM1; k=rsa; p=${publicKeyBase64.substring(0, 50)}...`);
console.log('─'.repeat(60));

console.log('\n✅ Setup complete!');
console.log(`   See ${path.relative(ROOT_DIR, dnsRecordPath)} for all DNS records.\n`);
