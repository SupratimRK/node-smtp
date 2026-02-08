# 🚀 Production Deployment Guide (Ubuntu)

This guide details how to deploy the Direct SMTP Email API on a Ubuntu server for production use.

## Prerequisites

- Ubuntu Server (20.04 or 22.04 recommended)
- Public IPv4 and/or IPv6 address
- Domain name pointed to your server
- DNS records configured (SPF, DKIM, DMARC)

## 1. System Setup

Update your system and install necessary tools:

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git ufw
```

### Install Node.js (v20+)

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### Configure Firewall

Allow SSH, HTTP, HTTPS, and SMTP ports:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80
sudo ufw allow 443
sudo ufw allow 3000   # API Port
sudo ufw enable
```

## 2. Application Setup

Clone your repository or copy your files to `/opt/node-smtp`:

```bash
# Example:
git clone https://github.com/yourusername/node-smtp.git /opt/node-smtp
cd /opt/node-smtp
npm install --production
```

## 3. SSL Setup (Automated)

We provide a script to automatically install Certbot, generate certificates, and configure your `.env` file.

```bash
# Make script executable
chmod +x scripts/setup-prod-ssl.sh

# Run setup (replace with your domain)
./scripts/setup-prod-ssl.sh yourdomain.com
```

This script will:
1. Install Certbot
2. Generate SSL certificates for your domain
3. Update `.env` with `SSL_ENABLED=true` and correct paths

---

## 3b. SSL Setup (Manual)

If you prefer to set up manually:

```bash
sudo apt install -y certbot
```

Generate a certificate (replace `yourdomain.com` with your actual domain):
```bash
sudo certbot certonly --standalone -d yourdomain.com
```

This will save certificates to `/etc/letsencrypt/live/yourdomain.com/`.

## 4. Configuration

Create your production `.env` file:

```bash
cp .env.example .env
nano .env
```

Update the following settings for production:

```env
# Network
MAIL_IPV4=203.0.113.10          # Your public IPv4
MAIL_IPV6=2001:db8::1           # Your public IPv6
MAIL_IP_PREFERENCE=auto

# Domain
MAIL_DOMAIN=yourdomain.com
DKIM_SELECTOR=default
MAIL_FROM=noreply@yourdomain.com

# API Security
API_KEY=msk_YOUR_SECURE_GENERATED_KEY
SSL_ENABLED=true
SSL_KEY_PATH=/etc/letsencrypt/live/yourdomain.com/privkey.pem
SSL_CERT_PATH=/etc/letsencrypt/live/yourdomain.com/fullchain.pem

# SMTP Security
SMTP_TLS_REJECT_UNAUTHORIZED=true  # Recommend true for production
```

## 5. Process Management (PM2)

Use PM2 to keep your application running. We use `ecosystem.config.js` for configuration.

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

(Run the command output by `pm2 startup` to enable boot on startup).

## 6. Permissions

If you are running as a non-root user (recommended), but need to access `/etc/letsencrypt` keys, you may need to adjust permissions or copy keys to a location accessible by the node user.

**Option A (Copy Keys - Safer):**
Create a hook to copy keys when they renew.

**Option B (Read Permissions):**
Allow the node user to read the archives (use with caution).

## 7. Verification

1. Check logs:
   ```bash
   pm2 logs email-api
   ```
2. Test the API:
   ```bash
   node scripts/send-test-email.js recipient@example.com
   ```

## 8. Maintenance

**Renew SSL:**
Certbot auto-renews. You may need to restart the app to pick up new certs:
```bash
# Add to crontab or renewal hook
pm2 restart email-api
```
