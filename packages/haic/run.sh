#!/usr/bin/with-contenv bashio

echo "Starting @fklrtw/haic."

# Execute the compiled JavaScript file
exec node /app/packages/haic/dist/index.js
