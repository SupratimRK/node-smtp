#!/bin/bash

# Setup Production Email Node Server
# Usage: ./scripts/setup-prod-ssl.sh [domain] [email]

set -e

DOMAIN=$1
EMAIL=$2

# Colors
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m' # No Color

if [ -z "$DOMAIN" ]; then
    echo -e "${RED}❌ Error: Domain name is required.${NC}"
    echo "Usage: ./scripts/setup-prod-ssl.sh <yourdomain.com> [admin_email]"
    exit 1
fi

if [ -z "$EMAIL" ]; then
    EMAIL="admin@$DOMAIN"
    echo -e "${YELLOW}⚠️  No email provided. Using default: $EMAIL${NC}"
fi

echo -e "${GREEN}🚀 Starting Production Setup for: $DOMAIN${NC}"

# ==========================================
# 1. Helper Functions
# ==========================================

generate_key() {
    # Generate a secure random key with msk_ prefix
    echo "msk_$(openssl rand -hex 24)"
}

# ==========================================
# 2. Install Dependencies
# ==========================================

echo -e "\n${YELLOW}📦 checking dependencies...${NC}"

if ! command -v certbot &> /dev/null; then
    echo "   Installing Certbot..."
    sudo apt-get update
    sudo apt-get install -y certbot python3-certbot-nginx
fi

if ! command -v nginx &> /dev/null; then
    echo "   Installing Nginx..."
    sudo apt-get install -y nginx
fi

# Load stream module if necessary (often dynamic in Ubuntu)
if ! dpkg -l | grep -q libnginx-mod-stream; then
    sudo apt-get install -y libnginx-mod-stream || true
fi

echo -e "${GREEN}✅ Dependencies installed.${NC}"

# ==========================================
# 3. Generate .env File
# ==========================================

ENV_FILE=".env"
if [ ! -f "$ENV_FILE" ]; then
    echo -e "\n${YELLOW}⚠️  .env file not found. Creating from .env.example...${NC}"
    cp .env.example "$ENV_FILE"
    
    # Generate a new API key for the user to use
    NEW_KEY=$(generate_key)
    echo -e "${GREEN}📝 Created .env file. Please edit it and set API_KEY=$NEW_KEY${NC}"
else
    echo -e "\n${GREEN}📝 .env file already exists. Please ensure it is fully configured.${NC}"
fi

# ==========================================
# 5. Nginx & SSL Setup
# ==========================================

echo -e "\n${YELLOW}🔒 Configuring Nginx & SSL...${NC}"

NGINX_CONF="/etc/nginx/sites-available/$DOMAIN"

# Create Nginx Config
sudo bash -c "cat > $NGINX_CONF" <<EOF
server {
    server_name $DOMAIN;

    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host \$host;
        proxy_cache_bypass \$http_upgrade;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }

    listen 80;
}
EOF

# Link config
if [ ! -f "/etc/nginx/sites-enabled/$DOMAIN" ]; then
    sudo ln -s "$NGINX_CONF" "/etc/nginx/sites-enabled/"
fi

# Remove default if using root domain and it conflicts (optional, safe to skip usually)
# sudo rm -f /etc/nginx/sites-enabled/default

# Test Nginx
sudo nginx -t

# Reload Nginx
sudo systemctl reload nginx

# Obtain SSL Cert using Certbot Nginx plugin
# This automatically modifies the Nginx config to add SSL
if sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$EMAIL" --redirect; then
    echo -e "${GREEN}✅ SSL Certificate obtained and HTTP Nginx configured!${NC}"
else
    echo -e "${RED}❌ SSL Setup Failed. Please check logs.${NC}"
    exit 1
fi

echo -e "\n${YELLOW}🔒 Configuring Nginx Stream for SMTP TLS...${NC}"

# Configure Nginx Stream for SMTP (Port 465)
if ! grep -q "stream {" /etc/nginx/nginx.conf; then
    sudo bash -c "cat >> /etc/nginx/nginx.conf" <<EOF

stream {
    server {
        # Listen on port 465 for implicit SSL/TLS
        listen 465 ssl;
        
        # Forward everything to your Node.js SMTP server
        proxy_pass 127.0.0.1:2525;
        
        # Point to your Certbot certificates
        ssl_certificate /etc/letsencrypt/live/$DOMAIN/fullchain.pem;
        ssl_certificate_key /etc/letsencrypt/live/$DOMAIN/privkey.pem;
        
        ssl_protocols TLSv1.2 TLSv1.3;
        ssl_ciphers HIGH:!aNULL:!MD5;
    }
}
EOF
    sudo systemctl reload nginx
    echo -e "${GREEN}✅ Nginx SMTP Stream configured on port 465!${NC}"
else
    echo -e "${YELLOW}⚠️ Nginx stream block already exists. Skipping SMTP proxy injection.${NC}"
fi

# ==========================================
# 6. PM2 Setup (Optional)
# ==========================================

echo -e "\n${YELLOW}🚀 Finalizing...${NC}"

echo -e "${GREEN}🎉 Setup Complete!${NC}"
echo -e "   1. ${YELLOW}IMPORTANT:${NC} Edit your .env file and fill in MAIL_IPV4, MAIL_IPV6, and API_KEY"
echo -e "   2. Start your app: ${YELLOW}pm2 start ecosystem.config.js${NC}"
echo -e "   3. Your HTTP API is accessible at: ${GREEN}https://$DOMAIN${NC}"
echo -e "   4. Your SMTP Server is accessible at: ${GREEN}smtps://$DOMAIN:465${NC}"
