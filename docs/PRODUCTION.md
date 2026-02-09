# 🚀 Production Deployment Guide (Ubuntu)

This guide details how to deploy the Direct SMTP Email API on a Ubuntu server for production use.

## Prerequisites

- Ubuntu Server (20.04 or 22.04 recommended)
- Public IPv4 and/or IPv6 address
- Domain name pointed to your server (A and AAAA records)
- DNS records configured (SPF, DKIM, DMARC)

## 1. System Setup

Update your system and install Node.js:

```bash
# Update System
sudo apt update && sudo apt upgrade -y
sudo apt install -y curl git ufw

# Install Node.js (v20+)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
```

### Configure Firewall

Open ports for SSH, Web (Nginx), and Mail:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'  # Opens 80 and 443
sudo ufw allow 3000          # Optional: API Port (internal use mainly)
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

## 3. Automated Configuration (Recommended)

We provide a streamlined script to set up **Nginx**, **SSL**, and your **complete environment**.

```bash
# Make script executable
chmod +x scripts/setup-prod-ssl.sh

# Run setup (replace with your domain)
# Usage: ./scripts/setup-prod-ssl.sh <domain> [email]
./scripts/setup-prod-ssl.sh toolhub.live admin@toolhub.live
```

### What this script does:
1.  **Installs Dependencies**: Nginx, Certbot.
2.  **Detects IP Addresses**: Automatically finds your public IPv4/IPv6.
3.  **Generates `.env`**: 
    - Creates a secure `API_KEY`.
    - Configures IP preferences.
    - Sets up Domain/SMTP settings.
    - **Quotes all values** for safety.
4.  **Configures Nginx**:
    - Sets up a reverse proxy pointing to your Node app (`localhost:3000`).
    - Obtains an SSL certificate via Let's Encrypt.
    - Configures HTTPS redirect.

## 4. Manual Verification

Check your `.env` file to ensure everything looks correct:

```bash
nano .env
```

It should look like this (values will be quoted):

```env
MAIL_IPV4="203.0.113.10"
MAIL_IPV6="2001:db8::1"
MAIL_DOMAIN="toolhub.live"
API_KEY="msk_..."
SSL_ENABLED="false"       # SSL handled by Nginx
```

## 5. Process Management (PM2)

Use PM2 to keep your application running.

```bash
sudo npm install -g pm2
pm2 start ecosystem.config.js
pm2 save
pm2 startup
```

## 6. Verification

1.  **Check Service Status**:
    ```bash
    curl https://toolhub.live/health
    ```
2.  **Test Email Sending**:
    ```bash
    node scripts/send-test-email.js recipient@example.com
    ```

## 7. Architecture Note

- **Inbound (API)**: Requests come via HTTPS (443) -> Nginx -> HTTP (3000) -> Node App.
- **Outbound (SMTP)**: Node App -> SMTP (25/587) -> Recipient Mail Server.
    - The Node app establishes its own secure connection (STARTTLS) for sending emails, independent of Nginx.
