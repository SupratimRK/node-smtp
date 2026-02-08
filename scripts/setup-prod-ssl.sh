#!/bin/bash

# Setup Production SSL Script
# Usage: ./scripts/setup-prod-ssl.sh [domain]

set -e

DOMAIN=$1

if [ -z "$DOMAIN" ]; then
    echo "❌ Error: Domain name is required."
    echo "Usage: ./scripts/setup-prod-ssl.sh <yourdomain.com>"
    exit 1
fi

echo "🚀 Starting Production SSL Setup for: $DOMAIN"

# 1. Install Certbot if not present
if ! command -v certbot &> /dev/null; then
    echo "📦 Installing Certbot..."
    sudo apt-get update
    sudo apt-get install -y certbot
else
    echo "✅ Certbot is successfully installed."
fi

# 2. Check if running as root (or can sudo)
if [ "$EUID" -ne 0 ]; then 
    echo "⚠️  Note: You might be asked for your sudo password to run certbot."
fi

# 3. Generate Certificate
echo "🔐 Requesting SSL Certificate (via HTTP challenge)..."
echo "   Applying for: $DOMAIN"
# Use --standalone mode. This requires port 80 to be free.
# If process is running on port 80, we might need to stop it or use webroot.
# Assuming this script is run *before* starting the app on port 80/443 for the first time,
# or user manually stops conflicting services.

# Check if port 80 is in use
if sudo lsof -i :80 > /dev/null; then
    echo "⚠️  Port 80 is in use. Attempting to stop node-smtp service..."
    pm2 stop email-api || true
fi

sudo certbot certonly --standalone -d "$DOMAIN" --non-interactive --agree-tos -m "admin@$DOMAIN"

CERT_PATH="/etc/letsencrypt/live/$DOMAIN/fullchain.pem"
KEY_PATH="/etc/letsencrypt/live/$DOMAIN/privkey.pem"

if [ ! -f "$CERT_PATH" ]; then
    echo "❌ Error: Certificate generation failed or file not found at $CERT_PATH"
    exit 1
fi

echo "✅ Certificate generated successfully!"

# 4. Update .env file
ENV_FILE=".env"
if [ ! -f "$ENV_FILE" ]; then
    echo "⚠️  .env file not found. Copying from .env.example..."
    cp .env.example .env
fi

echo "📝 Updating .env configuration..."

# Function to update or add env var
update_env() {
    local key=$1
    local value=$2
    if grep -q "^$key=" "$ENV_FILE"; then
        # Use a different delimiter for sed to avoid issues with slashes in paths
        sed -i "s|^$key=.*|$key=$value|" "$ENV_FILE"
    else
        echo "$key=$value" >> "$ENV_FILE"
    fi
}

update_env "SSL_ENABLED" "true"
update_env "SSL_KEY_PATH" "$KEY_PATH"
update_env "SSL_CERT_PATH" "$CERT_PATH"
update_env "MAIL_DOMAIN" "$DOMAIN"
update_env "SMTP_TLS_REJECT_UNAUTHORIZED" "true"

echo "✅ .env updated with SSL paths."

# 5. Fix permissions (Optional but recommended for non-root apps)
# This is tricky. Simplest way for a standalone setup is to copy keys to a local 'keys/prod' dir
# OR allow the current user to read them.
# For now, we'll suggest a permissions fix in the output.

echo ""
echo "🎉 Setup Complete!"
echo "   Domain: $DOMAIN"
echo "   Cert:   $CERT_PATH"
echo "   Key:    $KEY_PATH"
echo ""
echo "🔑 Fixing permissions for SSL archives..."
# Allow current user (and others) to read the certificates
# This is necessary for the node process to read the keys on startup/restart
sudo chmod -R 755 /etc/letsencrypt/live/
sudo chmod -R 755 /etc/letsencrypt/archive/
sudo chmod -R 755 /etc/letsencrypt/live/$DOMAIN/
sudo chmod -R 755 /etc/letsencrypt/archive/$DOMAIN/

echo "✅ Permissions updated."
echo ""
echo "🚀 You can now start your server:"
echo "   pm2 start ecosystem.config.js"
