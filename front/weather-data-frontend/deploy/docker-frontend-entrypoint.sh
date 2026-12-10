#!/bin/sh
set -e

: "${API_UPSTREAM:=192.168.1.11:8002}"
: "${API_PROXY_HOST:=192.168.1.11:8002}"
: "${FRONTEND_SERVER_NAME:=_}"

export API_UPSTREAM API_PROXY_HOST FRONTEND_SERVER_NAME

envsubst '${API_UPSTREAM} ${API_PROXY_HOST} ${FRONTEND_SERVER_NAME}' \
  < /etc/nginx/weather-frontend.conf.template \
  > /etc/nginx/conf.d/default.conf
