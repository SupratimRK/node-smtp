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

get_public_ipv4() {
    curl -4 -s ifconfig.me || echo ""
}

get_public_ipv6() {
    curl -6 -s ifconfig.co || echo ""
}

# Function to update or add env var with QUOTES
update_env() {
    local key=$1
    local value=$2
    local file=$3
    
    if grep -q "^$key=" "$file"; then
        # Use a different delimiter for sed and ensure quotes
        sed -i "s|^$key=.*|$key=\"$value\"|" "$file"
    else
        echo "$key=\"$value\"" >> "$file"
    fi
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

echo -e "${GREEN}✅ Dependencies installed.${NC}"

# ==========================================
# 3. Network Configuration (Auto-detect)
# ==========================================

echo -e "\n${YELLOW}🌐 Detecting Network Configuration...${NC}"

IPV4=$(get_public_ipv4)
IPV6=$(get_public_ipv6)

echo "   IPv4: $IPV4"
echo "   IPv6: $IPV6"

# ==========================================
# 4. Generate .env File
# ==========================================

ENV_FILE=".env"
if [ ! -f "$ENV_FILE" ]; then
    echo -e "\n${YELLOW}⚠️  .env file not found. Creating from scratch...${NC}"
    touch "$ENV_FILE"
fi

echo -e "\n${GREEN}📝 Updating .env configuration...${NC}"

# Generate API Key if not exists
CURRENT_KEY=$(grep "^API_KEY=" "$ENV_FILE" | cut -d'"' -f2 | cut -d'=' -f2)
if [ -z "$CURRENT_KEY" ]; then
    NEW_KEY=$(generate_key)
    echo "   Generated new API Key: $NEW_KEY"
    update_env "API_KEY" "$NEW_KEY" "$ENV_FILE"
fi

# Network Settings
update_env "MAIL_IPV4" "$IPV4" "$ENV_FILE"
update_env "MAIL_IPV6" "$IPV6" "$ENV_FILE"
update_env "MAIL_IP_PREFERENCE" "auto" "$ENV_FILE"

# Domain Settings
update_env "MAIL_DOMAIN" "$DOMAIN" "$ENV_FILE"
update_env "MAIL_HOSTNAME" "mail.$DOMAIN" "$ENV_FILE"
update_env "MAIL_FROM" "noreply@$DOMAIN" "$ENV_FILE"
update_env "DKIM_SELECTOR" "default" "$ENV_FILE"

# App Port (Run internally on 3000)
update_env "API_PORT" "3000" "$ENV_FILE"

# SSL (Disabled in Node, handled by Nginx)
update_env "SSL_ENABLED" "false" "$ENV_FILE"

# SMTP Security
update_env "SMTP_TLS_REJECT_UNAUTHORIZED" "true" "$ENV_FILE"

echo -e "${GREEN}✅ .env updated successfully.${NC}"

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
    echo -e "${GREEN}✅ SSL Certificate obtained and Nginx configured!${NC}"
else
    echo -e "${RED}❌ SSL Setup Failed. Please check logs.${NC}"
    exit 1
fi

# ==========================================
# 6. PM2 Setup (Optional)
# ==========================================

echo -e "\n${YELLOW}🚀 Finalizing...${NC}"

echo -e "${GREEN}🎉 Setup Complete!${NC}"
echo -e "   1. Start your app: ${YELLOW}pm2 start ecosystem.config.js${NC}"
echo -e "   2. Your API is accessible at: ${GREEN}https://$DOMAIN${NC}"
echo -e "   3. Your API Key is in .env"
