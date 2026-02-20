#!/usr/bin/env node

/**
 * DNS Verification Script
 * Checks the "Big 4" email authentication records: SPF, DKIM, DMARC, and PTR.
 */

const dns = require('dns').promises;
const path = require('path');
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
const DOMAIN = process.env.MAIL_DOMAIN;
const SELECTOR = process.env.DKIM_SELECTOR || 'default';
const IPV4 = process.env.MAIL_IPV4;
const IPV6 = process.env.MAIL_IPV6;

const COLORS = {
    green: '\x1b[32m',
    red: '\x1b[31m',
    yellow: '\x1b[33m',
    reset: '\x1b[0m',
    bold: '\x1b[1m'
};

function log(type, message, details = '') {
    const icon = type === 'SUCCESS' ? '✅' : type === 'WARN' ? '⚠️' : '❌';
    const color = type === 'SUCCESS' ? COLORS.green : type === 'WARN' ? COLORS.yellow : COLORS.red;
    
    console.log(`${icon} ${COLORS.bold}${type}:${COLORS.reset} ${message}`);
    if (details) {
        console.log(`   ${color}↳ ${details}${COLORS.reset}`);
    }
}

async function verifySPF() {
    console.log(`\n🔍 Checking SPF for ${DOMAIN}...`);
    try {
        const records = await dns.resolveTxt(DOMAIN);
        const spfRecord = records.flat().find(r => r.startsWith('v=spf1'));

        if (spfRecord) {
            log('SUCCESS', 'SPF record found', spfRecord);
            
            // Check if IPs are included
            let warnings = [];
            if (IPV4 && !spfRecord.includes(IPV4) && !spfRecord.includes('ip4:')) {
                warnings.push(`Warning: ${IPV4} not explicitly found (might be covered by include/mx)`);
            }
            if (IPV6 && !spfRecord.includes(IPV6) && !spfRecord.includes('ip6:')) {
                warnings.push(`Warning: ${IPV6} not explicitly found`);
            }
            
            if (warnings.length > 0) {
                warnings.forEach(w => log('WARN', w));
            }
        } else {
            log('ERROR', 'No SPF record found starting with v=spf1');
        }
    } catch (err) {
        log('ERROR', `SPF lookup failed: ${err.message}`);
    }
}

const fs = require('fs');

async function verifyDKIM() {
    const dkimHost = `${SELECTOR}._domainkey.${DOMAIN}`;
    console.log(`\n🔍 Checking DKIM for ${dkimHost}...`);
    try {
        const records = await dns.resolveTxt(dkimHost);
        const dkimRecord = records.flat().join(''); // Join chunks if split

        if (dkimRecord.includes('v=DKIM1')) {
            log('SUCCESS', 'DKIM record found', `${dkimRecord.substring(0, 50)}...`);
            
            // Cross-check DKIM payload matches local public.pem
            const publicKeyPath = path.join(__dirname, '..', 'keys', 'public.pem');
            if (fs.existsSync(publicKeyPath)) {
                const publicKeyContent = fs.readFileSync(publicKeyPath, 'utf8');
                const expectedBase64 = publicKeyContent
                    .replace('-----BEGIN PUBLIC KEY-----', '')
                    .replace('-----END PUBLIC KEY-----', '')
                    .replace(/(\r\n|\n|\r)/gm, '');
                
                if (dkimRecord.includes(`p=${expectedBase64}`)) {
                    log('SUCCESS', 'DKIM signature payload rigorously matches local keys/public.pem');
                } else {
                    log('ERROR', 'DKIM signature payload DOES NOT MATCH the local keys/public.pem! Update your DNS to match the generated keys.');
                }
            } else {
                log('WARN', 'keys/public.pem not found locally, cannot securely verify if DNS matches local key.');
            }
        } else {
            log('ERROR', 'DKIM record missing or invalid format (must contain v=DKIM1)');
        }
    } catch (err) {
        log('ERROR', `DKIM lookup failed (Selector: ${SELECTOR}): ${err.message}`);
    }
}

async function verifyDMARC() {
    const dmarcHost = `_dmarc.${DOMAIN}`;
    console.log(`\n🔍 Checking DMARC for ${dmarcHost}...`);
    try {
        const records = await dns.resolveTxt(dmarcHost);
        const dmarcRecord = records.flat().join('');

        if (dmarcRecord.startsWith('v=DMARC1')) {
            log('SUCCESS', 'DMARC record found', dmarcRecord);
            
            if (dmarcRecord.includes('p=none')) {
                log('WARN', 'DMARC policy is set to "none" (Monitor Mode). Change to "quarantine" or "reject" for enforcement.');
            }
        } else {
            log('ERROR', 'DMARC record missing or invalid format');
        }
    } catch (err) {
        log('ERROR', `DMARC lookup failed: ${err.message}`);
    }
}

async function verifyPTR(ip, type) {
    if (!ip) return;
    console.log(`\n🔍 Checking Reverse DNS (PTR) for ${type} ${ip}...`);
    try {
        const hostnames = await dns.reverse(ip);
        if (hostnames && hostnames.length > 0) {
            log('SUCCESS', `PTR Record found: ${hostnames.join(', ')}`);
            
            // Forward check
            const isMatch = hostnames.some(h => h.includes(DOMAIN));
            if (!isMatch) {
                log('WARN', `PTR hostname (${hostnames[0]}) does not strictly match mail domain (${DOMAIN}). This is okay if established, but matching is better.`);
            }
        } else {
            log('ERROR', 'No PTR record found');
        }
    } catch (err) {
        log('ERROR', `PTR lookup failed: ${err.message}`);
    }
}

async function main() {
    console.log(`${COLORS.bold}════════ EMAIL DNS CONFIGURATION CHECK ════════${COLORS.reset}`);
    
    if (!DOMAIN) {
        console.error('❌ MAIL_DOMAIN not set in .env');
        return;
    }

    await verifySPF();
    await verifyDKIM();
    await verifyDMARC();
    
    if (IPV4) await verifyPTR(IPV4, 'IPv4');
    if (IPV6) await verifyPTR(IPV6, 'IPv6');

    console.log(`\n${COLORS.bold}════════ DONE ════════${COLORS.reset}\n`);
}

main();
