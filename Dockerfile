# Kış Kalkanı — canlı demo için kapsayıcı (bağımlılık yok, sadece Node)
FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY backend ./backend
COPY frontend ./frontend
COPY data ./data
ENV PORT=3000
EXPOSE 3000
CMD ["node", "backend/server.js"]
